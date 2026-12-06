// WorkerEmbedder: the Embedder port over a Web Worker (embedding-model, design D8). The worker is
// created lazily on the first request through an injected `createWorker` (main.ts passes the
// Blob-URL factory), takes one request at a time, and is stopped on a time limit, a crash or
// dispose; the next request starts a new one. Every pending request ends with an error that names
// what happened: nothing waits forever. Runs on the main thread: no obsidian, no runtime libraries
// (ADR 0003).

import type { Log } from '../../core/diagnostics/logger';
import { RUNTIME_WASM, type ModelEntry } from '../../core/embedding/catalog';
import {
  EmbeddingFailed,
  EmbeddingTimeout,
  EmbeddingUnloaded,
  EmbeddingWorkerStopped,
} from '../../core/embedding/errors';
import type { Timers } from '../../core/embedding/model-files';
import type { EmbedOptions, EmbedResult, Embedder, LoadInfo } from '../../core/ports/embedder';
import type { HostMessage, WorkerMessage } from './protocol';

/** The part of a Worker the host uses; tests pass a fake. */
export interface WorkerLike {
  postMessage(message: HostMessage, transfer?: Transferable[]): void;
  terminate(): void;
  addEventListener(type: 'message', listener: (event: { data: WorkerMessage }) => void): void;
  addEventListener(type: 'error' | 'messageerror', listener: (event: { message?: string }) => void): void;
}

export const LOAD_LIMIT_MS = 180_000;
export const EMBED_LIMIT_MS = 60_000;

export interface WorkerEmbedderOptions {
  /** Starts a worker; called on the first request and again after the worker was stopped. */
  createWorker: () => WorkerLike;
  /** The model `embed` loads when nothing was loaded yet. */
  model: ModelEntry;
  timers: Timers;
  log: Log;
}

interface Pending {
  readonly id: number;
  readonly kind: 'load' | 'embed';
  readonly entryId?: string;
  readonly message: HostMessage;
  readonly limitMs: number;
  readonly resolve: (value: never) => void;
  readonly reject: (error: Error) => void;
  timer?: unknown;
}

export class WorkerEmbedder implements Embedder {
  private worker: WorkerLike | null = null;
  private nextId = 1;
  private disposed = false;
  private readonly queue: Pending[] = [];
  private inFlight: Pending | null = null;
  /** The model loaded in the current worker, and the load in progress. */
  private loaded: { entryId: string; info: LoadInfo } | null = null;
  private loading: { entryId: string; promise: Promise<LoadInfo> } | null = null;

  constructor(private readonly options: WorkerEmbedderOptions) {}

  load(entry: ModelEntry): Promise<LoadInfo> {
    if (this.disposed) return Promise.reject(new EmbeddingUnloaded('the plugin unloaded'));
    if (this.loaded?.entryId === entry.id) return Promise.resolve({ ...this.loaded.info, alreadyLoaded: true });
    if (this.loading?.entryId === entry.id) return this.loading.promise;
    const promise = this.send<LoadInfo>('load', { type: 'load', id: this.nextId++, model: entry, wasm: RUNTIME_WASM }, LOAD_LIMIT_MS);
    const loading = { entryId: entry.id, promise };
    this.loading = loading;
    promise.then(
      (info) => {
        if (this.loading === loading) {
          this.loading = null;
          this.loaded = { entryId: entry.id, info };
        }
      },
      () => {
        if (this.loading === loading) this.loading = null;
      },
    );
    return promise;
  }

  async embed(texts: string[], options: EmbedOptions = {}): Promise<EmbedResult> {
    await this.load(this.options.model);
    const maxTokens = options.maxTokens ?? this.options.model.maxTokens;
    return this.send<EmbedResult>('embed', { type: 'embed', id: this.nextId++, text: texts, maxTokens }, EMBED_LIMIT_MS);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const hadWorker = this.worker !== null;
    this.stopWorker();
    this.failAll(() => new EmbeddingUnloaded('the plugin unloaded'));
    if (hadWorker) this.options.log.info('Embedding worker stopped', { reason: 'unloaded' });
  }

  // --- requests ------------------------------------------------------------------------------

  private send<T>(kind: 'load' | 'embed', message: HostMessage, limitMs: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (this.disposed) {
        reject(new EmbeddingUnloaded('the plugin unloaded'));
        return;
      }
      this.queue.push({ id: message.id, kind, entryId: message.type === 'load' ? message.model.id : undefined, message, limitMs, resolve, reject });
      this.pump();
    });
  }

  private pump(): void {
    if (this.inFlight || this.queue.length === 0) return;
    const pending = this.queue.shift();
    if (!pending) return;
    let worker: WorkerLike;
    try {
      worker = this.ensureWorker();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.options.log.error('Embedding worker stopped unexpectedly', { reason: `the worker could not start: ${reason}` });
      pending.reject(new EmbeddingWorkerStopped(`the embedding worker could not start: ${reason}`));
      this.failAll(() => new EmbeddingWorkerStopped(`the embedding worker could not start: ${reason}`));
      return;
    }
    this.inFlight = pending;
    pending.timer = this.options.timers.setTimeout(() => {
      this.onTimeout(pending);
    }, pending.limitMs);
    try {
      worker.postMessage(pending.message);
    } catch (error) {
      this.crash(`posting a message failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private ensureWorker(): WorkerLike {
    if (this.worker) return this.worker;
    const worker = this.options.createWorker();
    this.worker = worker;
    worker.addEventListener('message', (event) => {
      if (this.worker === worker) this.onMessage(event.data);
    });
    worker.addEventListener('error', (event) => {
      if (this.worker === worker) this.crash(event.message || 'the worker raised an error');
    });
    worker.addEventListener('messageerror', () => {
      if (this.worker === worker) this.crash('the worker sent a message that could not be read');
    });
    this.options.log.info('Embedding worker started');
    return worker;
  }

  private onMessage(message: WorkerMessage): void {
    if (message.type === 'log') {
      this.options.log[message.level](message.message, ...(message.details ? [message.details] : []));
      return;
    }
    const pending = this.inFlight;
    if (!pending || pending.id !== message.id) return; // an answer to a request that already ended
    this.options.timers.clearTimeout(pending.timer);
    this.inFlight = null;
    if (message.type === 'loaded') {
      const { threads } = message;
      this.options.log.info('Embedding model loaded', { model: pending.entryId, ms: message.ms, dimensions: message.dimensions });
      this.options.log.info('Embedding threads', {
        count: threads.count,
        reason: threads.reason,
        hardwareConcurrency: threads.hardwareConcurrency,
        sharedArrayBuffer: threads.sharedArrayBuffer,
        crossOriginIsolated: threads.crossOriginIsolated,
      });
      pending.resolve({ ms: message.ms, dimensions: message.dimensions, threads } as never);
    } else if (message.type === 'embedded') {
      this.options.log.debug('Embedded a batch', { count: message.vectors.length, tokens: message.tokens, ms: message.ms });
      pending.resolve({ vectors: message.vectors.map((buffer) => new Float32Array(buffer)), tokens: message.tokens, ms: message.ms } as never);
    } else if (message.threadStart && pending.message.type === 'load' && pending.message.threads !== 1) {
      this.retryWithOneThread(pending, message.message);
      return;
    } else {
      pending.reject(new EmbeddingFailed(message.message, message.name));
    }
    this.pump();
  }

  /**
   * A load with several threads failed: ONNX Runtime allows no second initialization in the same
   * worker, so the worker ends and a fresh one gets the same load with one thread. One retry only;
   * a failure of the retry fails the request (embedding-threads D4). The load's pending state
   * (`loading`) stays: the retry settles the same promise.
   */
  private retryWithOneThread(pending: Pending, firstError: string): void {
    const original = pending.message;
    if (original.type !== 'load') return;
    this.options.log.warn('Embedding threads fell back to one thread', { reason: 'runtime-fallback', error: firstError });
    const worker = this.worker;
    this.worker = null;
    try {
      worker?.terminate();
    } catch {
      // already gone
    }
    this.options.log.info('Embedding worker stopped', { reason: 'thread-start-failed' });
    this.queue.unshift({ ...pending, message: { ...original, threads: 1 }, timer: undefined });
    this.pump();
  }

  private onTimeout(pending: Pending): void {
    if (this.inFlight !== pending) return;
    this.options.log.warn('Embedding request timed out', { kind: pending.kind, limitMs: pending.limitMs });
    this.stopWorker();
    this.options.log.info('Embedding worker stopped', { reason: 'timeout' });
    const seconds = Math.round(pending.limitMs / 1000);
    this.failAll(() => new EmbeddingTimeout(`the embedding ${pending.kind === 'load' ? 'model load' : 'batch'} did not finish within ${seconds} s; the worker was stopped`));
  }

  private crash(reason: string): void {
    this.options.log.error('Embedding worker stopped unexpectedly', { reason });
    this.stopWorker();
    this.failAll(() => new EmbeddingWorkerStopped(`the embedding worker stopped: ${reason}`));
  }

  /** Terminates the worker; the next request starts a new one, so nothing is loaded in it. */
  private stopWorker(): void {
    const worker = this.worker;
    this.worker = null;
    this.loaded = null;
    this.loading = null;
    if (worker) {
      try {
        worker.terminate();
      } catch {
        // already gone
      }
    }
  }

  private failAll(makeError: () => Error): void {
    const all = [...(this.inFlight ? [this.inFlight] : []), ...this.queue.splice(0)];
    this.inFlight = null;
    for (const pending of all) {
      this.options.timers.clearTimeout(pending.timer);
      pending.reject(makeError());
    }
  }
}
