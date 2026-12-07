// The meaning ranking (hybrid-search design D7): one pass over the stored unit vectors, so cosine is
// a dot product. Synchronous, so no run changes the store in the middle.

import type { SectionStore } from '../vault-index/store';
import { bestPerSection, compareSections, type ScoredSection } from './fusion';
import type { RankedSection } from './keyword-index';

export function rankVectors(
  store: Pick<SectionStore, 'forEach'>,
  query: Float32Array,
  allow: (path: string) => boolean,
  candidates: number,
): RankedSection[] {
  const parts: ScoredSection[] = [];
  store.forEach((section, vector) => {
    if (!allow(section.path)) return;
    let score = 0;
    for (let i = 0; i < query.length; i++) score += query[i] * vector[i];
    parts.push({ section, score });
  });
  return bestPerSection(parts)
    .sort((a, b) => b.score - a.score || compareSections(a.section, b.section))
    .slice(0, candidates)
    .map(({ section }) => section);
}
