// The filter chips of the search panel (query-view design Q3): the chip model, the `Filter` a chip
// stands for, and the validation of the saved view state. No DOM.

import type { Filter, PropertyOperator } from '../../api/contract';

export const MAX_CHIPS = 16;
export const MAX_QUERY = 1000;

export const OPERATORS: readonly PropertyOperator[] = ['exists', 'eq', 'ne', 'contains', 'lt', 'lte', 'gt', 'gte'];

/** A chip as the user typed it; a value is text, parsed only when the filter is made. */
export type Chip =
  | { readonly kind: 'tag'; readonly value: string }
  | { readonly kind: 'folder'; readonly value: string }
  | { readonly kind: 'property'; readonly name: string; readonly op: PropertyOperator; readonly value?: string };

/** What the panel keeps in the leaf's view state. */
export interface ViewState {
  readonly query: string;
  readonly chips: readonly Chip[];
  readonly scope: string | null;
}

/** `true`/`false` are booleans, a text that writes back the same number is a number, anything else stays text. */
function parseValue(text: string): string | number | boolean {
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (text !== '' && Number.isFinite(Number(text)) && String(Number(text)) === text) return Number(text);
  return text;
}

/** The filter a chip stands for; null while it holds nothing (an empty chip never counts). */
export function chipFilter(chip: Chip): Filter | null {
  if (chip.kind === 'tag') {
    const tag = chip.value.trim().replace(/^#/, '').trim();
    return tag === '' ? null : { tag };
  }
  if (chip.kind === 'folder') {
    const folder = chip.value.trim().replace(/^\/+|\/+$/g, '');
    return folder === '' ? null : { folder };
  }
  const property = chip.name.trim();
  if (property === '') return null;
  if (chip.op === 'exists') return { property, op: 'exists' };
  const value = (chip.value ?? '').trim();
  return value === '' ? null : { property, op: chip.op, value: parseValue(value) };
}

/** All counted chips together; none → no `where`. One chip alone is still wrapped, so the shape is one. */
export function whereOf(chips: readonly Chip[]): Filter | undefined {
  const all = chips.map(chipFilter).filter((filter): filter is Filter => filter !== null);
  return all.length === 0 ? undefined : { all };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function parseChip(raw: unknown): Chip | null {
  if (!isObject(raw)) return null;
  const { kind, value, name, op } = raw;
  let chip: Chip | null = null;
  if ((kind === 'tag' || kind === 'folder') && typeof value === 'string') chip = { kind, value };
  else if (kind === 'property' && typeof name === 'string' && OPERATORS.includes(op as PropertyOperator)) {
    chip = typeof value === 'string' ? { kind, name, op: op as PropertyOperator, value } : { kind, name, op: op as PropertyOperator };
  }
  return chip && chipFilter(chip) !== null ? chip : null;
}

/** Keeps only the well-formed fields of a saved state; nothing in it can throw. */
export function parseViewState(raw: unknown): ViewState {
  const state = isObject(raw) ? raw : {};
  const query = typeof state.query === 'string' ? state.query.slice(0, MAX_QUERY) : '';
  const chips = (Array.isArray(state.chips) ? state.chips : [])
    .map(parseChip)
    .filter((chip): chip is Chip => chip !== null)
    .slice(0, MAX_CHIPS);
  const scope = typeof state.scope === 'string' && state.scope.trim() !== '' ? state.scope : null;
  return { query, chips, scope };
}
