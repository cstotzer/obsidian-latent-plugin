// The texts of the embedding self-test's notices (embedding-model "The user can test the embedding
// model"). Plain functions, so the wording is tested without Obsidian.

import type { GoVerdict } from './smoke-test';

export type SelfTestStep = 'download' | 'load' | 'benchmark' | 'smoke test';

export const ALREADY_RUNNING = 'A test of the embedding model is already running.';

/** Decimal megabytes, as Hugging Face and the file manager show them. */
export function formatSize(bytes: number): string {
  return bytes >= 1_000_000 ? `${Math.round(bytes / 1_000_000)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

export function downloadStartedNotice(totalBytes: number): string {
  return `Latent: downloading the embedding model (${formatSize(totalBytes)}) …`;
}

export function downloadFinishedNotice(ms: number): string {
  return `Latent: the embedding model is downloaded (${seconds(ms)}).`;
}

export function failedNotice(step: SelfTestStep, reason: string): string {
  return `Latent: the embedding test failed at the ${step} step: ${reason}`;
}

export interface ResultSummary {
  readonly platform: string;
  readonly loadMs: number;
  readonly sectionsPerSecond: number;
  readonly smokeHits: number;
  readonly smokeTotal: number;
  readonly verdict: GoVerdict;
}

/** Load time, sections per second at 256 tokens, the smoke-test score, and the go criteria. */
export function resultNotice(result: ResultSummary): string {
  const measured = `Latent embedding test on ${result.platform}: load ${seconds(result.loadMs)}, ${result.sectionsPerSecond.toFixed(1)} sections/s at 256 tokens, smoke test ${result.smokeHits} of ${result.smokeTotal}.`;
  if (result.verdict.allMet) return `${measured} The go criteria are met on this device.`;
  const missed = result.verdict.criteria.filter((criterion) => !criterion.met).map((criterion) => criterion.text);
  return `${measured} Go criteria not met: ${missed.join('; ')}.`;
}
