// FuzzyMatch port (find-note design Q1): the quick switcher's matcher behind a narrow interface, so
// core never sees Obsidian. A score only orders the names of one call: it is never returned, stored or
// logged, and its scale is the matcher's own. The adapter is src/adapters/obsidian/fuzzy-match.ts.

export interface FuzzyMatch {
  /** Prepares a query once; the matcher answers a score (higher is better) or null for no match. */
  prepare(query: string): (text: string) => number | null;
}
