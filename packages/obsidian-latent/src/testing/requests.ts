// The fake's option checks and filters (api-conformance design D2): the limits and codes of Latent.
// What is not understood is refused, never ignored; only further option keys are ignored. A filter is
// three-valued: what cannot be known matches nothing, also under `not`.

import { createLatentError } from '../errors';
import type { Filter, LinkDirection, PropertyOperator, Relevance, SearchLevel, SearchMode } from '../v1';
import type { HeadingStep, Lines } from './markdown';

const MAX_QUERY_LENGTH = 1_000;
const MAX_TEXT_LENGTH = 10_000;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;
const DEFAULT_MAX_CHARS = 20_000;
const MAX_MAX_CHARS = 100_000;
const MAX_FILTER_DEPTH = 8;
const MAX_FILTERS = 64;

const DEFAULT_LINKS_LIMIT = 20;
const DIRECTIONS: readonly unknown[] = ['out', 'in', 'both'];
const MODES: readonly unknown[] = ['hybrid', 'semantic', 'keyword'];
const LEVELS: readonly unknown[] = ['section', 'note'];
const RELEVANCES: readonly unknown[] = ['all', 'loose', 'normal', 'strict'];
const KINDS = ['all', 'any', 'not', 'tag', 'folder', 'property', 'modified'];
const VALUE_OPERATORS: readonly unknown[] = ['eq', 'ne', 'contains'];
const ORDER_OPERATORS: readonly unknown[] = ['lt', 'lte', 'gt', 'gte'];
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

export interface RankedRequest {
  readonly limit: number;
  readonly level: SearchLevel;
  readonly where: Filter | undefined;
  /** The call's own cutoff level; undefined leaves the fake's `relevance` option to decide. */
  readonly relevance: Relevance | undefined;
  readonly signal: AbortSignal | undefined;
}

export interface SearchRequest extends RankedRequest {
  /** Trimmed. */
  readonly query: string;
  readonly mode: SearchMode;
}

export type Target =
  | { readonly kind: 'path'; readonly path: string }
  | { readonly kind: 'section'; readonly path: string; readonly headings: readonly HeadingStep[] }
  | { readonly kind: 'text'; readonly text: string };

export interface RelatedRequest extends RankedRequest {
  readonly target: Target;
}

export interface LinksRequest {
  readonly path: string;
  /** Trimmed; null without one. */
  readonly query: string | null;
  readonly direction: LinkDirection;
  readonly limit: number;
  /** The scope's filter AND the caller's `where`. */
  readonly where: Filter | undefined;
  readonly signal: AbortSignal | undefined;
}

export interface ReadRequest {
  readonly path: string;
  /** Null for the whole note. */
  readonly headings: readonly HeadingStep[] | null;
  readonly lines: Lines | null;
  readonly maxChars: number;
  readonly outline: boolean;
  readonly signal: AbortSignal | undefined;
}

/** What a filter looks at. */
export interface NoteFacts {
  readonly path: string;
  readonly tags: readonly string[];
  readonly properties: Readonly<Record<string, unknown>>;
  /** Null when it is not known. */
  readonly modified: number | null;
}

type Returnable = (name: string) => boolean;
/** The filter of the usable scope with this name; refuses (`invalid-argument`) anything else. */
type ScopeFilter = (name: unknown) => Filter;
type Options = Record<string, unknown>;

function refuse(): never {
  throw createLatentError('invalid-argument');
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isCount = (value: unknown, from: number): value is number => Number.isInteger(value) && (value as number) >= from;

/** The time of an ISO date or date-time in milliseconds, or null when it is none. */
function parseIsoDate(text: string): number | null {
  const parts = ISO_DATE.exec(text.trim());
  if (!parts) return null;
  const [, year, month, day, hour = '0', minute = '0', second = '0'] = parts;
  // `Date` rolls 30 February into March: the day must exist.
  const calendar = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (calendar.getUTCMonth() !== Number(month) - 1 || calendar.getUTCDate() !== Number(day)) return null;
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return null;
  const time = Date.parse(text.trim().replace(' ', 'T'));
  return Number.isNaN(time) ? null : time;
}

const normalizeTag = (tag: string): string => tag.trim().replace(/^#/, '').toLowerCase();
const normalizeFolder = (folder: string): string => folder.trim().replace(/^\/+|\/+$/g, '');

function checkProperty(node: Record<string, unknown>, isReturnable: Returnable): void {
  const { property, op, value } = node;
  if (!isText(property) || property === '' || !isReturnable(property)) refuse();
  const finite = typeof value === 'number' && Number.isFinite(value);
  if (op === 'exists') {
    if ('value' in node) refuse();
  } else if (VALUE_OPERATORS.includes(op)) {
    if (!isText(value) && !finite && typeof value !== 'boolean') refuse();
  } else if (!ORDER_OPERATORS.includes(op) || (!isText(value) && !finite)) refuse();
}

function checkModified(range: unknown): void {
  if (!isObject(range)) refuse();
  const keys = Object.keys(range);
  if (keys.length === 0 || keys.some((key) => key !== 'after' && key !== 'before')) refuse();
  for (const date of Object.values(range)) {
    if (!isText(date) || parseIsoDate(date) === null) refuse();
  }
}

export function checkFilter(filter: unknown, isReturnable: Returnable): void {
  let count = 0;
  const visit = (node: unknown, depth: number): void => {
    if (!isObject(node) || depth > MAX_FILTER_DEPTH || ++count > MAX_FILTERS) refuse();
    const found = Object.keys(node).filter((key) => KINDS.includes(key));
    if (found.length !== 1) refuse();
    const [kind] = found;
    const extra = kind === 'property' ? ['op', 'value'] : [];
    if (Object.keys(node).some((key) => key !== kind && !extra.includes(key))) refuse();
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
}

function optionsOf(options: unknown): Options {
  if (options === undefined) return {};
  if (!isObject(options)) refuse();
  return options;
}

function checkRanked(options: Options, defaultLevel: SearchLevel, isReturnable: Returnable, scopeFilter: ScopeFilter): RankedRequest {
  const { limit = DEFAULT_LIMIT, level = defaultLevel, where, scope, relevance, signal } = options;
  if (!isCount(limit, 1) || limit > MAX_LIMIT || !LEVELS.includes(level)) refuse();
  if (relevance !== undefined && !RELEVANCES.includes(relevance)) refuse();
  if (where !== undefined) checkFilter(where, isReturnable);
  // The scope's filter and the caller's `where` must both match; each was checked against the limits on its own.
  const narrowed = scope === undefined ? where : where === undefined ? scopeFilter(scope) : { all: [scopeFilter(scope), where] };
  return {
    limit,
    level: level as SearchLevel,
    where: narrowed as Filter | undefined,
    relevance: relevance as Relevance | undefined,
    signal: signal as AbortSignal | undefined,
  };
}

export function checkSearch(query: unknown, options: unknown, isReturnable: Returnable, scopeFilter: ScopeFilter): SearchRequest {
  if (!isText(query)) refuse();
  const trimmed = query.trim();
  if (trimmed === '' || trimmed.length > MAX_QUERY_LENGTH) refuse();
  const given = optionsOf(options);
  const { mode = 'hybrid' } = given;
  const ranked = checkRanked(given, 'section', isReturnable, scopeFilter);
  if (!MODES.includes(mode)) refuse();
  return { ...ranked, query: trimmed, mode: mode as SearchMode };
}

/** `links`: a path, a direction, a limit of 1 to 100 (20 by default), an optional query, `where` and `scope`, as Latent checks them. */
export function checkLinks(path: unknown, options: unknown, isReturnable: Returnable, scopeFilter: ScopeFilter): LinksRequest {
  if (!isText(path) || path === '') refuse();
  const { query, direction = 'both', limit = DEFAULT_LINKS_LIMIT, where, scope, signal } = optionsOf(options);
  if (!DIRECTIONS.includes(direction) || !isCount(limit, 1) || limit > MAX_LIMIT) refuse();
  let trimmed: string | null = null;
  if (query !== undefined) {
    if (!isText(query) || query.trim() === '' || query.trim().length > MAX_QUERY_LENGTH) refuse();
    trimmed = query.trim();
  }
  if (where !== undefined) checkFilter(where, isReturnable);
  const narrowed = scope === undefined ? where : where === undefined ? scopeFilter(scope) : { all: [scopeFilter(scope), where] };
  return { path, query: trimmed, direction: direction as LinkDirection, limit, where: narrowed as Filter | undefined, signal: signal as AbortSignal | undefined };
}

function checkLocator(locator: unknown): Pick<ReadRequest, 'path' | 'headings' | 'lines'> {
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
    lines: (lines as Lines | undefined) ?? null,
  };
}

function checkTarget(target: unknown): Target {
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
    if (trimmed === '' || trimmed.length > MAX_TEXT_LENGTH) refuse();
    return { kind: 'text', text: trimmed };
  }
  const { path, headings } = checkLocator(target.locator);
  return headings ? { kind: 'section', path, headings } : { kind: 'path', path };
}

export function checkRelated(target: unknown, options: unknown, isReturnable: Returnable, scopeFilter: ScopeFilter): RelatedRequest {
  const checked = checkTarget(target);
  return { ...checkRanked(optionsOf(options), 'note', isReturnable, scopeFilter), target: checked };
}

export function checkReadSection(locator: unknown, options?: unknown): ReadRequest {
  const checked = checkLocator(locator);
  const { maxChars = DEFAULT_MAX_CHARS, outline = false, signal } = optionsOf(options);
  if (!isCount(maxChars, 1) || maxChars > MAX_MAX_CHARS) refuse();
  if (typeof outline !== 'boolean') refuse();
  return { ...checked, maxChars, outline, signal: signal as AbortSignal | undefined };
}

const DEFAULT_FIND_LIMIT = 10;
const MAX_FIND_LIMIT = 50;

export interface FindNoteRequest {
  /** Trimmed. */
  readonly query: string;
  readonly limit: number;
  readonly signal: AbortSignal | undefined;
}

/** `findNote`: a query of 1 to 1,000 characters and a limit of 1 to 50 (10 by default), as Latent checks them. */
export function checkFindNote(query: unknown, options?: unknown): FindNoteRequest {
  if (!isText(query)) refuse();
  const trimmed = query.trim();
  if (trimmed === '' || trimmed.length > MAX_QUERY_LENGTH) refuse();
  const { limit = DEFAULT_FIND_LIMIT, signal } = optionsOf(options);
  if (!isCount(limit, 1) || limit > MAX_FIND_LIMIT) refuse();
  return { query: trimmed, limit, signal: signal as AbortSignal | undefined };
}

/** The most characters of a search scope's name. */
export const MAX_SCOPE_NAME_LENGTH = 40;

/** Whether a filter could be used in a scope: it passes the same checks as a caller's `where`. */
export function isUsableFilter(filter: unknown, isReturnable: Returnable): boolean {
  try {
    checkFilter(filter, isReturnable);
    return true;
  } catch {
    return false;
  }
}

export interface SettleRequest {
  readonly paths: readonly string[];
  readonly timeoutMs: number;
  readonly signal: AbortSignal | undefined;
}

/** `settle`: 0 to 1,000 paths of 1 to 4,096 characters and a `timeoutMs` of 0 to 60,000 (the fake has no clock, so it only checks it). */
export function checkSettle(paths: unknown, options?: unknown): SettleRequest {
  if (!Array.isArray(paths) || paths.length > 1_000) refuse();
  if (!paths.every((path) => isText(path) && path !== '' && path.length <= 4_096)) refuse();
  const { timeoutMs = 10_000, signal } = optionsOf(options);
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > 60_000) refuse();
  return { paths: paths as string[], timeoutMs, signal: signal as AbortSignal | undefined };
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw createLatentError('aborted');
}

/** True, false, or undefined when it cannot be known. */
type Match = (facts: NoteFacts) => boolean | undefined;

const fold = (text: string): string => text.trim().toLowerCase();
const equals = (held: unknown, value: unknown): boolean =>
  typeof held === 'string' && typeof value === 'string' ? fold(held) === fold(value) : held === value;
const holds = (held: unknown, value: unknown): boolean => (Array.isArray(held) ? held.some((item) => equals(item, value)) : equals(held, value));
const present = (held: unknown): boolean => held !== undefined && held !== null && held !== '' && !(Array.isArray(held) && held.length === 0);

/** Negative, zero or positive; null when the two cannot be ordered. */
function order(held: unknown, value: unknown): number | null {
  if (typeof held === 'number' && typeof value === 'number') return held - value;
  if (typeof held !== 'string' || typeof value !== 'string') return null;
  const left = parseIsoDate(held);
  const right = parseIsoDate(value);
  return left === null || right === null ? null : left - right;
}

function compareProperty(held: unknown, op: PropertyOperator, value: unknown): boolean {
  if (op === 'exists') return present(held);
  if (!present(held)) return false;
  if (op === 'eq') return holds(held, value);
  if (op === 'ne') return !holds(held, value);
  if (op === 'contains') {
    if (Array.isArray(held)) return holds(held, value);
    return typeof held === 'string' && typeof value === 'string' && held.toLowerCase().includes(value.toLowerCase());
  }
  const difference = order(held, value);
  if (difference === null) return false;
  return op === 'lt' ? difference < 0 : op === 'lte' ? difference <= 0 : op === 'gt' ? difference > 0 : difference >= 0;
}

function compile(filter: Filter): Match {
  if ('all' in filter || 'any' in filter) {
    const all = 'all' in filter;
    const parts = (all ? filter.all : (filter).any).map(compile);
    // `all` is settled by one false, `any` by one true; else an unknown part leaves it unknown.
    return (facts) => {
      let unknown = false;
      for (const part of parts) {
        const result = part(facts);
        if (result === !all) return !all;
        unknown ||= result === undefined;
      }
      return unknown ? undefined : all;
    };
  }
  if ('not' in filter) {
    const inner = compile(filter.not);
    return (facts) => {
      const result = inner(facts);
      return result === undefined ? undefined : !result;
    };
  }
  if ('tag' in filter) {
    const wanted = normalizeTag(filter.tag);
    return (facts) =>
      facts.tags.some((tag) => {
        const held = normalizeTag(tag);
        return held === wanted || held.startsWith(`${wanted}/`);
      });
  }
  if ('folder' in filter) {
    const prefix = `${normalizeFolder(filter.folder)}/`;
    return (facts) => facts.path.startsWith(prefix);
  }
  if ('property' in filter) {
    const name = filter.property.toLowerCase();
    return (facts) => {
      const entry = Object.entries(facts.properties).find(([key]) => key.toLowerCase() === name);
      return compareProperty(entry?.[1], filter.op, filter.value);
    };
  }
  const after = filter.modified.after === undefined ? null : parseIsoDate(filter.modified.after);
  const before = filter.modified.before === undefined ? null : parseIsoDate(filter.modified.before);
  return (facts) =>
    facts.modified === null ? undefined : (after === null || facts.modified > after) && (before === null || facts.modified < before);
}

/** The filter must have passed the checks above. */
export function compileFilter(filter: Filter): (facts: NoteFacts) => boolean {
  const match = compile(filter);
  return (facts) => match(facts) === true;
}
