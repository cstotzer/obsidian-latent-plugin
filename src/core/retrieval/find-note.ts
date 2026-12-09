// Finding a note by a half-remembered name (find-note-and-outline design Q1 to Q3, Q6; ADR 0012): the
// query is matched, as the quick switcher does, against each note's title, its aliases and its path,
// and every note appears once with its best name. Aliases are names of the note, so they are matched
// and returned whatever "Returnable properties" says. The call needs no index, no model and no
// vectors. The index scope is asked about every note before its names are matched (`pending` is out)
// and again about every hit before it is returned; an excluded or undecided note is in no hit and in
// no count.
//
// Logging (source `retrieval`): counts and times; never the query, a path, a title or an alias, at
// any level. A score only orders one call: it is never returned and never logged.

import type { Log } from '../diagnostics/logger';
import type { IndexScope } from '../index-scope/scope';
import type { FuzzyMatch } from '../ports/fuzzy-match';
import type { NoteNames } from '../ports/note-names';
import { checkAborted, errorKind, isSearchError, notReady, SearchError } from './errors';
import { validateFindNote, type FindNoteOptions, type FindNoteRequest } from './request';

/** Which name of the note matched. */
export type MatchedOn = 'title' | 'alias' | 'path';

export interface NoteMatch {
  readonly path: string;
  /** The file name without `.md`. */
  readonly title: string;
  readonly matchedOn: MatchedOn;
  /** The alias as written; only when `matchedOn` is `alias`. */
  readonly alias?: string;
}

export interface FindNoteResponse {
  readonly results: NoteMatch[];
}

export interface FindNoteServiceDeps {
  readonly scope: Pick<IndexScope, 'decide'>;
  readonly names: NoteNames;
  readonly matcher: FuzzyMatch;
  /** A clock in milliseconds. */
  readonly now: () => number;
  readonly log: Log;
}

/** The notes between two checks of the abort signal. */
const ABORT_CHECK_EVERY = 256;

/** A tie between names of one score: title, then alias, then path. */
const KIND_RANK: Record<MatchedOn, number> = { title: 0, alias: 1, path: 2 };

interface Candidate {
  readonly match: NoteMatch;
  readonly score: number;
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The order of the answer: best score first; on a tie title before alias before path; then by path
 * (code-unit order). Does not change its input.
 */
export function orderMatches<T extends Candidate>(candidates: readonly T[]): T[] {
  return [...candidates].sort(
    (a, b) => b.score - a.score || KIND_RANK[a.match.matchedOn] - KIND_RANK[b.match.matchedOn] || compareText(a.match.path, b.match.path),
  );
}

export class FindNoteService {
  private started = false;

  constructor(private readonly deps: FindNoteServiceDeps) {}

  /** From now on find-note calls answer; call when the layout is ready. */
  start(): void {
    this.started = true;
  }

  async findNote(query: string, options?: FindNoteOptions): Promise<FindNoteResponse> {
    try {
      const request = validateFindNote(query, options);
      if (!this.started) throw notReady('starting');
      return this.run(request);
    } catch (error) {
      const failure = isSearchError(error) ? error : new SearchError('internal');
      if (failure.code === 'internal' || failure.code === 'backend-failed') {
        const cause = (failure as { cause?: unknown }).cause ?? error;
        this.deps.log.warn('Find note failed', { code: failure.code, kind: errorKind(cause) });
      } else {
        const reason = failure.reason ? { reason: failure.reason } : {};
        this.deps.log.debug('Find note refused', { code: failure.code, ...reason });
      }
      throw failure;
    }
  }

  private run(request: FindNoteRequest): FindNoteResponse {
    const { deps } = this;
    const { query, limit, signal } = request;
    const started = deps.now();
    checkAborted(signal);

    const matches = deps.matcher.prepare(query);
    const found: Candidate[] = [];
    let candidates = 0;
    let seen = 0;
    for (const note of deps.names.list()) {
      if (++seen % ABORT_CHECK_EVERY === 0) checkAborted(signal);
      // The scope first: the names of a note that may not be seen are never matched.
      if (!deps.scope.decide(note.path).inScope) continue;
      candidates++;
      const best: { current: Candidate | null } = { current: null };
      const consider = (text: string, matchedOn: MatchedOn, alias?: string): void => {
        const score = matches(text);
        if (score === null || (best.current !== null && score <= best.current.score)) return;
        best.current = { score, match: { path: note.path, title: note.title, matchedOn, ...(alias === undefined ? {} : { alias }) } };
      };
      // Title, aliases in frontmatter order, path: a strict `>` keeps the first of equal scores.
      consider(note.title, 'title');
      for (const alias of note.aliases) consider(alias, 'alias', alias);
      consider(note.path.replace(/\.md$/i, ''), 'path');
      if (best.current !== null) found.push(best.current);
    }
    checkAborted(signal);

    // The rules may have changed since the notes were matched.
    const results: NoteMatch[] = [];
    let dropped = 0;
    for (const { match } of orderMatches(found)) {
      if (results.length >= limit) break;
      if (!deps.scope.decide(match.path).inScope) {
        dropped++;
        continue;
      }
      results.push(match);
    }
    checkAborted(signal);

    deps.log.debug('Find note', {
      limit,
      candidates,
      hits: results.length,
      matched: {
        title: results.filter((hit) => hit.matchedOn === 'title').length,
        alias: results.filter((hit) => hit.matchedOn === 'alias').length,
        path: results.filter((hit) => hit.matchedOn === 'path').length,
      },
      dropped,
      ms: Math.round(deps.now() - started),
    });
    return { results };
  }
}
