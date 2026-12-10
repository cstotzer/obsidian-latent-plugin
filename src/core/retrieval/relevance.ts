// The relevance cutoff (search-cutoff design Q1, Q2, Q4; ADR 0013): what is close enough to be a hit,
// decided on each ranking before the rankings are fused. Search and related call it; nothing else
// decides a cutoff. The numbers come from the model's catalog entry (`ModelEntry.relevance`) and are
// shifted here by the level the user chose. Pure and synchronous.

import type { RelevancePreset } from '../embedding/catalog';
import type { RankedSection } from './keyword-index';

export const CUTOFF_LEVELS = ['off', 'loose', 'normal', 'strict'] as const;
export type CutoffLevel = (typeof CUTOFF_LEVELS)[number];

/** How a hit passed: by meaning at the floor, by meaning below it with a keyword match, or by keywords. */
export type Band = 'strong' | 'weak' | 'keyword';

/** What `Strict` and `Loose` shift the floor and the drops by. */
export const LEVEL_STEP = 0.02;

const MIN_DROP = 0.01;

/** Room for the rounding of 32-bit similarities, far below any difference that means something. */
const EPSILON = 1e-6;

/** The preset as the level shifts it. `Off` has no thresholds: it skips the cutoff. */
export function thresholdsFor(preset: RelevancePreset, level: Exclude<CutoffLevel, 'off'>): RelevancePreset {
  const step = level === 'strict' ? LEVEL_STEP : level === 'loose' ? -LEVEL_STEP : 0;
  if (step === 0) return preset;
  return {
    floor: preset.floor + step,
    weakBand: preset.weakBand,
    drop: Math.max(MIN_DROP, preset.drop - step),
    relatedDrop: Math.max(MIN_DROP, preset.relatedDrop - step),
  };
}

/** A keyword hit matches at least this many of the query's counted terms. */
export const requiredTerms = (counted: number): number => Math.ceil(counted / 2);

/** A similarity as the logs show it: two decimals, or null without one. */
export const roundSimilarity = (similarity: number | null): number | null =>
  similarity === null ? null : Math.round(similarity * 100) / 100;

export interface MeaningEntry {
  readonly section: RankedSection;
  readonly similarity: number;
}

export interface KeywordEntry {
  readonly section: RankedSection;
  /** Distinct counted terms of the query the section matches. */
  readonly matched: number;
}

export type Survivor = RankedSection & { readonly band: Band };

export interface CutInput {
  /** The meaning ranking's candidates, best first; null when it did not run. */
  readonly meaning: readonly MeaningEntry[] | null;
  /** The keyword ranking's candidates, best first; null when it did not run: then no weak band passes. */
  readonly keyword: readonly KeywordEntry[] | null;
  /** How many terms the query counts. */
  readonly counted: number;
  /** Null for a related call on a note or section, which has no floor. */
  readonly floor: number | null;
  readonly weakBand: number;
  readonly drop: number;
  /** What the rankings meet by: the section, or the note at level `note`. */
  readonly key: (section: RankedSection) => string;
}

export interface CutCounts {
  /** Meaning candidates under the floor that did not pass. */
  readonly belowFloor: number;
  /** Meaning candidates past the floor test but more than the drop below the best. */
  readonly belowDrop: number;
  /** Keyword candidates matching fewer than half of the counted terms. */
  readonly keywordUnderMatched: number;
  /** Sections (or notes) that were a candidate and passed in no ranking. */
  readonly cut: number;
}

export interface CutResult {
  /** The survivors of each ranking, still in rank order; null for a ranking that did not run. */
  readonly meaning: Survivor[] | null;
  readonly keyword: Survivor[] | null;
  readonly counts: CutCounts;
  /** The best candidate of the meaning ranking, or null without one. */
  readonly topSimilarity: number | null;
}

function cutKeywords(entries: readonly KeywordEntry[], counted: number): { kept: Survivor[]; underMatched: number } {
  const required = requiredTerms(counted);
  const kept = entries.filter((entry) => entry.matched >= required).map(({ section }): Survivor => ({ ...section, band: 'keyword' }));
  return { kept, underMatched: entries.length - kept.length };
}

function cutMeaning(
  entries: readonly MeaningEntry[],
  { floor, weakBand, drop, key }: CutInput,
  confirmed: ReadonlySet<string>,
): { kept: Survivor[]; belowFloor: number; belowDrop: number; best: number | null } {
  const best = entries.length > 0 ? Math.max(...entries.map((entry) => entry.similarity)) : null;
  const kept: Survivor[] = [];
  let belowFloor = 0;
  let belowDrop = 0;
  for (const { section, similarity } of entries) {
    let band: Band = 'strong';
    if (floor !== null && similarity < floor - EPSILON) {
      if (similarity < floor - weakBand - EPSILON || !confirmed.has(key(section))) {
        belowFloor++;
        continue;
      }
      band = 'weak';
    }
    if (similarity < (best as number) - drop - EPSILON) {
      belowDrop++;
      continue;
    }
    kept.push({ ...section, band });
  }
  return { kept, belowFloor, belowDrop, best };
}

/** The cut over both rankings: the keyword one first, as it confirms the weak band of the other. */
export function cutRankings(input: CutInput): CutResult {
  const { meaning, keyword, counted, key } = input;
  const words = keyword ? cutKeywords(keyword, counted) : null;
  const confirmed = new Set(words?.kept.map(key));
  const vectors = meaning ? cutMeaning(meaning, input, confirmed) : null;
  const kept = new Set([...(words?.kept ?? []), ...(vectors?.kept ?? [])].map(key));
  const dropped = new Set(
    [...(meaning ?? []), ...(keyword ?? [])].map(({ section }) => key(section)).filter((name) => !kept.has(name)),
  );
  return {
    meaning: vectors?.kept ?? null,
    keyword: words?.kept ?? null,
    counts: {
      belowFloor: vectors?.belowFloor ?? 0,
      belowDrop: vectors?.belowDrop ?? 0,
      keywordUnderMatched: words?.underMatched ?? 0,
      cut: dropped.size,
    },
    topSimilarity: vectors?.best ?? null,
  };
}
