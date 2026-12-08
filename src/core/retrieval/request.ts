// A search request (hybrid-search design D9, D11), validated before anything is read. What is not
// understood is refused, never ignored: a caller must not get unfiltered results by a typo. Only
// further option keys are ignored, so options can grow.

import { SearchError } from './errors';
import { normalizeFolder, normalizeTag, parseIsoDate, type Filter, type PropertyOperator } from './filters';

export type SearchMode = 'hybrid' | 'semantic' | 'keyword';
export type SearchLevel = 'section' | 'note';

export interface SearchOptions {
  readonly limit?: number;
  readonly level?: SearchLevel;
  readonly mode?: SearchMode;
  readonly where?: Filter;
  readonly signal?: AbortSignal;
}

export interface SearchRequest {
  /** Trimmed. */
  readonly query: string;
  readonly limit: number;
  readonly level: SearchLevel;
  readonly mode: SearchMode;
  readonly where: Filter | undefined;
  readonly signal: AbortSignal | undefined;
  /** The kinds the filter uses, for the log; no values. */
  readonly filterKinds: string[];
}

export const MAX_QUERY_LENGTH = 1000;
export const DEFAULT_LIMIT = 10;
export const MAX_LIMIT = 100;
export const QUERY_TOO_LONG_MESSAGE = 'The query is too long (1,000 characters at most).';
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

function checkProperty(node: Record<string, unknown>, isReturnable: (name: string) => boolean): void {
  const { property, op, value } = node;
  if (!isText(property) || property === '') refuse();
  // Which notes match tells a property's value: only returnable ones may be asked about.
  if (!isReturnable(property)) refuse('A filter may name only properties listed in "Returnable properties".');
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

/** Refuses a filter that is not one of the kinds; collects the kinds used. */
function checkFilter(filter: unknown, isReturnable: (name: string) => boolean): string[] {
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

export function validateRequest(query: unknown, options: unknown, isReturnable: (name: string) => boolean): SearchRequest {
  if (!isText(query) || query.trim() === '') refuse('The query is empty.');
  const trimmed = query.trim();
  if (trimmed.length > MAX_QUERY_LENGTH) refuse(QUERY_TOO_LONG_MESSAGE);
  if (options !== undefined && !isObject(options)) refuse();
  const { limit = DEFAULT_LIMIT, level = 'section', mode = 'hybrid', where, signal } = (options ?? {}) as SearchOptions;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) refuse();
  if (!LEVELS.includes(level) || !SEARCH_MODES.includes(mode)) refuse();
  const filterKinds = where === undefined ? [] : checkFilter(where, isReturnable);
  return { query: trimmed, limit, level, mode, where, signal, filterKinds };
}
