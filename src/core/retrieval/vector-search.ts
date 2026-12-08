// The meaning ranking (hybrid-search design D7): one pass over the stored unit vectors, so cosine is
// a dot product. Synchronous, so no run changes the store in the middle.

import type { SectionStore, StoredSection } from '../vault-index/store';
import { bestPerSection, compareSections, type ScoredSection } from './fusion';
import type { RankedSection } from './keyword-index';

/**
 * The mean of unit vectors, each row counting once, as a unit vector (related-and-read design D2);
 * null without rows or when they cancel out.
 */
export function meanVector(rows: readonly Float32Array[], dimensions: number): Float32Array | null {
  const sum = new Float64Array(dimensions);
  for (const row of rows) for (let i = 0; i < dimensions; i++) sum[i] += row[i];
  const length = Math.hypot(...sum);
  return length > 0 ? Float32Array.from(sum, (value) => value / length) : null;
}

export function rankVectors(
  store: Pick<SectionStore, 'forEach'>,
  query: Float32Array,
  allow: (path: string) => boolean,
  candidates: number,
  /** Leaves single sections out, asked after `allow`. */
  skip?: (section: StoredSection) => boolean,
): RankedSection[] {
  const parts: ScoredSection[] = [];
  store.forEach((section, vector) => {
    if (!allow(section.path) || skip?.(section)) return;
    let score = 0;
    for (let i = 0; i < query.length; i++) score += query[i] * vector[i];
    parts.push({ section, score });
  });
  return bestPerSection(parts)
    .sort((a, b) => b.score - a.score || compareSections(a.section, b.section))
    .slice(0, candidates)
    .map(({ section }) => section);
}
