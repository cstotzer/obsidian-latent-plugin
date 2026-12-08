// Reciprocal rank fusion of the rankings (hybrid-search design D7): a hit's score comes from its rank
// in each ranking that ran, so scores order one response and say nothing across responses. A section's
// parts are merged into their best part before, so no section takes two ranks.

import type { RankedSection } from './keyword-index';
import type { SearchLevel } from './request';

export const RRF_K = 60;

/** How many entries each ranking hands to the fusion: more than asked, so one ranking can lift the other's. */
export const candidateCount = (limit: number): number => Math.max(limit * 5, 50);

export interface ScoredSection {
  readonly section: RankedSection;
  readonly score: number;
}

export function sectionKey({ path, headings }: RankedSection): string {
  return JSON.stringify([path, ...headings.map((step) => [step.text, step.ordinal])]);
}

/** One entry per section: its best score, and the lines of all its parts. */
export function bestPerSection(parts: Iterable<ScoredSection>): ScoredSection[] {
  const sections = new Map<string, ScoredSection>();
  for (const { section, score } of parts) {
    const key = sectionKey(section);
    const held = sections.get(key);
    if (!held) {
      sections.set(key, { section: { path: section.path, headings: section.headings, lines: section.lines }, score });
      continue;
    }
    const lines = [Math.min(held.section.lines[0], section.lines[0]), Math.max(held.section.lines[1], section.lines[1])] as const;
    sections.set(key, { section: { ...held.section, lines }, score: Math.max(held.score, score) });
  }
  return [...sections.values()];
}

/** A ranking reduced to the best section of each note. */
export function bestPerNote(ranking: readonly RankedSection[]): RankedSection[] {
  const seen = new Set<string>();
  return ranking.filter(({ path }) => !seen.has(path) && seen.add(path));
}

export const compareSections = (a: RankedSection, b: RankedSection): number => {
  const left = a.path === b.path ? sectionKey(a) : a.path;
  const right = a.path === b.path ? sectionKey(b) : b.path;
  return left < right ? -1 : left > right ? 1 : 0;
};

/**
 * The rankings that ran, as one list: `1 / (60 + rank)` summed, over what first place in every ranking
 * would give, so the score is in (0, 1]. At level `note` the rankings meet by path.
 */
export function fuse(rankings: readonly (readonly RankedSection[])[], level: SearchLevel): ScoredSection[] {
  const hits = new Map<string, { section: RankedSection; best: number; sum: number }>();
  for (const ranking of rankings) {
    ranking.forEach((section, index) => {
      const rank = index + 1;
      const key = level === 'note' ? section.path : sectionKey(section);
      const hit = hits.get(key) ?? { section, best: rank, sum: 0 };
      // The better ranked section stands for a note.
      if (rank < hit.best) Object.assign(hit, { section, best: rank });
      hit.sum += 1 / (RRF_K + rank);
      hits.set(key, hit);
    });
  }
  const top = rankings.length / (RRF_K + 1);
  return [...hits.values()]
    .map(({ section, sum }) => ({ section, score: Math.min(1, sum / top) }))
    .sort((a, b) => b.score - a.score || compareSections(a.section, b.section));
}
