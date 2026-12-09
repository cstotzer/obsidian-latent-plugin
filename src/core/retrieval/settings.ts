// The settings of the search scopes (search-scopes design Q1): a list of named filters, each the API's
// own `where` filter as the text the user typed. A new key with a default needs no migration. The
// service that checks and resolves them is search-scopes.ts; the group's rows are built in
// src/ui/settings/search-scopes-group.ts. `SearchScope` is not `IndexScope`: a scope only narrows.

import { isRecord, type SettingsSection } from '../settings/section';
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
