// Search scopes (search-scopes design Q1, Q3, Q5): names the user gave to a part of the vault, each
// with a `where` filter as typed JSON. A scope is checked by exactly the rules a caller's `where` is
// (`checkWhere`), against the returnable properties of the moment, on every call. A scope only
// narrows a search inside the index scope (`IndexScope`, a different thing); it is not access control.
//
// Logging (source `retrieval`): one info line when the scopes are saved, with the counts `scopes`
// and `unusable`; never a scope name, a filter, a reason per scope or a property name, at any level.

import type { Log } from '../diagnostics/logger';
import type { IndexScope } from '../index-scope/scope';
import { SearchError, isSearchError } from './errors';
import type { Filter } from './filters';
import { NOT_RETURNABLE_MESSAGE, checkWhere } from './request';
import type { SearchScopeEntry, SearchScopeSettings } from './settings';

export const MAX_SCOPE_NAME_LENGTH = 40;

export type SearchScopeReason = 'name-empty' | 'name-too-long' | 'name-taken' | 'filter-empty' | 'not-json' | 'not-returnable' | 'not-a-filter';

/** The text under a scope's row; fixed, never holding the name or any part of the filter. */
export const SEARCH_SCOPE_PROBLEMS: Readonly<Record<SearchScopeReason, string>> = {
  'name-empty': 'Give the scope a name.',
  'name-too-long': `The name is longer than ${MAX_SCOPE_NAME_LENGTH} characters.`,
  'name-taken': 'Another scope above has this name.',
  'filter-empty': 'Enter a filter, for example { "folder": "Wiki/pages" }.',
  'not-json': 'The filter is not JSON.',
  'not-returnable': 'The filter names a property that is not in "Returnable properties".',
  'not-a-filter':
    'The filter is not valid: one of all, any, not, tag, folder, property or modified per object, at most 8 deep and 64 in all.',
};

export interface SearchScopeIssue {
  readonly reason: SearchScopeReason;
  readonly text: string;
}

export const UNKNOWN_SCOPE_MESSAGE = 'No search scope has this name.';
export const UNUSABLE_SCOPE_MESSAGE = "This search scope cannot be used; its filter or name needs fixing in Latent's settings.";

export interface SearchScopesDeps {
  readonly settings: {
    get(): SearchScopeSettings;
    save(scopes: SearchScopeEntry[]): Promise<void>;
  };
  readonly scope: Pick<IndexScope, 'isReturnable'>;
  readonly log: Log;
}

interface Evaluated {
  readonly issue: SearchScopeIssue | null;
  readonly filter?: Filter;
}

const keyOf = (name: string): string => name.trim().toLowerCase();
const problem = (reason: SearchScopeReason): Evaluated => ({ issue: { reason, text: SEARCH_SCOPE_PROBLEMS[reason] } });

export class SearchScopes {
  constructor(private readonly deps: SearchScopesDeps) {}

  /** Per stored scope, its first problem now (null when usable), in stored order. */
  issues(): (SearchScopeIssue | null)[] {
    return this.evaluate(this.deps.settings.get().searchScopes).map(({ issue }) => issue);
  }

  /** Name and usability of each scope, in stored order; never the filter. */
  list(): { name: string; usable: boolean }[] {
    const scopes = this.deps.settings.get().searchScopes;
    return this.evaluate(scopes).map(({ issue }, i) => ({ name: scopes[i].name.trim(), usable: issue === null }));
  }

  /**
   * The filter of the usable scope with this name (trimmed, ignoring case), parsed and checked now.
   * Anything else is `invalid-argument` with a fixed message that holds neither the name nor a filter.
   */
  filterOf(name: unknown): Filter {
    if (typeof name !== 'string' || name.trim() === '') throw new SearchError('invalid-argument');
    const key = keyOf(name);
    const scopes = this.deps.settings.get().searchScopes;
    const index = scopes.findIndex((scope) => keyOf(scope.name) === key);
    if (index < 0) throw new SearchError('invalid-argument', UNKNOWN_SCOPE_MESSAGE);
    const { issue, filter } = this.evaluate(scopes)[index];
    if (issue || filter === undefined) throw new SearchError('invalid-argument', UNUSABLE_SCOPE_MESSAGE);
    return filter;
  }

  /** The one write of the scopes; the settings group calls it. */
  async save(scopes: SearchScopeEntry[]): Promise<void> {
    await this.deps.settings.save(scopes);
    const unusable = this.evaluate(scopes).filter(({ issue }) => issue !== null).length;
    this.deps.log.info('Search scopes saved', { scopes: scopes.length, unusable });
  }

  private evaluate(scopes: readonly SearchScopeEntry[]): Evaluated[] {
    const seen = new Set<string>();
    return scopes.map((scope) => {
      const name = scope.name.trim();
      if (name === '') return problem('name-empty');
      if (name.length > MAX_SCOPE_NAME_LENGTH) return problem('name-too-long');
      const key = name.toLowerCase();
      const taken = seen.has(key);
      seen.add(key);
      return taken ? problem('name-taken') : this.checkFilter(scope.filter);
    });
  }

  private checkFilter(text: string): Evaluated {
    if (text.trim() === '') return problem('filter-empty');
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      // The parser's message quotes the text: never keep it.
      return problem('not-json');
    }
    try {
      checkWhere(parsed, (name) => this.deps.scope.isReturnable(name));
    } catch (error) {
      if (!isSearchError(error)) throw error;
      return problem(error.message === NOT_RETURNABLE_MESSAGE ? 'not-returnable' : 'not-a-filter');
    }
    return { issue: null, filter: parsed as Filter };
  }
}
