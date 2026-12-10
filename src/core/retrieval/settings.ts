// The settings of the search scopes (search-scopes design Q1): a list of named filters, each the API's
// own `where` filter as the text the user typed. A new key with a default needs no migration. The
// service that checks and resolves them is search-scopes.ts; the group's rows are built in
// src/ui/settings/search-scopes-group.ts. `SearchScope` is not `IndexScope`: a scope only narrows.

import { isRecord, type SettingsSection } from '../settings/section';
import { CUTOFF_LEVELS, type CutoffLevel } from './relevance';
import type { TabGroupInfo } from '../settings/tab-groups';

/** One stored scope: its name and its filter, both as typed. Unknown keys of an entry are kept. */
export interface SearchScopeEntry {
  name: string;
  filter: string;
  [key: string]: unknown;
}

/** The stored section: mutable, as the store's `update` changes it in place. */
export interface SearchScopeSettings {
  searchScopes: SearchScopeEntry[];
}

const KEYS = ['searchScopes'] as const;

function readEntry(entry: unknown): SearchScopeEntry | null {
  if (!isRecord(entry) || typeof entry.name !== 'string' || typeof entry.filter !== 'string') return null;
  return { ...entry, name: entry.name, filter: entry.filter };
}

export const searchScopesSection: SettingsSection<SearchScopeSettings> = {
  keys: KEYS,
  read: (data) => {
    const stored = data.searchScopes;
    if (!Array.isArray(stored)) return { value: { searchScopes: [] }, fellBack: 'searchScopes' in data ? ['searchScopes'] : [] };
    const scopes = stored.flatMap((entry) => readEntry(entry) ?? []);
    return { value: { searchScopes: scopes }, fellBack: scopes.length === stored.length ? [] : ['searchScopes'] };
  },
  write: (value) => ({ searchScopes: value.searchScopes.map((scope) => ({ ...scope })) }),
};

/** After "Index" (300) and before "Diagnostics" (900). */
export const searchScopesTabGroup: TabGroupInfo = { id: 'search-scopes', heading: 'Search scopes', order: 400 };

// "Result cutoff" (search-cutoff design Q6): how close a note must be to be shown. Stored with the
// vault's plugin data like every setting; a new key with a default needs no migration.

export interface ResultCutoffSettings {
  resultCutoff: CutoffLevel;
}

const CUTOFF_KEYS = ['resultCutoff'] as const;

const isLevel = (value: unknown): value is CutoffLevel => (CUTOFF_LEVELS as readonly unknown[]).includes(value);

export const resultCutoffSection: SettingsSection<ResultCutoffSettings> = {
  keys: CUTOFF_KEYS,
  read: (data) => {
    const stored = data.resultCutoff;
    if (isLevel(stored)) return { value: { resultCutoff: stored }, fellBack: [] };
    return { value: { resultCutoff: 'normal' }, fellBack: 'resultCutoff' in data ? ['resultCutoff'] : [] };
  },
  write: (value) => ({ resultCutoff: value.resultCutoff }),
};

/** After "Index" (300) and before "Search scopes" (400). */
export const searchTabGroup: TabGroupInfo = { id: 'search', heading: 'Search', order: 350 };
