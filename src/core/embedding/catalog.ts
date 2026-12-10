// The pinned files of the embedding runtime (embedding-model, ADR 0003, design D1 and D5): every
// file the default model and its runtime need, by exact size, SHA-256 and the ordered list of
// addresses it may be fetched from. Latent hosts no copy of its own; each address is the file's
// upstream source at an exact revision. The checksums and sizes were computed from the real files.
//
// To update the model: add a new entry pinned to a new commit. To update transformers.js or ONNX
// Runtime: update RUNTIME_WASM (URL, size, checksum); tests/embedding-catalog.test.cjs fails until
// it equals the .wasm of the installed onnxruntime-web.

/** One downloadable file. */
export interface ModelFile {
  /** Short name used in logs and notices. */
  readonly id: string;
  /** The path inside the upstream repository (model files) or package (the runtime). */
  readonly path: string;
  /** Exact size in bytes. */
  readonly size: number;
  /** SHA-256, lowercase hex. */
  readonly sha256: string;
  /** Addresses in the order they are tried; one per file in L2. */
  readonly urls: readonly string[];
}

/**
 * What "close enough" means for one model (retrieval, ADR 0013): cosine similarities that decide
 * which hits the relevance cutoff keeps. Only this catalog writes these numbers.
 */
export interface RelevancePreset {
  /** The least similarity of a section to a query. */
  readonly floor: number;
  /** The width of the band below `floor` that a keyword match confirms. */
  readonly weakBand: number;
  /** How far below the best hit of a query a hit may lie. */
  readonly drop: number;
  /** How far below the best neighbour of a note or section a neighbour may lie. */
  readonly relatedDrop: number;
}

export interface ModelEntry {
  readonly id: string;
  /** The model's name as transformers.js knows it (also the cache path prefix). */
  readonly label: string;
  /** The upstream commit the model files are pinned to. */
  readonly revision: string;
  /** The quantization the worker loads; with `revision` part of the saved index's model fingerprint. */
  readonly dtype: 'q8';
  readonly dimensions: number;
  readonly maxTokens: number;
  readonly pooling: 'cls';
  readonly normalize: boolean;
  readonly queryPrefix: string;
  readonly passagePrefix: string;
  /** The model, tokenizer and configuration files the pipeline reads. */
  readonly files: readonly ModelFile[];
  /** Measured on this model with `npm run measure:relevance`; a new model brings its own. */
  readonly relevance: RelevancePreset;
}

/** Parts of this size are requested with a `Range` header (8 MiB). */
export const CHUNK_SIZE = 8 * 1024 * 1024;

const MODEL_ID = 'onnx-community/granite-embedding-97m-multilingual-r2-ONNX';
const MODEL_COMMIT = '536a9f241cb3f02a9c5995a1e708c784bd274859';

function modelFile(id: string, filePath: string, size: number, sha256: string): ModelFile {
  return {
    id,
    path: filePath,
    size,
    sha256,
    urls: [`https://huggingface.co/${MODEL_ID}/resolve/${MODEL_COMMIT}/${filePath}`],
  };
}

export const DEFAULT_MODEL: ModelEntry = {
  id: MODEL_ID,
  label: 'granite-embedding-97m-multilingual-r2 (int8)',
  revision: MODEL_COMMIT,
  dtype: 'q8',
  dimensions: 384,
  maxTokens: 512,
  pooling: 'cls',
  normalize: true,
  queryPrefix: '',
  passagePrefix: '',
  // From `npm run measure:relevance`; they change with the model (ADR 0013).
  relevance: { floor: 0.8, weakBand: 0.02, drop: 0.07, relatedDrop: 0.05 },
  files: [
    modelFile('model', 'onnx/model_quantized.onnx', 97858099, '704c1ebca5fbb7cd83ced41827658ac4c9990c64f7f2874d22b78044e5022e22'),
    modelFile('tokenizer', 'tokenizer.json', 25301671, '51947676cae1f991fa51c6b9a24e14ee5460e5f0b9f692f13bb3159829d1592a'),
    modelFile('tokenizer-config', 'tokenizer_config.json', 12860, '6ed69389e30a8ecabfce2f9ebcdf0c908b34056f24d994340f2f216521c057d5'),
    modelFile('config', 'config.json', 1215, 'ae74d55a56f779774cb9a8e63d3c2da9ae1af83c00229ffdff43d0b38407a0ee'),
  ],
};

/** The ONNX Runtime version transformers.js 4.3.2 pins (exact). */
export const RUNTIME_VERSION = '1.31.0-dev.20260914-8d85527a0';

/** ONNX Runtime's WebAssembly binary of RUNTIME_VERSION (the build its glue code expects). */
export const RUNTIME_WASM: ModelFile = {
  id: 'runtime',
  path: 'dist/ort-wasm-simd-threaded.wasm',
  size: 14264838,
  sha256: '06ba057753da3847e4c24f02d91ab133455b0817c69a44993a9a53a2146df9e3',
  urls: [`https://cdn.jsdelivr.net/npm/onnxruntime-web@${RUNTIME_VERSION}/dist/ort-wasm-simd-threaded.wasm`],
};

/** Every file the default model needs, runtime included. */
export function allFiles(entry: ModelEntry): readonly ModelFile[] {
  return [...entry.files, RUNTIME_WASM];
}
