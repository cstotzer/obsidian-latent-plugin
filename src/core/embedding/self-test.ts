// The embedding self-test (embedding-runtime design D9, embedding-threads D12): downloads missing
// files, loads the model, measures speed at 256 tokens (the go measure) and, for information, at 128
// tokens, reports the thread count, runs the retrieval smoke test, logs the numbers and tells the user
// in notices. One run at a time. Everything outside core comes in through ports; nothing it logs
// holds a text or a vector, only ids, ranks and numbers.

import type { Log } from '../diagnostics/logger';
import type { Embedder } from '../ports/embedder';
import type { ModelEntry } from './catalog';
import { ensureModelFiles, missingFiles, type ModelFilePorts } from './model-files';
import type { ThreadReason } from './threads';
import { benchmarkTexts, FIXTURE_QUERIES, FIXTURE_SECTIONS } from './self-test-fixture';
import {
  ALREADY_RUNNING,
  downloadFinishedNotice,
  downloadStartedNotice,
  failedNotice,
  resultNotice,
  type SelfTestStep,
} from './self-test-message';
import { evaluateGoCriteria, scoreSmokeTest, type GoVerdict, type QueryRank } from './smoke-test';

/** Batches of 8; 4 of them: the first is the cold one, the other three the warm ones. */
export const BATCH_SIZE = 8;
export const BATCH_COUNT = 4;
export const BENCHMARK_TOKENS = 256;
/** The same texts cut at 128 tokens, for information only: the go criteria use the 256-token number. */
export const SHORT_BENCHMARK_TOKENS = 128;

export interface PlatformFacts {
  /** `ios`, `android`, `macos`, `windows` or `linux`. */
  readonly platform: string;
  readonly hardwareConcurrency?: number;
  /** `performance.memory.usedJSHeapSize` of the main thread, where the browser has it. */
  readonly usedJSHeapSize?: number;
}

export interface SelfTestDependencies {
  readonly entry: ModelEntry;
  readonly files: ModelFilePorts;
  readonly embedder: Embedder;
  readonly log: Log;
  readonly notice: (message: string) => void;
  readonly facts: () => PlatformFacts;
}

export interface SelfTestResult {
  readonly platform: string;
  readonly downloaded: boolean;
  readonly downloadMs: number;
  readonly loadMs: number;
  readonly coldBatchMs: number;
  /** The mean of the warm batches. */
  readonly warmBatchMs: number;
  readonly msPerSection: number;
  readonly sectionsPerSecond: number;
  /** How many WebAssembly threads the embedding worker ran, and why (embedding-threads D3). */
  readonly threads: number;
  readonly threadReason: ThreadReason;
  /** The mean of the warm 128-token batches, and the speed they give; for information only. */
  readonly warmBatchMs128: number;
  readonly sectionsPerSecond128: number;
  readonly smokeHits: number;
  readonly ranks: readonly QueryRank[];
  readonly maxNormDeviation: number;
  readonly verdict: GoVerdict;
}

export type SelfTestOutcome =
  | { readonly status: 'finished'; readonly result: SelfTestResult }
  | { readonly status: 'failed'; readonly step: SelfTestStep; readonly reason: string }
  | { readonly status: 'already-running' };

class StepFailed extends Error {
  constructor(readonly step: SelfTestStep, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = 'StepFailed';
  }
}

async function inStep<T>(step: SelfTestStep, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw new StepFailed(step, error);
  }
}

export class SelfTest {
  private running = false;

  constructor(private readonly deps: SelfTestDependencies) {}

  get isRunning(): boolean {
    return this.running;
  }

  async run(): Promise<SelfTestOutcome> {
    if (this.running) {
      this.deps.notice(ALREADY_RUNNING);
      return { status: 'already-running' };
    }
    this.running = true;
    try {
      const result = await this.measure();
      this.deps.log.info('Embedding self-test finished', {
        ...this.deps.facts(),
        platform: result.platform,
        downloaded: result.downloaded,
        downloadMs: result.downloadMs,
        loadMs: result.loadMs,
        coldBatchMs: result.coldBatchMs,
        warmBatchMs: result.warmBatchMs,
        msPerSection: result.msPerSection,
        sectionsPerSecond: result.sectionsPerSecond,
        threads: result.threads,
        threadReason: result.threadReason,
        warmBatchMs128: result.warmBatchMs128,
        sectionsPerSecond128: result.sectionsPerSecond128,
        smokeHits: result.smokeHits,
        ranks: result.ranks,
        maxNormDeviation: result.maxNormDeviation,
        criteria: result.verdict.criteria.map(({ id, met, value, limit }) => ({ id, met, value, limit })),
      });
      this.deps.notice(
        resultNotice({
          platform: result.platform,
          threads: result.threads,
          threadReason: result.threadReason,
          loadMs: result.loadMs,
          sectionsPerSecond: result.sectionsPerSecond,
          sectionsPerSecond128: result.sectionsPerSecond128,
          smokeHits: result.smokeHits,
          smokeTotal: FIXTURE_QUERIES.length,
          verdict: result.verdict,
        }),
      );
      return { status: 'finished', result };
    } catch (error) {
      const step = error instanceof StepFailed ? error.step : 'benchmark';
      const reason = error instanceof Error ? error.message : String(error);
      this.deps.log.error('Embedding self-test failed', { step, reason });
      this.deps.notice(failedNotice(step, reason));
      return { status: 'failed', step, reason };
    } finally {
      this.running = false;
    }
  }

  private async measure(): Promise<SelfTestResult> {
    const { entry, files, embedder, notice } = this.deps;
    const now = files.now;

    // 1. Download what is missing.
    const missing = await inStep('download', () => missingFiles(entry, files.store));
    let downloadMs = 0;
    if (missing.length > 0) {
      notice(downloadStartedNotice(missing.reduce((sum, file) => sum + file.size, 0)));
      const downloaded = await inStep('download', () => ensureModelFiles(entry, files, this.deps.log));
      downloadMs = downloaded.ms;
      notice(downloadFinishedNotice(downloadMs));
    }

    // 2. Load the model.
    const loadStarted = now();
    const loaded = await inStep('load', () => embedder.load(entry));
    const loadMs = now() - loadStarted;

    // 3. Speed: 4 batches of 8 texts of at least 256 tokens, cut at 256 (the go measure), then the
    // same texts cut at 128 (information only).
    const texts = benchmarkTexts(BATCH_SIZE * BATCH_COUNT);
    const batchMs = await this.timeBatches(texts, BENCHMARK_TOKENS);
    const coldBatchMs = batchMs[0] ?? 0;
    const warm = batchMs.slice(1);
    const warmTotalMs = warm.reduce((sum, ms) => sum + ms, 0);
    const warmBatchMs = warmTotalMs / warm.length;
    const warmSections = warm.length * BATCH_SIZE;
    const msPerSection = warmTotalMs / warmSections;
    const sectionsPerSecond = warmTotalMs > 0 ? warmSections / (warmTotalMs / 1000) : Number.POSITIVE_INFINITY;
    const warm128 = (await this.timeBatches(texts, SHORT_BENCHMARK_TOKENS)).slice(1);
    const warm128TotalMs = warm128.reduce((sum, ms) => sum + ms, 0);
    const warmBatchMs128 = warm128TotalMs / warm128.length;
    const sectionsPerSecond128 = warm128TotalMs > 0 ? (warm128.length * BATCH_SIZE) / (warm128TotalMs / 1000) : Number.POSITIVE_INFINITY;

    // 4. Retrieval: the fixed sections and queries, ranked by dot product.
    const sectionVectors = await inStep('smoke test', () => this.embedAll(FIXTURE_SECTIONS.map((section) => entry.passagePrefix + section.text)));
    const queryVectors = await inStep('smoke test', () => this.embedAll(FIXTURE_QUERIES.map((query) => entry.queryPrefix + query.query)));
    const smoke = scoreSmokeTest(FIXTURE_QUERIES, queryVectors, FIXTURE_SECTIONS.map((section) => section.id), sectionVectors);
    const verdict = evaluateGoCriteria({ loadMs, sectionsPerSecond, hits: smoke.hits });

    return {
      platform: this.deps.facts().platform,
      downloaded: missing.length > 0,
      downloadMs,
      loadMs,
      coldBatchMs,
      warmBatchMs,
      msPerSection,
      sectionsPerSecond,
      threads: loaded.threads.count,
      threadReason: loaded.threads.reason,
      warmBatchMs128,
      sectionsPerSecond128,
      smokeHits: smoke.hits,
      ranks: smoke.ranks,
      maxNormDeviation: smoke.maxNormDeviation,
      verdict,
    };
  }

  /** Embeds the texts in `BATCH_COUNT` batches of 8 cut at `maxTokens`; the time of each batch. */
  private async timeBatches(texts: string[], maxTokens: number): Promise<number[]> {
    const batchMs: number[] = [];
    for (let batch = 0; batch < BATCH_COUNT; batch++) {
      const started = this.deps.files.now();
      await inStep('benchmark', () => this.deps.embedder.embed(texts.slice(batch * BATCH_SIZE, (batch + 1) * BATCH_SIZE), { maxTokens }));
      batchMs.push(this.deps.files.now() - started);
    }
    return batchMs;
  }

  /** Embeds `texts` in batches of 8 at the model's cap and returns the vectors in order. */
  private async embedAll(texts: string[]): Promise<Float32Array[]> {
    const vectors: Float32Array[] = [];
    for (let at = 0; at < texts.length; at += BATCH_SIZE) {
      const result = await this.deps.embedder.embed(texts.slice(at, at + BATCH_SIZE), { maxTokens: this.deps.entry.maxTokens });
      vectors.push(...result.vectors);
    }
    return vectors;
  }
}
