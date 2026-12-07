// The settings of the index scope (index-scope design D7): whether Obsidian's excluded files
// count, the two rule lists (stored structured, invalid lines kept as text) and the two property
// allowlists. New keys with defaults need no migration. The group's rows are built in
// src/ui/settings/index-scope-group.ts.

import { isRecord, readBoolean, type SettingsSection } from '../settings/section';
import type { TabGroupInfo } from '../settings/tab-groups';
import { checkRule, formatRuleLine, type Rule, type StoredRuleLine } from './rules';

/** The stored section: mutable, as the store's `update` changes it in place. */
export interface IndexScopeSettings {
  useObsidianExcludedFiles: boolean;
  includeRules: StoredRuleLine[];
  excludeRules: StoredRuleLine[];
  indexedProperties: string[];
  returnableProperties: string[];
}

const KEYS = ['useObsidianExcludedFiles', 'includeRules', 'excludeRules', 'indexedProperties', 'returnableProperties'] as const;

const isText = (value: unknown): value is string => typeof value === 'string';

/** The entry as a stored line, or null when its shape is wrong. Unknown keys are kept. */
function readEntry(entry: unknown): StoredRuleLine | null {
  if (!isRecord(entry)) return null;
  switch (entry.kind) {
    case 'invalid':
      return isText(entry.text) ? ({ ...entry, kind: 'invalid', text: entry.text }) : null;
    case 'folder':
    case 'glob':
    case 'tag': {
      if (!isText(entry.value)) return null;
      return asChecked({ ...entry, kind: entry.kind, value: entry.value });
    }
    case 'property': {
      if (!isText(entry.name) || (entry.value !== undefined && !isText(entry.value))) return null;
      return asChecked({ ...entry, kind: 'property', name: entry.name });
    }
    default:
      return null;
  }
}

/** A rule whose value fails a check now (a glob a later version refuses) becomes an invalid line. */
function asChecked(rule: Rule): StoredRuleLine {
  return checkRule(rule) === null ? rule : { kind: 'invalid', text: formatRuleLine(rule) };
}

function readRules(value: unknown): { lines: StoredRuleLine[]; fellBack: boolean } {
  if (!Array.isArray(value)) return { lines: [], fellBack: true };
  const lines: StoredRuleLine[] = [];
  let fellBack = false;
  for (const entry of value) {
    const line = readEntry(entry);
    if (line === null) fellBack = true;
    else lines.push(line);
  }
  return { lines, fellBack };
}

/** Names in order, trimmed, without blanks and without case-insensitive repeats (the first spelling stays). */
function dedupeNames(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of names) {
    const name = raw.trim();
    const key = name.toLowerCase();
    if (name === '' || seen.has(key)) continue;
    seen.add(key);
    kept.push(name);
  }
  return kept;
}

function readNames(value: unknown): { names: string[]; fellBack: boolean } {
  if (!Array.isArray(value)) return { names: [], fellBack: true };
  return { names: dedupeNames(value.filter(isText)), fellBack: !value.every(isText) };
}

/** "Status, status, , owner" → `Status`, `owner` (comma-separated, case-insensitive repeats and blanks dropped). */
export function parsePropertyNames(text: string): string[] {
  return dedupeNames(text.split(','));
}

export const indexScopeSection: SettingsSection<IndexScopeSettings> = {
  keys: KEYS,
  read: (data) => {
    const fellBack: string[] = [];
    const note = (key: (typeof KEYS)[number], bad: boolean): void => {
      if (bad && key in data) fellBack.push(key);
    };
    note('useObsidianExcludedFiles', typeof data.useObsidianExcludedFiles !== 'boolean');
    const include = readRules(data.includeRules);
    const exclude = readRules(data.excludeRules);
    const indexed = readNames(data.indexedProperties);
    const returnable = readNames(data.returnableProperties);
    note('includeRules', include.fellBack);
    note('excludeRules', exclude.fellBack);
    note('indexedProperties', indexed.fellBack);
    note('returnableProperties', returnable.fellBack);
    return {
      value: {
        useObsidianExcludedFiles: readBoolean(data.useObsidianExcludedFiles, true),
        includeRules: include.lines,
        excludeRules: exclude.lines,
        indexedProperties: indexed.names,
        returnableProperties: returnable.names,
      },
      fellBack,
    };
  },
  write: (value) => ({
    useObsidianExcludedFiles: value.useObsidianExcludedFiles,
    includeRules: value.includeRules.map((line) => ({ ...line })),
    excludeRules: value.excludeRules.map((line) => ({ ...line })),
    indexedProperties: [...value.indexedProperties],
    returnableProperties: [...value.returnableProperties],
  }),
};

/** Between "Embedding model" (100) and "Diagnostics" (900). */
export const indexScopeTabGroup: TabGroupInfo = { id: 'index-scope', heading: 'Index scope', order: 200 };
