// The opt-in real-model test (embedding-runtime design D11, `npm run test:model`, not in CI): runs
// transformers.js's Node build (onnxruntime-node) on the pinned model files and checks the things
// the unit tests cannot: 384 dimensions, unit length, CLS pooling, the 512-token cut, and the
// smoke-test ranking with the real model. It validates the fixture and the pooling before anything
// runs on a phone. It does not test the WebAssembly path or the worker; the self-test in Obsidian does.
//
// The four model files come from Hugging Face at the pinned commit, through the catalog's own
// addresses (Node, dev only), into `.models/` (git-ignored); each is checked against its pinned size
// and SHA-256 before use, or reused when present. The test is skipped with a message when the files
// are missing and cannot be downloaded (offline).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadSource } = require('../tests/helpers/load-source.cjs');

const { DEFAULT_MODEL } = loadSource('core/embedding/catalog.ts');
const fixture = loadSource('core/embedding/self-test-fixture.ts');
const smoke = loadSource('core/embedding/smoke-test.ts');
// The worker's own cap function, so the test proves the one the worker uses.
const { setTokenCap, countTokens } = loadSource('adapters/embedding/worker/setup.ts');

const MODELS = path.join(__dirname, '..', '.models');
const fileOnDisk = (file) => path.join(MODELS, DEFAULT_MODEL.id, file.path);

const hashOf = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** True when the file on disk has the pinned size and SHA-256. */
function verified(file) {
  const target = fileOnDisk(file);
  if (!fs.existsSync(target) || fs.statSync(target).size !== file.size) return false;
  return hashOf(fs.readFileSync(target)) === file.sha256;
}

/** Downloads a missing or wrong file through the catalog's address; returns an error text or null. */
async function ensureFile(file) {
  if (verified(file)) return null;
  const [url] = file.urls;
  try {
    const response = await fetch(url);
    if (!response.ok) return `${new URL(url).hostname}: HTTP ${response.status}`;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length !== file.size || hashOf(bytes) !== file.sha256) {
      return `${new URL(url).hostname}: the download does not match the pinned size and checksum`;
    }
    fs.mkdirSync(path.dirname(fileOnDisk(file)), { recursive: true });
    fs.writeFileSync(fileOnDisk(file), bytes);
    return null;
  } catch (error) {
    return `${new URL(url).hostname}: ${error.message}`;
  }
}

const state = { extractor: null, skip: null, tokenizer: null };

test.before(async () => {
  for (const file of DEFAULT_MODEL.files) {
    const problem = await ensureFile(file);
    if (problem) {
      state.skip = `the model files are not in .models/ and could not be downloaded (${problem}); skipped`;
      return;
    }
  }
  const { env, pipeline } = await import(pathToFileURL(require.resolve('@huggingface/transformers')).href);
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = `${MODELS}${path.sep}`;
  env.useFSCache = false;
  state.extractor = await pipeline('feature-extraction', DEFAULT_MODEL.id, { dtype: 'q8' });
  state.tokenizer = state.extractor.tokenizer;
});

const setCap = (tokens) => setTokenCap(state.tokenizer, tokens);
const embed = async (texts, options = { pooling: 'cls', normalize: true }) => state.extractor(texts, options);
const rows = (tensor) => {
  const [count, size] = tensor.dims;
  return Array.from({ length: count }, (_, row) => tensor.data.slice(row * size, (row + 1) * size));
};
const tokenCount = (text, cap) => {
  setCap(cap);
  return state.tokenizer(text, { truncation: true }).input_ids.dims.at(-1);
};

function guard(t) {
  if (state.skip) {
    t.skip(state.skip);
    return false;
  }
  return true;
}

test('the pinned files are on disk with their pinned sizes and checksums', (t) => {
  if (!guard(t)) return;
  for (const file of DEFAULT_MODEL.files) assert.equal(verified(file), true, file.path);
});

test('vectors have 384 dimensions and unit length', async (t) => {
  if (!guard(t)) return;
  setCap(512);
  const vectors = rows(await embed(['Hello world', 'Wie verteile ich eine große Tabelle auf mehrere Server?']));
  assert.equal(vectors.length, 2);
  for (const vector of vectors) {
    assert.equal(vector.length, DEFAULT_MODEL.dimensions);
    assert.ok(Math.abs(Math.hypot(...vector) - 1) < 1e-3, `length ${Math.hypot(...vector)}`);
  }
});

test('pooling is CLS: the vector equals the normalized first token of the raw output', async (t) => {
  if (!guard(t)) return;
  setCap(512);
  const text = 'Change data capture reads the transaction log of a database.';
  const [pooled] = rows(await embed([text]));
  const raw = await embed([text], { pooling: 'none', normalize: false });
  const [, , size] = raw.dims;
  const first = raw.data.slice(0, size);
  const length = Math.hypot(...first);
  for (let i = 0; i < size; i++) assert.ok(Math.abs(pooled[i] - first[i] / length) < 1e-4, `component ${i}`);
});

test('a text of more than 512 tokens is cut to its first 512 tokens', async (t) => {
  if (!guard(t)) return;
  const long = fixture.FIXTURE_SECTIONS.map((section) => section.text).join(' ');
  assert.ok(tokenCount(long, 100_000) > 1000, 'the long text is over 512 tokens by far');
  assert.equal(tokenCount(long, 512), 512);
  setCap(512);
  const [cut] = rows(await embed([long]));
  // Anything after the 512th token changes nothing; the uncut text does differ.
  const [longer] = rows(await embed([`${long} ${long} Totally different ending about zebras.`]));
  assert.ok(Math.max(...cut.map((v, i) => Math.abs(v - longer[i]))) < 1e-5, 'the vector depends on the first 512 tokens only');
  setCap(100_000);
  const [uncut] = rows(await embed([long]));
  assert.ok(Math.max(...cut.map((v, i) => Math.abs(v - uncut[i]))) > 1e-3, 'the uncut text gives another vector');
  setCap(512);
});

test("the worker's token counts: texts are cut to the requested cap and counted", async (t) => {
  if (!guard(t)) return;
  const texts = fixture.benchmarkTexts(8);
  setCap(256);
  assert.deepEqual(countTokens(state.tokenizer, texts), Array(8).fill(256), 'the benchmark texts reach the 256-token cut');
  setCap(512);
  const counts = countTokens(state.tokenizer, ['Hello world', texts[0]]);
  assert.ok(counts[0] < 10 && counts[1] > 256 && counts[1] <= 512, `short text and a longer one under the cap: ${counts}`);
});

test('the smoke-test ranking with the real model', async (t) => {
  if (!guard(t)) return;
  setCap(512);
  const batches = async (texts) => {
    const out = [];
    for (let at = 0; at < texts.length; at += 8) out.push(...rows(await embed(texts.slice(at, at + 8))));
    return out;
  };
  const sectionVectors = await batches(fixture.FIXTURE_SECTIONS.map((s) => DEFAULT_MODEL.passagePrefix + s.text));
  const queryVectors = await batches(fixture.FIXTURE_QUERIES.map((q) => DEFAULT_MODEL.queryPrefix + q.query));
  const result = smoke.scoreSmokeTest(fixture.FIXTURE_QUERIES, queryVectors, fixture.FIXTURE_SECTIONS.map((s) => s.id), sectionVectors);
  // Printed so the hits and each query's rank can be recorded in tasks.md.
  process.stdout.write(`smoke test: ${result.hits} of ${result.total} in the top ${smoke.TOP_N}; ranks ${result.ranks.map((r) => `${r.id}=${r.rank}`).join(' ')}; max norm deviation ${result.maxNormDeviation.toExponential(2)}\n`);
  assert.ok(result.maxNormDeviation < 1e-3, 'vectors are unit length');
  assert.ok(result.hits >= smoke.MIN_HITS, `${result.hits} of ${result.total} queries have their section in the top ${smoke.TOP_N}`);
});
