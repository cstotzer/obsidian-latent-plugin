// From a ranking to hits (hybrid-search design D1, D8; related-and-read design D1, D3), for search and
// related: which notes may take part, and the hits themselves. The index scope is asked about every
// note that is ranked and again about every hit, and a note is read only after it said yes.

import type { IndexScope } from '../index-scope/scope';
import type { NoteRead, NoteReader } from '../ports/note-reader';
import type { VaultNotes } from '../ports/vault-notes';
import { checkAborted } from './errors';
import { compileFilter, type Filter } from './filters';
import type { ScoredSection } from './fusion';
import type { SearchLevel } from './request';
import type { Locator, SearchHit } from './search';
import { locateAndSnip } from './snippets';

export const titleOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');

export interface AllowDeps {
  readonly scope: Pick<IndexScope, 'decide'>;
  readonly vault: Pick<VaultNotes, 'facts'>;
  readonly reader: Pick<NoteReader, 'stamp'>;
}

/** In scope and matching the filter, asked once per note and request. */
export function allowFor(where: Filter | undefined, { scope, vault, reader }: AllowDeps): (path: string) => boolean {
  const matches = where ? compileFilter(where) : null;
  const answers = new Map<string, boolean>();
  return (path) => {
    let answer = answers.get(path);
    if (answer === undefined) {
      answer =
        scope.decide(path).inScope &&
        (!matches || matches({ path, facts: vault.facts(path), mtime: reader.stamp(path)?.mtime ?? null }));
      answers.set(path, answer);
    }
    return answer;
  };
}

export function hitOf({ section, score, band }: ScoredSection, level: SearchLevel, snippet: string, lines: readonly [number, number]): SearchHit {
  const { path, headings } = section;
  const locator: Locator =
    level === 'note'
      ? { path }
      : {
          path,
          headings: headings.map((step) => step.text),
          ...(headings.some((step) => step.ordinal > 1) ? { headingOrdinals: headings.map((step) => step.ordinal) } : {}),
          lines,
        };
  return { locator, title: titleOf(path), snippet, score, ...(band ? { band } : {}) };
}

export interface FillRequest {
  readonly limit: number;
  readonly level: SearchLevel;
  readonly signal: AbortSignal | undefined;
  /** The query's words; none for a snippet from the section's start. */
  readonly terms: readonly string[];
}

/** Hits in the ranked order until `limit` of them passed the scope again and have a note. */
export async function fillHits(
  scored: readonly ScoredSection[],
  { limit, level, signal, terms }: FillRequest,
  { scope, reader }: { readonly scope: Pick<IndexScope, 'decide'>; readonly reader: Pick<NoteReader, 'read'> },
): Promise<{ results: SearchHit[]; dropped: number; unread: number }> {
  const results: SearchHit[] = [];
  const reads = new Map<string, NoteRead | null>();
  let dropped = 0;
  let unread = 0;
  for (const hit of scored) {
    if (results.length >= limit) break;
    checkAborted(signal);
    const { path } = hit.section;
    if (!scope.decide(path).inScope) {
      dropped++;
      continue;
    }
    let read = reads.get(path);
    if (read === undefined) {
      read = await reader.read(path).catch(() => null);
      reads.set(path, read);
    }
    // The rules may have changed while the note was read.
    if (read?.kind === 'missing' || !scope.decide(path).inScope) {
      dropped++;
      continue;
    }
    if (read?.kind !== 'note') {
      unread++;
      results.push(hitOf(hit, level, '', hit.section.lines));
      continue;
    }
    const { snippet, lines } = locateAndSnip(read.note, hit.section, terms);
    results.push(hitOf(hit, level, snippet, lines));
  }
  checkAborted(signal);
  return { results, dropped, unread };
}
