// Embedder port (embedding-model, design D1, D8): turns texts into vectors on the device, in a
// background worker. The adapter is src/adapters/embedding/worker-host.ts.

import type { ModelEntry } from '../embedding/catalog';
import type { ThreadInfo } from '../embedding/threads';

export interface LoadInfo {
  /** Time to load the model in the worker, in milliseconds. */
  readonly ms: number;
  readonly dimensions: number;
  /** How many WebAssembly threads the worker runs, and why (embedding-threads D3). */
  readonly threads: ThreadInfo;
  /** True when the model was already loaded and this call returned the first load's numbers (`ms` is the first load's). */
  readonly alreadyLoaded?: boolean;
}

export interface EmbedOptions {
  /** Texts are cut to this many tokens; the model's cap when absent. */
  readonly maxTokens?: number;
}

export interface EmbedResult {
  /** One unit-length vector per text, in the order of the texts. */
  readonly vectors: Float32Array[];
  /** The token count of each text after the cut. */
  readonly tokens: number[];
  /** Time to embed the batch in the worker, in milliseconds. */
  readonly ms: number;
}

export interface Embedder {
  /** Starts the worker if needed and loads the model from the cache. */
  load(entry: ModelEntry): Promise<LoadInfo>;
  embed(texts: string[], options?: EmbedOptions): Promise<EmbedResult>;
  /** Stops the worker; pending requests fail. */
  dispose(): void;
}
