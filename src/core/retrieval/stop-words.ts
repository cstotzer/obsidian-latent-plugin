// The stop words of the keyword query (search-cutoff design Q3): English, German, French, Italian and
// Spanish, as one set, folded like every keyword. Only the query is filtered, never the stored index.
// The one place `stopword` is imported, each list from its own file: through the package's entry,
// esbuild would also keep the number list, which is built at load.

import { deu } from 'stopword/src/stopwords_deu.js';
import { eng } from 'stopword/src/stopwords_eng.js';
import { fra } from 'stopword/src/stopwords_fra.js';
import { ita } from 'stopword/src/stopwords_ita.js';
import { spa } from 'stopword/src/stopwords_spa.js';
import { foldTerm } from './text';

let words: Set<string> | null = null;

/** Whether a folded term is a stop word in one of the five languages. */
export function isStopWord(term: string): boolean {
  // Made on first use: `text.ts` imports this file, so `foldTerm` is not there yet at load.
  words ??= new Set([...eng, ...deu, ...fra, ...ita, ...spa].map(foldTerm));
  return words.has(term);
}
