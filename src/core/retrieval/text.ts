// Text handling of the keyword search (hybrid-search design D2): the same words for the query and
// the indexed text. Lower case, accents and umlauts folded to the plain letter, `ß` as `ss`, no
// stemming; every run of characters that are not letters, digits or combining marks separates words.

import { isStopWord } from './stop-words';

/** Terms a query may have; the rest are ignored. */
export const MAX_QUERY_TERMS = 32;

const SEPARATORS = /[^\p{L}\p{N}\p{M}]+/u;
const MARKS = /\p{M}+/gu;

export function foldTerm(word: string): string {
  return word.normalize('NFD').replace(MARKS, '').toLowerCase().replace(/ß/g, 'ss');
}

export function tokenize(text: string): string[] {
  return text.split(SEPARATORS).filter((token) => token !== '');
}

export interface QueryTerms {
  readonly terms: string[];
  /** Terms past the cap. */
  readonly dropped: number;
  /** Stop words removed; only with the `stopWords` option. */
  readonly stopWords?: number;
}

/**
 * The query's words, folded and unique, at most `MAX_QUERY_TERMS`. With `stopWords`, stop words are
 * removed before the cap (search-cutoff design Q3); a query of stop words only keeps all of them.
 */
export function queryTerms(query: string, options?: { readonly stopWords?: boolean }): QueryTerms {
  const unique = [...new Set(tokenize(query).map(foldTerm).filter((term) => term !== ''))];
  let counted = unique;
  if (options?.stopWords) {
    const informative = unique.filter((term) => !isStopWord(term));
    if (informative.length > 0) counted = informative;
  }
  return {
    terms: counted.slice(0, MAX_QUERY_TERMS),
    dropped: Math.max(0, counted.length - MAX_QUERY_TERMS),
    ...(options?.stopWords ? { stopWords: unique.length - counted.length } : {}),
  };
}
