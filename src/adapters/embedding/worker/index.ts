// The embedding worker (embedding-model, design D2, D8): the second esbuild entry, bundled with
// transformers.js and ONNX Runtime's WebAssembly build and shipped inside main.js as a string. It
// answers the host's requests one at a time, reads every file from IndexedDB and never touches the
// network (ADR 0003). This is the only file that imports the runtime libraries.

import { env, pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';
import { IdbModelStore } from '../idb-model-store';
import type { HostMessage, WorkerMessage } from '../protocol';
import { assertSimd, configureRuntime, provideWasm, type RuntimeEnv } from './setup';

interface WorkerScope {
  postMessage(message: WorkerMessage, transfer?: Transferable[]): void;
  onmessage: ((event: { data: HostMessage }) => void) | null;
  fetch?: unknown;
}

const scope = self as unknown as WorkerScope;
const source = new IdbModelStore();

let extractor: FeatureExtractionPipeline | null = null;

function post(message: WorkerMessage, transfer: Transferable[] = []): void {
  scope.postMessage(message, transfer);
}

async function load(message: Extract<HostMessage, { type: 'load' }>): Promise<void> {
  const started = performance.now();
  assertSimd((bytes) => WebAssembly.validate(bytes));
  configureRuntime({ env: env as unknown as RuntimeEnv, model: message.model, source, post, scope });
  await provideWasm(env as unknown as RuntimeEnv, message.wasm, source);
  extractor = await pipeline('feature-extraction', message.model.id, { dtype: 'q8', device: 'wasm' });
  // The first run compiles the model: part of the load, and it proves the vector size.
  const probe = await extractor('a', { pooling: message.model.pooling, normalize: message.model.normalize });
  const dimensions = probe.dims[probe.dims.length - 1] ?? 0;
  if (dimensions !== message.model.dimensions) {
    throw new Error(`the model produced ${dimensions} dimensions, expected ${message.model.dimensions}`);
  }
  post({ type: 'loaded', id: message.id, ms: Math.round(performance.now() - started), dimensions });
}

/** The number of tokens of each text after the cut, from the attention mask. */
function countTokens(model: FeatureExtractionPipeline, texts: string[]): number[] {
  const encoded = model.tokenizer(texts, { padding: true, truncation: true }) as { attention_mask: { dims: number[]; data: ArrayLike<number | bigint> } };
  const [rows = 0, width = 0] = encoded.attention_mask.dims;
  const counts: number[] = [];
  for (let row = 0; row < rows; row++) {
    let count = 0;
    for (let column = 0; column < width; column++) count += Number(encoded.attention_mask.data[row * width + column]) !== 0 ? 1 : 0;
    counts.push(count);
  }
  return counts;
}

async function embed(message: Extract<HostMessage, { type: 'embed' }>): Promise<void> {
  if (!extractor) throw new Error('the model is not loaded');
  const started = performance.now();
  // The tokenizer file says 32768; the model's cap (or the benchmark's) applies to every call.
  (extractor.tokenizer as { model_max_length: number }).model_max_length = message.maxTokens;
  const tokens = countTokens(extractor, message.text);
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
    const failure = error instanceof Error ? error : new Error(String(error));
    post({ type: 'failed', id: message.id, name: failure.name, message: failure.message });
  });
};
