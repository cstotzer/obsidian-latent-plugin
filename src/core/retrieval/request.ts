// The requests of a search (hybrid-search design D9, D11), a related call and a section read
// (related-and-read design D1), validated before anything is read. What is not understood is refused,
// never ignored: a caller must not get unfiltered results by a typo. Only further option keys are
// ignored, so options can grow.

import { SearchError } from './errors';
import type { HeadingStep } from '../vault-index/sections';
import { normalizeFolder, normalizeTag, parseIsoDate, type Filter, type PropertyOperator } from './filters';
import type { CutoffLevel } from './relevance';
import type { Locator } from './search';

export type SearchMode = 'hybrid' | 'semantic' | 'keyword';
export type SearchLevel = 'section' | 'note';

/** A call's own cutoff level; `all` is what the setting calls `off`. */
export type RelevanceOption = 'all' | 'loose' | 'normal' | 'strict';

export interface SearchOptions {
  readonly limit?: number;
  readonly level?: SearchLevel;
  readonly mode?: SearchMode;
  readonly where?: Filter;
  /** The name of a search scope: its filter and `where` must both match. */
  readonly scope?: string;
  /** The cutoff level of this call, instead of "Result cutoff". */
  readonly relevance?: RelevanceOption;
  readonly signal?: AbortSignal;
}

/** What a request is checked against: the returnable properties and the user's search scopes. */
export interface RequestRules {
  readonly isReturnable: (name: string) => boolean;
  /** The filter of the usable scope with this name; refuses (`invalid-argument`) anything else. */
  readonly scopeFilter: (name: unknown) => Filter;
}

export interface SearchRequest {
  /** Trimmed. */
  readonly query: string;
  readonly limit: number;
  readonly level: SearchLevel;
  readonly mode: SearchMode;
  /** The scope's filter AND the caller's `where` (design Q2). */
  readonly where: Filter | undefined;
  /** Whether a scope applied, for the log. */
  readonly scoped: boolean;
  readonly signal: AbortSignal | undefined;
  /** The kinds the caller's filter uses, for the log; no values. */
  readonly filterKinds: string[];
  /** The call's own cutoff level; null leaves "Result cutoff" to decide. */
  readonly cutoff: CutoffLevel | null;
}

export const MAX_QUERY_LENGTH = 1000;
export const DEFAULT_LIMIT = 10;
export const MAX_LIMIT = 100;
export const QUERY_TOO_LONG_MESSAGE = 'The query is too long (1,000 characters at most).';
export const NOT_RETURNABLE_MESSAGE = 'A filter may name only properties listed in "Returnable properties".';
const MAX_FILTER_DEPTH = 8;
const MAX_FILTERS = 64;

export const SEARCH_MODES: readonly SearchMode[] = ['hybrid', 'semantic', 'keyword'];
const LEVELS: readonly SearchLevel[] = ['section', 'note'];
const KINDS = ['all', 'any', 'not', 'tag', 'folder', 'property', 'modified'];
const VALUE_OPERATORS: readonly PropertyOperator[] = ['eq', 'ne', 'contains'];
const ORDER_OPERATORS: readonly PropertyOperator[] = ['lt', 'lte', 'gt', 'gte'];

function refuse(message?: string): never {
  throw new SearchError('invalid-argument', message);
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';

const CUTOFF_OF: Readonly<Record<RelevanceOption, CutoffLevel>> = { all: 'off', loose: 'loose', normal: 'normal', strict: 'strict' };

/** `relevance` as a level, or null without one; refused with a fixed message, without the value. */
function checkRelevance(relevance: unknown): CutoffLevel | null {
  if (relevance === undefined) return null;
  if (!isText(relevance) || !Object.hasOwn(CUTOFF_OF, relevance)) refuse('The relevance level is not one of all, loose, normal or strict.');
  return CUTOFF_OF[relevance as RelevanceOption];
}

function checkProperty(node: Record<string, unknown>, isReturnable: (name: string) => boolean): void {
  const { property, op, value } = node;
  if (!isText(property) || property === '') refuse();
  // Which notes match tells a property's value: only returnable ones may be asked about.
  if (!isReturnable(property)) refuse(NOT_RETURNABLE_MESSAGE);
  const finite = typeof value === 'number' && Number.isFinite(value);
  if (op === 'exists') {
    if ('value' in node) refuse();
  } else if (VALUE_OPERATORS.includes(op as PropertyOperator)) {
    if (!isText(value) && !finite && typeof value !== 'boolean') refuse();
  } else if (ORDER_OPERATORS.includes(op as PropertyOperator)) {
    if (!isText(value) && !finite) refuse();
  } else refuse();
}

function checkModified(range: unknown): void {
  if (!isObject(range)) refuse();
  const keys = Object.keys(range);
  if (keys.length === 0 || keys.some((key) => key !== 'after' && key !== 'before')) refuse();
  for (const key of keys) {
    const date = range[key];
    if (!isText(date) || parseIsoDate(date) === null) refuse();
  }
}

/**
 * Refuses a `where` filter that is not one of the kinds (`invalid-argument`); returns the kinds used.
 * A caller's filter and a search scope's filter are checked by these rules alone.
 */
export function checkWhere(filter: unknown, isReturnable: (name: string) => boolean): string[] {
  const kinds = new Set<string>();
  let count = 0;
  const visit = (node: unknown, depth: number): void => {
    if (!isObject(node) || depth > MAX_FILTER_DEPTH || ++count > MAX_FILTERS) refuse();
    const found = Object.keys(node).filter((key) => KINDS.includes(key));
    if (found.length !== 1) refuse();
    const kind = found[0];
    const extra = kind === 'property' ? ['op', 'value'] : [];
    if (Object.keys(node).some((key) => key !== kind && !extra.includes(key))) refuse();
    kinds.add(kind);
    const value = node[kind];
    if (kind === 'all' || kind === 'any') {
      if (!Array.isArray(value)) refuse();
      for (const child of value) visit(child, depth + 1);
    } else if (kind === 'not') visit(value, depth + 1);
    else if (kind === 'tag') {
      if (!isText(value) || normalizeTag(value) === '') refuse();
    } else if (kind === 'folder') {
      if (!isText(value) || normalizeFolder(value) === '') refuse();
    } else if (kind === 'property') checkProperty(node, isReturnable);
    else checkModified(value);
  };
  visit(filter, 1);
  return [...kinds].sort();
}

/** `limit`, `where` and `scope`, as every ranked request and a links call take them. */
function checkNarrowed(
  { limit, where, scope }: { limit: number; where?: Filter; scope?: unknown },
  rules: RequestRules,
): { limit: number; where: Filter | undefined; scoped: boolean; filterKinds: string[] } {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) refuse();
  const filterKinds = where === undefined ? [] : checkWhere(where, rules.isReturnable);
  if (scope === undefined) return { limit, where, scoped: false, filterKinds };
  // The scope's filter was checked on its own, against the same limits; `all` above two checked filters is not checked again.
  const scopeFilter = rules.scopeFilter(scope);
  return { limit, where: where === undefined ? scopeFilter : { all: [scopeFilter, where] }, scoped: true, filterKinds };
}

/** `limit`, `level`, `where` and `scope`, as every ranked request takes them. */
function checkRanked(
  { limit = DEFAULT_LIMIT, level, where, scope }: { limit?: number; level: SearchLevel; where?: Filter; scope?: unknown },
  rules: RequestRules,
): { limit: number; level: SearchLevel; where: Filter | undefined; scoped: boolean; filterKinds: string[] } {
  if (!LEVELS.includes(level)) refuse();
  return { ...checkNarrowed({ limit, where, scope }, rules), level };
}

export function validateRequest(query: unknown, options: unknown, rules: RequestRules): SearchRequest {
  if (!isText(query) || query.trim() === '') refuse('The query is empty.');
  const trimmed = query.trim();
  if (trimmed.length > MAX_QUERY_LENGTH) refuse(QUERY_TOO_LONG_MESSAGE);
  if (options !== undefined && !isObject(options)) refuse();
  const { limit, level = 'section', mode = 'hybrid', where, scope, relevance, signal } = (options ?? {}) as SearchOptions;
  const ranked = checkRanked({ limit, level, where, scope }, rules);
  if (!SEARCH_MODES.includes(mode)) refuse();
  return { query: trimmed, ...ranked, mode, signal, cutoff: checkRelevance(relevance) };
}

export type RelatedTarget = { readonly path: string } | { readonly locator: Locator } | { readonly text: string };

export interface RelatedOptions {
  readonly limit?: number;
  /** Default `note`. */
  readonly level?: SearchLevel;
  readonly where?: Filter;
  /** The name of a search scope: its filter and `where` must both match. */
  readonly scope?: string;
  /** The cutoff level of this call, instead of "Result cutoff". */
  readonly relevance?: RelevanceOption;
  readonly signal?: AbortSignal;
}

export type RelatedKind = 'path' | 'section' | 'text';

export type CheckedTarget =
  | { readonly kind: 'path'; readonly path: string }
  | { readonly kind: 'section'; readonly path: string; readonly headings: readonly HeadingStep[] }
  | { readonly kind: 'text'; readonly text: string };

export interface RelatedRequest {
  readonly target: CheckedTarget;
  readonly limit: number;
  readonly level: SearchLevel;
  /** The scope's filter AND the caller's `where` (design Q2). */
  readonly where: Filter | undefined;
  /** Whether a scope applied, for the log. */
  readonly scoped: boolean;
  readonly signal: AbortSignal | undefined;
  readonly filterKinds: string[];
  /** The call's own cutoff level; null leaves "Result cutoff" to decide. */
  readonly cutoff: CutoffLevel | null;
}

export type LinkDirection = 'out' | 'in' | 'both';

export interface LinksOptions {
  /** Only orders the neighbours; never adds or drops one. */
  readonly query?: string;
  /** Default `both`. */
  readonly direction?: LinkDirection;
  /** Per direction; 1 to 100, default 20. */
  readonly limit?: number;
  readonly where?: Filter;
  /** The name of a search scope: its filter and `where` must both match. */
  readonly scope?: string;
  readonly signal?: AbortSignal;
}

export interface LinksRequest {
  readonly path: string;
  /** Trimmed; null without one. */
  readonly query: string | null;
  readonly direction: LinkDirection;
  readonly limit: number;
  /** The scope's filter AND the caller's `where`. */
  readonly where: Filter | undefined;
  /** Whether a scope applied, for the log. */
  readonly scoped: boolean;
  readonly signal: AbortSignal | undefined;
  /** The kinds the caller's filter uses, for the log; no values. */
  readonly filterKinds: string[];
}

export const LINK_DIRECTIONS: readonly LinkDirection[] = ['out', 'in', 'both'];
export const DEFAULT_LINKS_LIMIT = 20;

/** Link-graph design Q5, Q7: what a links call takes; the messages hold no path, query, scope name or filter value. */
export function validateLinks(path: unknown, options: unknown, rules: RequestRules): LinksRequest {
  if (!isText(path) || path === '') refuse();
  if (options !== undefined && !isObject(options)) refuse();
  const { query, direction = 'both', limit = DEFAULT_LINKS_LIMIT, where, scope, signal } = (options ?? {}) as LinksOptions;
  if (!LINK_DIRECTIONS.includes(direction)) refuse();
  let trimmed: string | null = null;
  if (query !== undefined) {
    if (!isText(query) || query.trim() === '') refuse();
    trimmed = query.trim();
    if (trimmed.length > MAX_QUERY_LENGTH) refuse(QUERY_TOO_LONG_MESSAGE);
  }
  return { path, query: trimmed, direction, ...checkNarrowed({ limit, where, scope }, rules), signal };
}

export interface ReadSectionOptions {
  readonly maxChars?: number;
  /** Also answer the headings of the whole note (find-note-and-outline design Q5). */
  readonly outline?: boolean;
  readonly signal?: AbortSignal;
}

export interface ReadSectionRequest {
  readonly path: string;
  /** Null for the whole note. */
  readonly headings: readonly HeadingStep[] | null;
  readonly lines: readonly [number, number] | null;
  readonly maxChars: number;
  readonly outline: boolean;
  readonly signal: AbortSignal | undefined;
}

export const MAX_RELATED_TEXT_LENGTH = 10_000;
export const DEFAULT_MAX_CHARS = 20_000;
export const MAX_MAX_CHARS = 100_000;

const isCount = (value: unknown, from: number): value is number => Number.isInteger(value) && (value as number) >= from;

function checkLocator(locator: unknown): Pick<ReadSectionRequest, 'path' | 'headings' | 'lines'> {
  if (!isObject(locator)) refuse();
  const { path, headings, headingOrdinals, lines } = locator;
  if (!isText(path) || path === '') refuse();
  if (headings !== undefined && !(Array.isArray(headings) && headings.every(isText))) refuse();
  const texts = headings;
  if (headingOrdinals !== undefined) {
    if (!Array.isArray(headingOrdinals) || headingOrdinals.length !== texts?.length) refuse();
    if (!headingOrdinals.every((ordinal) => isCount(ordinal, 1))) refuse();
  }
  if (lines !== undefined) {
    if (!Array.isArray(lines) || lines.length !== 2 || !isCount(lines[0], 0) || !isCount(lines[1], lines[0])) refuse();
  }
  const ordinals = headingOrdinals;
  return {
    path,
    headings: texts?.map((text, i) => ({ text, ordinal: ordinals?.[i] ?? 1 })) ?? null,
    lines: (lines as [number, number] | undefined) ?? null,
  };
}

function checkTarget(target: unknown): CheckedTarget {
  if (!isObject(target)) refuse();
  const kinds = ['path', 'locator', 'text'].filter((kind) => target[kind] !== undefined);
  if (kinds.length !== 1) refuse();
  if (kinds[0] === 'path') {
    const { path } = target;
    if (!isText(path) || path === '') refuse();
    return { kind: 'path', path };
  }
  if (kinds[0] === 'text') {
    const { text } = target;
    if (!isText(text)) refuse();
    const trimmed = text.trim();
    if (trimmed === '' || trimmed.length > MAX_RELATED_TEXT_LENGTH) refuse();
    return { kind: 'text', text: trimmed };
  }
  const { path, headings } = checkLocator(target.locator);
  // A locator that names no section stands for its note.
  return headings ? { kind: 'section', path, headings } : { kind: 'path', path };
}

export function validateRelated(target: unknown, options: unknown, rules: RequestRules): RelatedRequest {
  const checked = checkTarget(target);
  if (options !== undefined && !isObject(options)) refuse();
  const { limit, level = 'note', where, scope, relevance, signal } = (options ?? {}) as RelatedOptions;
  return { target: checked, ...checkRanked({ limit, level, where, scope }, rules), signal, cutoff: checkRelevance(relevance) };
}

export function validateReadSection(locator: unknown, options?: unknown): ReadSectionRequest {
  const checked = checkLocator(locator);
  if (options !== undefined && !isObject(options)) refuse();
  const { maxChars = DEFAULT_MAX_CHARS, outline = false, signal } = (options ?? {}) as ReadSectionOptions;
  if (!isCount(maxChars, 1) || maxChars > MAX_MAX_CHARS) refuse();
  if (typeof outline !== 'boolean') refuse();
  return { ...checked, maxChars, outline, signal };
}

export interface FindNoteOptions {
  /** 1 to 50, default 10. */
  readonly limit?: number;
  readonly signal?: AbortSignal;
}

export interface FindNoteRequest {
  /** Trimmed. */
  readonly query: string;
  readonly limit: number;
  readonly signal: AbortSignal | undefined;
}

export const DEFAULT_FIND_LIMIT = 10;
export const MAX_FIND_LIMIT = 50;

/** Find-note design Q3, Q6: a query of 1 to 1,000 characters and a limit of 1 to 50; the messages hold no input. */
export function validateFindNote(query: unknown, options?: unknown): FindNoteRequest {
  if (!isText(query) || query.trim() === '') refuse('The query is empty.');
  const trimmed = query.trim();
  if (trimmed.length > MAX_QUERY_LENGTH) refuse(QUERY_TOO_LONG_MESSAGE);
  if (options !== undefined && !isObject(options)) refuse();
  const { limit = DEFAULT_FIND_LIMIT, signal } = (options ?? {}) as FindNoteOptions;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_FIND_LIMIT) refuse();
  return { query: trimmed, limit, signal };
}

export interface SettleOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface SettleRequest {
  /** As given, duplicates included. */
  readonly paths: readonly string[];
  readonly timeoutMs: number;
  readonly signal: AbortSignal | undefined;
}

export const MAX_SETTLE_PATHS = 1000;
export const MAX_SETTLE_PATH_LENGTH = 4096;
export const DEFAULT_SETTLE_TIMEOUT_MS = 10_000;
export const MAX_SETTLE_TIMEOUT_MS = 60_000;
export const SETTLE_PATHS_MESSAGE = 'The paths are not valid (0 to 1,000 vault paths).';
export const SETTLE_TIMEOUT_MESSAGE = 'The timeout is not valid (0 to 60,000 ms).';

/** Index-settle design Q3: up to 1,000 vault paths and a timeout of 0 to 60 s; fixed messages that hold no input. */
export function validateSettle(paths: unknown, options?: unknown): SettleRequest {
  if (!Array.isArray(paths) || paths.length > MAX_SETTLE_PATHS) refuse(SETTLE_PATHS_MESSAGE);
  for (const path of paths as unknown[]) {
    if (!isText(path) || path === '' || path.length > MAX_SETTLE_PATH_LENGTH) refuse(SETTLE_PATHS_MESSAGE);
  }
  if (options !== undefined && !isObject(options)) refuse();
  const { timeoutMs = DEFAULT_SETTLE_TIMEOUT_MS, signal } = (options ?? {}) as SettleOptions;
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > MAX_SETTLE_TIMEOUT_MS) {
    refuse(SETTLE_TIMEOUT_MESSAGE);
  }
  if (signal !== undefined && !isObject(signal)) refuse();
  return { paths: paths as string[], timeoutMs, signal };
}
