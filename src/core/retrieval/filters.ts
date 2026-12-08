// Filters of a search (hybrid-search design D9), evaluated at query time over what Obsidian's
// metadata cache and the file say now, never over the stored index. Types come from the value itself,
// with no coercion. What cannot be known (no metadata yet, no file) matches nothing, also under `not`.

export type PropertyOperator = 'exists' | 'eq' | 'ne' | 'contains' | 'lt' | 'lte' | 'gt' | 'gte';

export type Filter =
  | { readonly all: readonly Filter[] }
  | { readonly any: readonly Filter[] }
  | { readonly not: Filter }
  | { readonly tag: string }
  | { readonly folder: string }
  | { readonly property: string; readonly op: PropertyOperator; readonly value?: string | number | boolean }
  | { readonly modified: { readonly after?: string; readonly before?: string } };

export interface NoteMeta {
  readonly path: string;
  /** Null while Obsidian has not read the note's metadata. */
  readonly facts: { readonly tags: readonly string[]; readonly frontmatter: Readonly<Record<string, unknown>> | null } | null;
  /** Null when there is no such file. */
  readonly mtime: number | null;
}

export type NotePredicate = (meta: NoteMeta) => boolean;

/** True, false, or undefined when it cannot be known. */
type Match = (meta: NoteMeta) => boolean | undefined;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** The time of an ISO date or date-time in milliseconds, or null when it is none. */
export function parseIsoDate(text: string): number | null {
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

export const normalizeTag = (tag: string): string => tag.trim().replace(/^#/, '').toLowerCase();
export const normalizeFolder = (folder: string): string => folder.trim().replace(/^\/+|\/+$/g, '');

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
    const parts = (all ? filter.all : (filter as { any: readonly Filter[] }).any).map(compile);
    // `all` is settled by one false, `any` by one true; else an unknown part leaves it unknown.
    return (meta) => {
      let unknown = false;
      for (const part of parts) {
        const result = part(meta);
        if (result === !all) return !all;
        unknown ||= result === undefined;
      }
      return unknown ? undefined : all;
    };
  }
  if ('not' in filter) {
    const inner = compile(filter.not);
    return (meta) => {
      const result = inner(meta);
      return result === undefined ? undefined : !result;
    };
  }
  if ('tag' in filter) {
    const wanted = normalizeTag(filter.tag);
    return (meta) =>
      meta.facts?.tags.some((tag) => {
        const held = normalizeTag(tag);
        return held === wanted || held.startsWith(`${wanted}/`);
      });
  }
  if ('folder' in filter) {
    const prefix = `${normalizeFolder(filter.folder)}/`;
    return (meta) => meta.path.startsWith(prefix);
  }
  if ('property' in filter) {
    const name = filter.property.toLowerCase();
    return (meta) => {
      if (!meta.facts) return undefined;
      const entry = Object.entries(meta.facts.frontmatter ?? {}).find(([key]) => key.toLowerCase() === name);
      return compareProperty(entry?.[1], filter.op, filter.value);
    };
  }
  const after = filter.modified.after === undefined ? null : parseIsoDate(filter.modified.after);
  const before = filter.modified.before === undefined ? null : parseIsoDate(filter.modified.before);
  return (meta) =>
    meta.mtime === null ? undefined : (after === null || meta.mtime > after) && (before === null || meta.mtime < before);
}

/** The filter must have passed `validateRequest`. */
export function compileFilter(filter: Filter): NotePredicate {
  const match = compile(filter);
  return (meta) => match(meta) === true;
}
