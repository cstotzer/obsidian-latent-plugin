// Text handling of the keyword search (hybrid-search design D2): the same words for the query and
// the indexed text. Lower case, accents and umlauts folded to the plain letter, `ß` as `ss`, no
// stemming; every run of characters that are not letters, digits or combining marks separates words.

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

export function queryTerms(query: string): { terms: string[]; dropped: number } {
  const unique = [...new Set(tokenize(query).map(foldTerm).filter((term) => term !== ''))];
  return { terms: unique.slice(0, MAX_QUERY_TERMS), dropped: Math.max(0, unique.length - MAX_QUERY_TERMS) };
}
