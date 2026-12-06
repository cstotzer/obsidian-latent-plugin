// The texts of the embedding self-test's notices (embedding-model "The user can test the embedding
// model"). Plain functions, so the wording is tested without Obsidian.

import type { GoVerdict } from './smoke-test';
import type { ThreadReason } from './threads';

export type SelfTestStep = 'download' | 'load' | 'benchmark' | 'smoke test';

export const ALREADY_RUNNING = 'A test of the embedding model is already running.';

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

export function failedNotice(step: SelfTestStep, reason: string): string {
  return `Latent: the embedding test failed at the ${step} step: ${reason}`;
}

export interface ResultSummary {
  readonly platform: string;
  readonly threads: number;
  readonly threadReason: ThreadReason;
  readonly loadMs: number;
  /** The model was loaded already; `loadMs` is the time of its first load. */
  readonly alreadyLoaded?: boolean;
  readonly sectionsPerSecond: number;
  /** Information only: the same measure with texts cut at 128 tokens. */
  readonly sectionsPerSecond128: number;
  readonly smokeHits: number;
  readonly smokeTotal: number;
  readonly verdict: GoVerdict;
}

const THREAD_REASON_WORDS: Record<ThreadReason, string> = {
  threads: '',
  'no-shared-array-buffer': 'no shared memory on this device',
  'no-wasm-threads': 'WebAssembly threads are not supported here',
  'one-core': 'few CPU cores',
  'runtime-fallback': 'the runtime fell back after the threads failed to start',
};

/** "4 threads", or "1 thread (<the reason in words>)". */
export function threadsText(threads: number, reason: ThreadReason): string {
  if (threads > 1) return `${threads} threads`;
  const words = THREAD_REASON_WORDS[reason];
  return words === '' ? '1 thread' : `1 thread (${words})`;
}

/** "load 3.2 s", or "already loaded (first load 3.2 s)" when the model was loaded before this run. */
function loadText(result: ResultSummary): string {
  return result.alreadyLoaded ? `already loaded (first load ${seconds(result.loadMs)})` : `load ${seconds(result.loadMs)}`;
}

/** Threads, load time, sections per second at 256 tokens (and at 128), the smoke-test score, and the go criteria. */
export function resultNotice(result: ResultSummary): string {
  const measured = `Latent embedding test on ${result.platform}: ${threadsText(result.threads, result.threadReason)}, ${loadText(result)}, ${result.sectionsPerSecond.toFixed(1)} sections/s at 256 tokens (${result.sectionsPerSecond128.toFixed(1)} at 128), smoke test ${result.smokeHits} of ${result.smokeTotal}.`;
  if (result.verdict.allMet) return `${measured} The go criteria are met on this device.`;
  const missed = result.verdict.criteria.filter((criterion) => !criterion.met).map((criterion) => criterion.text);
  return `${measured} Go criteria not met: ${missed.join('; ')}.`;
}
