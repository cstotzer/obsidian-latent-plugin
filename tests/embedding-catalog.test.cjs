// The pinned catalog (embedding-model "Model files are pinned"): sizes and checksums of design.md's
// accepted picks (A6) and Evidence, the runtime .wasm equal to the installed onnxruntime-web's, and
// the shape every download relies on.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { loadSource } = require('./helpers/load-source.cjs');

const { DEFAULT_MODEL, RUNTIME_WASM, RUNTIME_VERSION, CHUNK_SIZE, allFiles } = loadSource('core/embedding/catalog.ts');
const WASM = path.join(__dirname, '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm');
const byId = (id) => DEFAULT_MODEL.files.find((file) => file.id === id);

test('the model and the tokenizer have the sizes and checksums of design.md (A6, Evidence)', () => {
  assert.equal(byId('model').size, 97858099);
  assert.equal(byId('model').sha256, '704c1ebca5fbb7cd83ced41827658ac4c9990c64f7f2874d22b78044e5022e22');
  assert.equal(byId('tokenizer').size, 25301671);
  assert.equal(byId('tokenizer').sha256, '51947676cae1f991fa51c6b9a24e14ee5460e5f0b9f692f13bb3159829d1592a');
});

test('the model entry: 384 dimensions, 512 tokens, CLS pooling, normalized, no prefixes', () => {
  assert.equal(DEFAULT_MODEL.dimensions, 384);
  assert.equal(DEFAULT_MODEL.maxTokens, 512);
  assert.equal(DEFAULT_MODEL.pooling, 'cls');
  assert.equal(DEFAULT_MODEL.normalize, true);
  assert.equal(DEFAULT_MODEL.queryPrefix, '');
  assert.equal(DEFAULT_MODEL.passagePrefix, '');
  assert.deepEqual(DEFAULT_MODEL.files.map((f) => f.path).sort(), ['config.json', 'onnx/model_quantized.onnx', 'tokenizer.json', 'tokenizer_config.json']);
});

test("RUNTIME_WASM's size and SHA-256 equal those of the installed onnxruntime-web's .wasm", () => {
  const bytes = fs.readFileSync(WASM);
  assert.equal(RUNTIME_WASM.size, bytes.length);
  assert.equal(RUNTIME_WASM.sha256, crypto.createHash('sha256').update(bytes).digest('hex'));
});

test("RUNTIME_WASM's jsDelivr URL names the installed onnxruntime-web version", () => {
  const installed = JSON.parse(fs.readFileSync(path.join(__dirname, '../node_modules/onnxruntime-web/package.json'), 'utf8')).version;
  assert.equal(RUNTIME_VERSION, installed);
  assert.deepEqual(RUNTIME_WASM.urls, [`https://cdn.jsdelivr.net/npm/onnxruntime-web@${installed}/dist/ort-wasm-simd-threaded.wasm`]);
});

test('every URL is https, and every file has at least one address and a well-formed checksum', () => {
  for (const file of allFiles(DEFAULT_MODEL)) {
    assert.ok(file.urls.length >= 1, `${file.id} has an address`);
    for (const url of file.urls) assert.equal(new URL(url).protocol, 'https:', url);
    assert.match(file.sha256, /^[0-9a-f]{64}$/, file.id);
    assert.ok(Number.isInteger(file.size) && file.size > 0, file.id);
  }
});

test('model addresses are Hugging Face at the pinned commit, with no query string', () => {
  for (const file of DEFAULT_MODEL.files) {
    const [url] = file.urls;
    assert.equal(url, `https://huggingface.co/onnx-community/granite-embedding-97m-multilingual-r2-ONNX/resolve/536a9f241cb3f02a9c5995a1e708c784bd274859/${file.path}`);
  }
});

test('file ids are unique and the chunk size is 8 MiB', () => {
  const ids = allFiles(DEFAULT_MODEL).map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(CHUNK_SIZE, 8 * 1024 * 1024);
});

test('the revision is the commit in every model address, and the dtype is q8 (index-store D1)', () => {
  assert.match(DEFAULT_MODEL.revision, /^[0-9a-f]{40}$/);
  for (const file of DEFAULT_MODEL.files) {
    for (const url of file.urls) assert.ok(url.includes(`/resolve/${DEFAULT_MODEL.revision}/`), url);
  }
  assert.equal(DEFAULT_MODEL.dtype, 'q8');
});

// --- relevance thresholds (search-cutoff, ADR 0013) -------------------------------------------------

/** Throws unless the entry has all four thresholds, each in (0, 1), the band and drops below the floor. */
function assertRelevance(entry) {
  assert.ok(entry.relevance, `${entry.id} has relevance thresholds`);
  const { floor, weakBand, drop, relatedDrop } = entry.relevance;
  for (const [name, value] of Object.entries({ floor, weakBand, drop, relatedDrop })) {
    assert.ok(typeof value === 'number' && value > 0 && value < 1, `${entry.id}: ${name} is in (0, 1)`);
  }
  for (const value of [weakBand, drop, relatedDrop]) assert.ok(value < floor, `${entry.id}: the band and drops are below the floor`);
}

test('every model entry carries its four relevance thresholds', () => {
  assertRelevance(DEFAULT_MODEL);
});

test('an entry without relevance thresholds fails the check', () => {
  const { relevance, ...without } = DEFAULT_MODEL;
  assert.ok(relevance);
  assert.throws(() => assertRelevance(without), /has relevance thresholds/);
});
