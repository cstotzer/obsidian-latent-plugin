// The worker's setup, as functions over an injected `env`, store and `post`, so it is tested in Node
// with a plain object (embedding-model, design D2). It imports no runtime library: the worker entry
// (index.ts) passes transformers.js's real `env`. After `configureRuntime` the runtime can read only
// what the host stored: model files come from the IndexedDB cache, the `.wasm` is passed in as bytes,
// and every other fetch is refused and logged (ADR 0003).

import type { ModelEntry, ModelFile } from '../../../core/embedding/catalog';
import type { LogLevelName } from '../protocol';

/** Where the worker reads complete files: the IndexedDB read side. */
export interface BlobSource {
  read(sha256: string): Promise<Blob | undefined>;
}

/** The ONNX Runtime WebAssembly flags the worker sets. */
export interface WasmFlags {
  wasmPaths?: unknown;
  wasmBinary?: ArrayBuffer | Uint8Array;
  numThreads?: number;
  proxy?: boolean;
}

/** The fields of transformers.js's `env` the worker sets. */
export interface RuntimeEnv {
  allowRemoteModels: boolean;
  allowLocalModels: boolean;
  localModelPath: string;
  useBrowserCache: boolean;
  useFSCache: boolean;
  useCustomCache: boolean;
  customCache: unknown;
  useWasmCache: boolean;
  fetch: unknown;
  backends: { onnx: { wasm?: WasmFlags } };
}

export type Post = (message: { type: 'log'; level: LogLevelName; message: string; details?: Record<string, unknown> }) => void;

/** The prefix of every model file's cache key; not a URL, so nothing can mistake it for one. */
export const LOCAL_MODEL_PATH = 'latent-cache/';
export const BLOCKED_MESSAGE = 'Blocked a network call from the embedding runtime';
export const NO_SIMD_MESSAGE = "this device's WebAssembly has no SIMD support";

/** The key transformers.js asks the cache for a file of the model. */
export function cacheKey(model: ModelEntry, file: ModelFile): string {
  return `${LOCAL_MODEL_PATH}${model.id}/${file.path}`;
}

/** The cache transformers.js reads (`match`) and writes (`put`): a view of the host's stored files. */
export function createModelCache(model: ModelEntry, source: BlobSource): { match(key: string): Promise<Response | undefined>; put(): Promise<void> } {
  const byKey = new Map(model.files.map((file) => [cacheKey(model, file), file]));
  return {
    async match(key) {
      const file = byKey.get(key);
      if (!file) return undefined;
      const blob = await source.read(file.sha256);
      return blob ? new Response(blob) : undefined;
    },
    // The host already wrote the verified file; the runtime writes nothing.
    put: () => Promise.resolve(),
  };
}

/** The host name of an http(s) address, or null for anything else (a relative cache key, say). */
export function networkHost(input: unknown): string | null {
  const text = typeof input === 'string' ? input : input instanceof URL ? input.href : typeof (input as { url?: unknown } | null)?.url === 'string' ? (input as { url: string }).url : '';
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.hostname : null;
  } catch {
    return null;
  }
}

/** A function that refuses, for `env.fetch` and `globalThis.fetch`. */
function refusingFetch(post: Post, mode: 'not-found' | 'reject'): (input: unknown) => Promise<Response> {
  return (input) => {
    const host = networkHost(input);
    if (host !== null) post({ type: 'log', level: 'warn', message: BLOCKED_MESSAGE, details: { host } });
    if (mode === 'reject') return Promise.reject(new Error(host === null ? 'blocked network call' : `blocked network call to ${host}`));
    // transformers.js asks `env.fetch` for a local path when the cache has no answer: "not found".
    return Promise.resolve(new Response(null, { status: 404 }));
  };
}

/** The minimal WebAssembly module that uses SIMD (as in wasm-feature-detect). */
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

/** Throws when the device's WebAssembly cannot run ONNX Runtime's SIMD build. */
export function assertSimd(validate: (bytes: Uint8Array<ArrayBuffer>) => boolean): void {
  if (!validate(SIMD_PROBE)) throw new Error(NO_SIMD_MESSAGE);
}

export interface ConfigureOptions {
  env: RuntimeEnv;
  model: ModelEntry;
  source: BlobSource;
  post: Post;
  /** The worker's global scope: its `fetch` is replaced too. */
  scope: { fetch?: unknown };
}

/** Closes every way the runtime could download: only the host's stored files remain. */
export function configureRuntime({ env, model, source, post, scope }: ConfigureOptions): void {
  env.allowRemoteModels = false;
  // Local models stay on, with a non-URL prefix: transformers.js throws when both are off.
  env.allowLocalModels = true;
  env.localModelPath = LOCAL_MODEL_PATH;
  env.useBrowserCache = false;
  env.useFSCache = false;
  env.useCustomCache = true;
  env.customCache = createModelCache(model, source);
  env.useWasmCache = false;
  env.fetch = refusingFetch(post, 'not-found');
  scope.fetch = refusingFetch(post, 'reject');
}

/** Hands ONNX Runtime its `.wasm` as bytes, single-threaded, with nothing to fetch. */
export async function provideWasm(env: RuntimeEnv, wasm: ModelFile, source: BlobSource): Promise<void> {
  const blob = await source.read(wasm.sha256);
  if (!blob) throw new Error(`the runtime file (${wasm.id}) is not in the cache`);
  const flags = (env.backends.onnx.wasm ??= {});
  flags.wasmBinary = new Uint8Array(await blob.arrayBuffer());
  flags.wasmPaths = undefined;
  flags.numThreads = 1;
  flags.proxy = false;
}

/** The part of a transformers.js tokenizer that holds its length cap. */
export interface CappableTokenizer {
  /** Private in transformers.js 4.3.2: `model_max_length` is a getter over this object. */
  _tokenizerConfig?: { model_max_length?: number };
}

/**
 * Sets the number of tokens a text is cut to. The tokenizer file says 32768 and the feature
 * extraction pipeline passes no `max_length`, so it cuts at `model_max_length`, a read-only getter
 * over `_tokenizerConfig` in transformers.js 4.3.2: the setter does not exist, so the config is set.
 * The opt-in real-model test (tests-model/real-model.test.cjs) proves the cut; re-check it after a
 * transformers.js update.
 */
export function setTokenCap(tokenizer: CappableTokenizer, tokens: number): void {
  const config = tokenizer._tokenizerConfig;
  if (!config) throw new Error('the tokenizer has no configuration to set the token cap on');
  config.model_max_length = tokens;
}

/** The part of a transformers.js tokenizer that `countTokens` calls. */
export type CountingTokenizer = (
  texts: string[],
  options: { padding: boolean; truncation: boolean },
) => { attention_mask: { dims: number[]; data: ArrayLike<number | bigint> } };

/** The number of tokens of each text after the cut, counted from the attention mask. */
export function countTokens(tokenizer: CountingTokenizer, texts: string[]): number[] {
  const { attention_mask: mask } = tokenizer(texts, { padding: true, truncation: true });
  const [rows = 0, width = 0] = mask.dims;
  const counts: number[] = [];
  for (let row = 0; row < rows; row++) {
    let count = 0;
    for (let column = 0; column < width; column++) {
      if (Number(mask.data[row * width + column]) !== 0) count++;
    }
    counts.push(count);
  }
  return counts;
}
