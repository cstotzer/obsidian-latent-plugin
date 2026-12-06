// Scoring and go criteria of the embedding self-test (embedding-runtime design D9), pure. Vectors
// are normalized, so cosine similarity is the dot product.

import type { FixtureQuery } from './self-test-fixture';

/** A query counts as a hit when its expected section ranks at most this high. */
export const TOP_N = 3;
/** The smoke test passes with at least this many hits of its 10 queries. */
export const MIN_HITS = 8;
/** The go criteria (design D9, A6). */
export const MAX_LOAD_MS = 20_000;
export const MIN_SECTIONS_PER_SECOND = 5;

export interface QueryRank {
  readonly id: string;
  readonly rank: number;
}

export interface SmokeResult {
  readonly hits: number;
  readonly total: number;
  readonly ranks: readonly QueryRank[];
  /** The largest deviation of any vector's length from 1. */
  readonly maxNormDeviation: number;
}

export function dot(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let index = 0; index < a.length; index++) sum += (a[index] ?? 0) * (b[index] ?? 0);
  return sum;
}

/**
 * The rank (1 is best) of section `expectedIndex` for `query`: one more than the number of other
 * sections that score at least as high, so a tie counts against the expected section and a
 * broken pipeline (all vectors equal) cannot pass.
 */
export function rankOf(query: Float32Array, sections: readonly Float32Array[], expectedIndex: number): number {
  const expected = sections[expectedIndex];
  if (!expected) throw new Error(`no section at index ${expectedIndex}`);
  const target = dot(query, expected);
  let rank = 1;
  sections.forEach((section, index) => {
    if (index !== expectedIndex && dot(query, section) >= target) rank++;
  });
  return rank;
}

export function scoreSmokeTest(
  queries: readonly FixtureQuery[],
  queryVectors: readonly Float32Array[],
  sectionIds: readonly string[],
  sectionVectors: readonly Float32Array[],
): SmokeResult {
  const ranks: QueryRank[] = queries.map((query, index) => {
    const vector = queryVectors[index];
    const expectedIndex = sectionIds.indexOf(query.expected);
    if (!vector || expectedIndex < 0) throw new Error(`query ${query.id} has no vector or no expected section`);
    return { id: query.id, rank: rankOf(vector, sectionVectors, expectedIndex) };
  });
  let maxNormDeviation = 0;
  for (const vector of [...queryVectors, ...sectionVectors]) {
    maxNormDeviation = Math.max(maxNormDeviation, Math.abs(Math.sqrt(dot(vector, vector)) - 1));
  }
  return { hits: ranks.filter((entry) => entry.rank <= TOP_N).length, total: queries.length, ranks, maxNormDeviation };
}

export interface Criterion {
  readonly id: 'load' | 'speed' | 'smoke';
  readonly met: boolean;
  readonly value: number;
  readonly limit: number;
  /** For example "load time 4.2 s (limit 20 s)". */
  readonly text: string;
}

export interface GoVerdict {
  readonly criteria: readonly Criterion[];
  readonly allMet: boolean;
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

/** Compares the measurements with the go criteria: load under 20 s, 5 sections/s or more, 8 hits or more. */
export function evaluateGoCriteria(measured: { loadMs: number; sectionsPerSecond: number; hits: number }): GoVerdict {
  const criteria: Criterion[] = [
    {
      id: 'load',
      met: measured.loadMs < MAX_LOAD_MS,
      value: measured.loadMs,
      limit: MAX_LOAD_MS,
      text: `load time ${seconds(measured.loadMs)} (limit ${seconds(MAX_LOAD_MS).replace('.0', '')})`,
    },
    {
      id: 'speed',
      met: measured.sectionsPerSecond >= MIN_SECTIONS_PER_SECOND,
      value: measured.sectionsPerSecond,
      limit: MIN_SECTIONS_PER_SECOND,
      text: `${measured.sectionsPerSecond.toFixed(1)} sections/s at 256 tokens (needs ${MIN_SECTIONS_PER_SECOND})`,
    },
    {
      id: 'smoke',
      met: measured.hits >= MIN_HITS,
      value: measured.hits,
      limit: MIN_HITS,
      text: `smoke test ${measured.hits} of 10 (needs ${MIN_HITS})`,
    },
  ];
  return { criteria, allMet: criteria.every((criterion) => criterion.met) };
}
