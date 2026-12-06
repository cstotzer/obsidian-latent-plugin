// The embedding self-test (embedding-runtime design D9): downloads missing files, loads the model,
// measures speed at 256 tokens, runs the retrieval smoke test, logs the numbers and tells the user
// in notices. One run at a time. Everything outside core comes in through ports; nothing it logs
// holds a text or a vector, only ids, ranks and numbers.

import type { Log } from '../diagnostics/logger';
import type { Embedder } from '../ports/embedder';
import type { ModelEntry } from './catalog';
import { ensureModelFiles, missingFiles, type ModelFilePorts } from './model-files';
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
        smokeHits: result.smokeHits,
        ranks: result.ranks,
        maxNormDeviation: result.maxNormDeviation,
        criteria: result.verdict.criteria.map(({ id, met, value, limit }) => ({ id, met, value, limit })),
      });
      this.deps.notice(
        resultNotice({
          platform: result.platform,
          loadMs: result.loadMs,
          sectionsPerSecond: result.sectionsPerSecond,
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
    await inStep('load', () => embedder.load(entry));
    const loadMs = now() - loadStarted;

    // 3. Speed: 4 batches of 8 texts of at least 256 tokens, cut at 256.
    const texts = benchmarkTexts(BATCH_SIZE * BATCH_COUNT);
    const batchMs: number[] = [];
    for (let batch = 0; batch < BATCH_COUNT; batch++) {
      const started = now();
      await inStep('benchmark', () => embedder.embed(texts.slice(batch * BATCH_SIZE, (batch + 1) * BATCH_SIZE), { maxTokens: BENCHMARK_TOKENS }));
      batchMs.push(now() - started);
    }
    const coldBatchMs = batchMs[0] ?? 0;
    const warm = batchMs.slice(1);
    const warmTotalMs = warm.reduce((sum, ms) => sum + ms, 0);
    const warmBatchMs = warmTotalMs / warm.length;
    const warmSections = warm.length * BATCH_SIZE;
    const msPerSection = warmTotalMs / warmSections;
    const sectionsPerSecond = warmTotalMs > 0 ? warmSections / (warmTotalMs / 1000) : Number.POSITIVE_INFINITY;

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
      smokeHits: smoke.hits,
      ranks: smoke.ranks,
      maxNormDeviation: smoke.maxNormDeviation,
      verdict,
    };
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
