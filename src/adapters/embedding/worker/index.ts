// The embedding worker (embedding-model, design D2, D8): the second esbuild entry, bundled with
// transformers.js and ONNX Runtime's WebAssembly build and shipped inside main.js as a string. It
// answers the host's requests one at a time, reads every file from IndexedDB and never touches the
// network (ADR 0003). This is the only file that imports the runtime libraries.

import { env, pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';
import { IdbModelStore } from '../idb-model-store';
import type { HostMessage, WorkerMessage } from '../protocol';
import {
  assertSimd,
  configureRuntime,
  countTokens,
  decideThreads,
  failureMessage,
  forwardConsole,
  glueUrlMaker,
  loadWithThreads,
  provideWasm,
  setTokenCap,
  type RuntimeEnv,
} from './setup';

/**
 * ONNX Runtime's standalone WebAssembly glue with its Node check patched out (embedding-threads D2),
 * defined by `build.js` (`workerBuildOptions`). Declared here: a `*.d.ts` file is gitignored.
 */
declare const __LATENT_ORT_THREAD_GLUE__: string;

interface WorkerScope {
  postMessage(message: WorkerMessage, transfer?: Transferable[]): void;
  onmessage: ((event: { data: HostMessage }) => void) | null;
  fetch?: unknown;
}

const scope = self as unknown as WorkerScope;
// ONNX Runtime reports its thread fallback with console.warn: send it to the host's log (design D7).
forwardConsole(console, (message) => post(message));
const source = new IdbModelStore();

let extractor: FeatureExtractionPipeline | null = null;

function post(message: WorkerMessage, transfer: Transferable[] = []): void {
  scope.postMessage(message, transfer);
}

async function load(message: Extract<HostMessage, { type: 'load' }>): Promise<void> {
  const started = performance.now();
  assertSimd((bytes) => WebAssembly.validate(bytes));
  const gate = configureRuntime({ env: env as unknown as RuntimeEnv, model: message.model, source, post, scope });
  const { choice, info } = decideThreads(self, (bytes) => WebAssembly.validate(bytes), message.threads === 1);
  // The glue's Blob URL is made only for several threads; one thread runs the glue inside the bundle.
  const makeGlueUrl = glueUrlMaker(gate, () => URL.createObjectURL(new Blob([__LATENT_ORT_THREAD_GLUE__], { type: 'text/javascript' })));
  await provideWasm(env as unknown as RuntimeEnv, message.wasm, source, choice, makeGlueUrl);
  let dimensions = 0;
  const finalChoice = await loadWithThreads(env as unknown as RuntimeEnv, choice, post, async () => {
    extractor = await pipeline('feature-extraction', message.model.id, { dtype: message.model.dtype, device: 'wasm' });
    // The first run compiles the model: part of the load, and it proves the vector size.
    const probe = await extractor('a', { pooling: message.model.pooling, normalize: message.model.normalize });
    dimensions = probe.dims[probe.dims.length - 1] ?? 0;
  });
  if (dimensions !== message.model.dimensions) {
    throw new Error(`the model produced ${dimensions} dimensions, expected ${message.model.dimensions}`);
  }
  post({
    type: 'loaded',
    id: message.id,
    ms: Math.round(performance.now() - started),
    dimensions,
    threads: { ...info, count: finalChoice.threads, reason: finalChoice.reason },
  });
}

async function embed(message: Extract<HostMessage, { type: 'embed' }>): Promise<void> {
  if (!extractor) throw new Error('the model is not loaded');
  const started = performance.now();
  // The tokenizer file says 32768; the model's cap (or the benchmark's) applies to every call.
  setTokenCap(extractor.tokenizer, message.maxTokens);
  const tokens = countTokens(extractor.tokenizer, message.text);
  const output = await extractor(message.text, { pooling: 'cls', normalize: true });
  const [count = 0, size = 0] = output.dims;
  const data = output.data as Float32Array;
  const vectors: ArrayBuffer[] = [];
  for (let row = 0; row < count; row++) vectors.push(data.slice(row * size, (row + 1) * size).buffer);
  post({ type: 'embedded', id: message.id, vectors, tokens, ms: Math.round(performance.now() - started) }, vectors);
}

scope.onmessage = (event) => {
  const message = event.data;
  const run = async (): Promise<void> => {
    if (message.type === 'load') await load(message);
    else if (message.type === 'embed') await embed(message);
    else {
      const current = extractor;
      extractor = null;
      await current?.dispose();
    }
  };
  run().catch((error: unknown) => {
    post(failureMessage(message.id, error));
  });
};
