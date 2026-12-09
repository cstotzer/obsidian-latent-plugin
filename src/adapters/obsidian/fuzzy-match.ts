// FuzzyMatch over Obsidian's `prepareFuzzySearch`, the quick switcher's matcher (find-note design
// Q1). The only place that imports it. `prepareFuzzySearch` answers `{ score, matches }` or null, a
// higher (less negative) score being better; only the score is passed on. Logs nothing.

import { prepareFuzzySearch } from 'obsidian';
import type { FuzzyMatch } from '../../core/ports/fuzzy-match';

export class ObsidianFuzzyMatch implements FuzzyMatch {
  prepare(query: string): (text: string) => number | null {
    const search = prepareFuzzySearch(query);
    return (text) => search(text)?.score ?? null;
  }
}
