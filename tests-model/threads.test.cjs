// The opt-in thread test (embedding-threads design D8, A6; `npm run test:model`, not in CI): the
// same vectors from one thread and from four. ONNX Runtime Web's Node-capable entry (the same
// installed version and `.wasm` as the worker) embeds the self-test's fixture sections and the 32
// benchmark texts on the pinned quantized model, once at `numThreads` 1 and once at 4, each in its
// own process (`numThreads` is read once at start-up); transformers.js's tokenizer cuts at 256
// tokens; CLS pooling and normalization as in the worker. Per text the cosine of the two vectors
// must be at least 0.9999. It proves the numbers; the dev Obsidian proves the worker path (6.1).
//
// Skipped with a message when the model files are missing and cannot be downloaded, or the machine
// has fewer than 4 cores.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { loadSource } = require('../tests/helpers/load-source.cjs');
const { MODELS, ensureModelFiles } = require('./helpers.cjs');

const { DEFAULT_MODEL } = loadSource('core/embedding/catalog.ts');
const fixture = loadSource('core/embedding/self-test-fixture.ts');
const { setTokenCap } = loadSource('adapters/embedding/worker/setup.ts');

const MIN_COSINE = 0.9999;
const BATCH = 8;
const state = { skip: null, texts: [], batchesFile: null, modelFile: null, dir: null };

test.before(async () => {
  if (os.availableParallelism() < 4) {
    state.skip = `this machine has ${os.availableParallelism()} cores, fewer than 4; skipped`;
    return;
  }
  const problem = await ensureModelFiles();
  if (problem) {
    state.skip = `the model files are not in .models/ and could not be downloaded (${problem}); skipped`;
    return;
  }
  const { env, AutoTokenizer } = await import(pathToFileURL(require.resolve('@huggingface/transformers')).href);
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = `${MODELS}${path.sep}`;
  env.useFSCache = false;
  const tokenizer = await AutoTokenizer.from_pretrained(DEFAULT_MODEL.id);
  setTokenCap(tokenizer, 256);
  state.texts = [...fixture.FIXTURE_SECTIONS.map((section) => DEFAULT_MODEL.passagePrefix + section.text), ...fixture.benchmarkTexts(32)];
  // Batches of 8 as the worker sends them, padded to the longest text of the batch.
  const batches = [];
  for (let at = 0; at < state.texts.length; at += BATCH) {
    const encoded = tokenizer(state.texts.slice(at, at + BATCH), { padding: true, truncation: true });
    const [rows, width] = encoded.input_ids.dims;
    const split = (tensor) => Array.from({ length: rows }, (_, row) => Array.from(tensor.data.slice(row * width, (row + 1) * width), Number));
    batches.push({ ids: split(encoded.input_ids), mask: split(encoded.attention_mask) });
  }
  state.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'latent-threads-'));
  state.batchesFile = path.join(state.dir, 'batches.json');
  fs.writeFileSync(state.batchesFile, JSON.stringify(batches));
  state.modelFile = path.join(MODELS, DEFAULT_MODEL.id, DEFAULT_MODEL.files.find((file) => file.id === 'model').path);
});

test.after(() => {
  if (state.dir) fs.rmSync(state.dir, { recursive: true, force: true });
});

function runWith(threads) {
  const out = path.join(state.dir, `vectors-${threads}.json`);
  const child = spawnSync(process.execPath, [path.join(__dirname, 'threads-embed.cjs'), String(threads), state.batchesFile, state.modelFile, out], { encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(fs.readFileSync(out, 'utf8'));
}

const cosine = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);

test('1 thread and 4 threads give the same vectors: cosine at least 0.9999 per text', (t) => {
  if (state.skip) return t.skip(state.skip);
  const one = runWith(1);
  const four = runWith(4);
  assert.equal(one.threads, 1);
  assert.equal(four.threads, 4, 'ONNX Runtime kept the four threads');
  assert.equal(one.vectors.length, state.texts.length);
  assert.equal(four.vectors.length, state.texts.length);
  const cosines = one.vectors.map((vector, i) => cosine(vector, four.vectors[i]));
  const minimum = Math.min(...cosines);
  // Printed so the minimum, the times and the versions can be recorded in tasks.md.
  process.stdout.write(
    `threads: ${state.texts.length} texts, minimum cosine ${minimum.toFixed(8)}, 1 thread ${(one.ms / 1000).toFixed(1)} s, 4 threads ${(four.ms / 1000).toFixed(1)} s, ` +
      `Node ${process.version}, onnxruntime-web ${JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'node_modules', 'onnxruntime-web', 'package.json'), 'utf8')).version}\n`,
  );
  assert.ok(minimum >= MIN_COSINE, `minimum cosine ${minimum} is below ${MIN_COSINE}`);
});
