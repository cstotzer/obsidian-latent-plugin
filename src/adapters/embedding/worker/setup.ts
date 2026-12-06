// The worker's setup, as functions over an injected `env`, store and `post`, so it is tested in Node
// with a plain object (embedding-model, design D2). It imports no runtime library: the worker entry
// (index.ts) passes transformers.js's real `env`. After `configureRuntime` the runtime can read only
// what the host stored: model files come from the IndexedDB cache, the `.wasm` is passed in as bytes,
// and every other fetch is refused and logged (ADR 0003).

import type { ModelEntry, ModelFile } from '../../../core/embedding/catalog';
import { chooseThreads, type ThreadChoice, type ThreadFacts, type ThreadInfo } from '../../../core/embedding/threads';
import type { LogLevelName, WorkerMessage } from '../protocol';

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
export const GLUE_FETCH_MESSAGE = 'Embedding thread glue read through fetch';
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

/** The text of a fetch input: a string, a URL or a Request. */
function inputText(input: unknown): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.href : typeof (input as { url?: unknown } | null)?.url === 'string' ? (input as { url: string }).url : '';
}

/** What the log says about a refused address: the host of an http(s) address, the scheme of any other absolute one, nothing for a relative cache key. */
function blockedDetails(input: unknown): Record<string, unknown> | null {
  try {
    const url = new URL(inputText(input));
    return url.protocol === 'http:' || url.protocol === 'https:' ? { host: url.hostname } : { scheme: url.protocol.slice(0, -1) };
  } catch {
    return null;
  }
}

/** The address the worker's global `fetch` lets through (embedding-threads D6): the Blob URL of the worker's own thread glue. */
export interface GlueGate {
  allowGlue(url: string): void;
}

/**
 * A function that refuses, for `env.fetch` and `globalThis.fetch`. The global one lets through exactly
 * the glue's own Blob URL (compared as a string), to the original `fetch`, and logs that at debug.
 */
function refusingFetch(post: Post, mode: 'not-found' | 'reject', glue?: { url: string | null; original: unknown }): (input: unknown) => Promise<Response> {
  return (input) => {
    if (glue?.url != null && inputText(input) === glue.url && typeof glue.original === 'function') {
      post({ type: 'log', level: 'debug', message: GLUE_FETCH_MESSAGE });
      return (glue.original as (input: unknown) => Promise<Response>)(input);
    }
    const details = blockedDetails(input);
    if (details !== null) post({ type: 'log', level: 'warn', message: BLOCKED_MESSAGE, details });
    if (mode === 'reject') {
      const host = details?.host;
      return Promise.reject(new Error(typeof host === 'string' ? `blocked network call to ${host}` : 'blocked network call'));
    }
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

/**
 * The minimal WebAssembly module that uses an atomic instruction, copied from wasm-feature-detect
 * 1.10.1 (`threads()`), the same bytes ONNX Runtime's own probe validates.
 */
const THREADS_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 5, 4, 1, 3, 1, 1, 10, 11, 1, 9, 0, 65, 0, 254, 16, 2, 0, 26, 11]);

/** The parts of the worker's global scope the thread probe and the facts read. */
export interface ThreadScope {
  SharedArrayBuffer?: unknown;
  MessageChannel?: new () => { port1: { postMessage(message: unknown): void } };
  navigator?: { hardwareConcurrency?: number };
  crossOriginIsolated?: boolean;
}

/**
 * True when a shared buffer can be created and posted and WebAssembly validates a module with an
 * atomic instruction (wasm-feature-detect 1.10.1's `threads()`, as ONNX Runtime probes it).
 */
export function probeThreads(scope: ThreadScope, validate: (bytes: Uint8Array<ArrayBuffer>) => boolean): boolean {
  try {
    const Shared = scope.SharedArrayBuffer;
    if (typeof Shared !== 'function') return false;
    if (typeof scope.MessageChannel === 'function') new scope.MessageChannel().port1.postMessage(new (Shared as new (length: number) => object)(1));
    return validate(THREADS_PROBE);
  } catch {
    return false;
  }
}

/** What `chooseThreads` needs, gathered from the worker's scope. */
export function threadFacts(scope: ThreadScope, validate: (bytes: Uint8Array<ArrayBuffer>) => boolean): ThreadFacts {
  const sharedArrayBuffer = typeof scope.SharedArrayBuffer === 'function';
  return {
    hardwareConcurrency: scope.navigator?.hardwareConcurrency,
    sharedArrayBuffer,
    threadsProbe: sharedArrayBuffer && probeThreads(scope, validate),
    crossOriginIsolated: scope.crossOriginIsolated,
  };
}

/** The choice and the facts it rests on. With `forceOne` (the host's retry) nothing is probed or chosen: one thread, `runtime-fallback`. */
export function decideThreads(scope: ThreadScope, validate: (bytes: Uint8Array<ArrayBuffer>) => boolean, forceOne: boolean): { choice: ThreadChoice; info: ThreadInfo } {
  const facts = forceOne
    ? { hardwareConcurrency: scope.navigator?.hardwareConcurrency, sharedArrayBuffer: typeof scope.SharedArrayBuffer === 'function', threadsProbe: false, crossOriginIsolated: scope.crossOriginIsolated }
    : threadFacts(scope, validate);
  const choice: ThreadChoice = forceOne ? { threads: 1, reason: 'runtime-fallback' } : chooseThreads(facts);
  return {
    choice,
    info: { count: choice.threads, reason: choice.reason, hardwareConcurrency: facts.hardwareConcurrency, sharedArrayBuffer: facts.sharedArrayBuffer, crossOriginIsolated: facts.crossOriginIsolated },
  };
}

export const THREAD_FALLBACK_MESSAGE = 'Embedding threads fell back to one thread';

/** An error that names the thread start: the host retries a load that fails with it (design D4). */
export class ThreadStartError extends Error {
  constructor(cause: unknown) {
    super(`the embedding threads could not start: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'ThreadStartFailed';
  }
}

/**
 * Runs the model load (`run`) and reads `numThreads` back: when Latent asked for several threads and
 * ONNX Runtime fell back to one, the reason becomes `runtime-fallback` and a warn is posted. A failed
 * load with several threads fails with a `ThreadStartError`.
 */
export async function loadWithThreads(env: RuntimeEnv, choice: ThreadChoice, post: Post, run: () => Promise<void>): Promise<ThreadChoice> {
  try {
    await run();
  } catch (error) {
    throw choice.threads > 1 ? new ThreadStartError(error) : error;
  }
  if (choice.threads > 1 && (env.backends.onnx.wasm?.numThreads ?? 1) <= 1) {
    post({ type: 'log', level: 'warn', message: THREAD_FALLBACK_MESSAGE, details: { reason: 'runtime-fallback' } });
    return { threads: 1, reason: 'runtime-fallback' };
  }
  return choice;
}

/** The `failed` answer for an error; a thread start failure carries the flag the host retries on. */
export function failureMessage(id: number, error: unknown): Extract<WorkerMessage, { type: 'failed' }> {
  const failure = error instanceof Error ? error : new Error(String(error));
  const base = { type: 'failed' as const, id, name: failure.name, message: failure.message };
  return failure instanceof ThreadStartError ? { ...base, threadStart: true } : base;
}

/** A function that makes the worker's one glue Blob URL (once), allows it through `fetch` and returns it. */
export function glueUrlMaker(gate: GlueGate, createUrl: () => string): () => string {
  let url: string | null = null;
  return () => {
    if (url === null) {
      url = createUrl();
      gate.allowGlue(url);
    }
    return url;
  };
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
export function configureRuntime({ env, model, source, post, scope }: ConfigureOptions): GlueGate {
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
  const glue = { url: null as string | null, original: scope.fetch };
  scope.fetch = refusingFetch(post, 'reject', glue);
  return {
    allowGlue(url) {
      glue.url = url;
    },
  };
}

const ONE_THREAD: ThreadChoice = { threads: 1, reason: 'one-core' };

/**
 * Hands ONNX Runtime its `.wasm` as bytes with nothing to fetch. One thread: `wasmPaths` stays
 * undefined and the glue embedded in the bundle runs, exactly as before threads. Several threads:
 * `wasmPaths` is exactly `{ mjs: <the worker's own Blob URL of the patched glue> }`, never
 * transformers.js's jsDelivr default (embedding-threads D2, D6).
 */
export async function provideWasm(env: RuntimeEnv, wasm: ModelFile, source: BlobSource, decision: ThreadChoice = ONE_THREAD, makeGlueUrl?: () => string): Promise<void> {
  const blob = await source.read(wasm.sha256);
  if (!blob) throw new Error(`the runtime file (${wasm.id}) is not in the cache`);
  const flags = (env.backends.onnx.wasm ??= {});
  flags.wasmBinary = new Uint8Array(await blob.arrayBuffer());
  flags.proxy = false;
  if (decision.threads > 1 && makeGlueUrl) {
    flags.numThreads = decision.threads;
    flags.wasmPaths = { mjs: makeGlueUrl() };
  } else {
    flags.numThreads = 1;
    flags.wasmPaths = undefined;
  }
}

/** The console of a worker scope: only the two methods the runtime's problems arrive through. */
export interface ForwardableConsole {
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
}

const FORWARDED_LIMIT = 500;

function argumentText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value !== null && typeof value === 'object') {
    const message = (value as { message?: unknown }).message;
    return typeof message === 'string' ? message : '[object]';
  }
  return String(value);
}

/**
 * Replaces `warn` and `error` of the worker's console with functions that post a log message
 * (embedding-threads D7): ONNX Runtime reports its thread fallback there. The text is the first line
 * of the arguments joined, cut at 500 characters; objects and errors contribute their `message`
 * only. `log`, `info` and `debug` stay untouched.
 */
export function forwardConsole(scopeConsole: ForwardableConsole, post: Post): void {
  const forward = (level: 'warn' | 'error') => (...args: unknown[]): void => {
    const line = (args.map(argumentText).join(' ').split(/\r?\n/)[0] ?? '').slice(0, FORWARDED_LIMIT);
    post({ type: 'log', level, message: `ONNX Runtime: ${line}`, details: { source: 'onnxruntime' } });
  };
  scopeConsole.warn = forward('warn');
  scopeConsole.error = forward('error');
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
