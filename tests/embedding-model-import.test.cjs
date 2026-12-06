// importModelFiles (model-sources design D4, D9; embedding-model "Model files can be imported from
// the device"): matching by size then SHA-256, slices, stored and partial files, cancel, the lock,
// the log points. Memory store, real SHA-256, no fetcher.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { memoryModelStore } = require('./helpers/memory-model-store.cjs');
const { fakeImportFile } = require('./helpers/fake-import-file.cjs');

const { CHUNK_SIZE, DEFAULT_MODEL } = loadSource('core/embedding/catalog.ts');
const { importModelFiles } = loadSource('core/embedding/model-import.ts');
const { lockName } = loadSource('core/embedding/model-files.ts');
const { CancelSignal } = loadSource('core/embedding/retry.ts');

const sha256 = {
  create() {
    const hash = crypto.createHash('sha256');
    return { update: (b) => hash.update(b), hex: () => hash.digest('hex') };
  },
};
const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

// Three small pinned files (the runtime file is always one more: RUNTIME_WASM is made complete).
const big = crypto.randomBytes(CHUNK_SIZE * 2 + 500);
const small = crypto.randomBytes(1000);
const tiny = crypto.randomBytes(77);
const pin = (id, bytes) => ({ id, path: `${id}.bin`, size: bytes.length, sha256: digest(bytes), urls: [`https://example.invalid/${id}`] });
const files = { big: pin('big', big), small: pin('small', small), tiny: pin('tiny', tiny) };
const entry = { ...DEFAULT_MODEL, files: [files.big, files.small, files.tiny] };
// The runtime is pinned by the catalog: give the test its own entry's runtime through a stored copy.
const { RUNTIME_WASM } = loadSource('core/embedding/catalog.ts');

function setup({ lock, runtimeComplete = true } = {}) {
  const store = memoryModelStore();
  if (runtimeComplete) store.markComplete(RUNTIME_WASM);
  const { log, entries } = recordingLog();
  let t = 0;
  const ports = { store, sha256, now: () => (t += 10), ...(lock ? { lock } : {}) };
  return { store, ports, log, entries };
}
const run = (t, picked, options) => importModelFiles(entry, picked, t.ports, t.log, options);

test('all files: each is stored complete, the outcome is ready, nothing else is read', async () => {
  const t = setup();
  const picked = [fakeImportFile('a.onnx', big), fakeImportFile('b.json', small), fakeImportFile('c.json', tiny)];
  const result = await run(t, picked);
  assert.equal(result.outcome, 'ready');
  assert.deepEqual(result.imported.map((f) => f.id), ['big', 'small', 'tiny']);
  assert.deepEqual([result.skipped, result.unmatched], [[], []]);
  assert.ok(t.store.files.get(files.big.sha256).equals(big));
  assert.ok(t.store.files.get(files.small.sha256).equals(small));
});

test('a renamed file is imported as the pinned file: names do not matter', async () => {
  const t = setup();
  const result = await run(t, [fakeImportFile('model_quantized (1).onnx', big)]);
  assert.deepEqual(result.imported.map((f) => f.id), ['big']);
  assert.equal(result.outcome, 'partial');
});

test('a file of an unknown size is listed and ignored; the log warns with the size only', async () => {
  const t = setup();
  const stray = fakeImportFile('notes.zip', crypto.randomBytes(1234));
  const result = await run(t, [stray, fakeImportFile('x', small)]);
  assert.deepEqual(result.unmatched, [{ name: 'notes.zip', size: 1234 }]);
  assert.equal(stray.reads.length, 0, 'never read');
  const warn = t.entries.find((e) => e.message === 'Model import file matches nothing');
  assert.deepEqual([warn.level, warn.details], ['warn', [{ size: 1234 }]]);
});

test('a pinned size with another checksum is discarded and listed; the next candidate of that size is tried', async () => {
  const t = setup();
  const wrong = Buffer.from(small);
  wrong[0] ^= 0xff;
  const bad = fakeImportFile('bad.json', wrong);
  const good = fakeImportFile('good.json', small);
  const result = await run(t, [bad, good]);
  assert.deepEqual(result.imported.map((f) => f.id), ['small']);
  assert.deepEqual(result.unmatched, [{ name: 'bad.json', size: small.length }]);
  assert.ok(t.store.files.get(files.small.sha256).equals(small));
  assert.deepEqual(t.store.events.filter((e) => e[1] === 'small').map((e) => e[0]), ['begin', 'append', 'discard', 'begin', 'append', 'commit']);
  const warn = t.entries.find((e) => e.message === 'Model import file does not match');
  assert.deepEqual([warn.level, warn.details], ['warn', [{ file: 'small', size: small.length }]]);
});

test('some files only: partial, and what is missing stays missing', async () => {
  const t = setup();
  const result = await run(t, [fakeImportFile('s', small)]);
  assert.equal(result.outcome, 'partial');
  assert.ok(t.store.files.has(files.small.sha256));
  assert.ok(!t.store.files.has(files.big.sha256));
});

test('a stored file is skipped without a single read', async () => {
  const t = setup();
  t.store.markComplete(files.small);
  const copy = fakeImportFile('s', small);
  const result = await run(t, [copy]);
  assert.deepEqual(result.skipped.map((f) => f.id), ['small']);
  assert.equal(copy.reads.length, 0);
  assert.deepEqual(result.unmatched, []);
  assert.ok(t.entries.some((e) => e.message === 'Model import skipped a stored file' && e.details[0].file === 'small'));
});

test('a partly downloaded file: its parts are discarded first, then the import is stored', async () => {
  const t = setup();
  t.store.seedPartial(files.big, [big.subarray(0, CHUNK_SIZE)]);
  const result = await run(t, [fakeImportFile('b', big)]);
  assert.deepEqual(result.imported.map((f) => f.id), ['big']);
  const events = t.store.events.filter((e) => e[1] === 'big').map((e) => e[0]);
  assert.deepEqual(events.slice(0, 3), ['begin', 'discard', 'begin']);
  assert.ok(t.store.files.get(files.big.sha256).equals(big));
});

test('cancel mid-file: nothing is committed for it, an earlier file stays, the outcome is cancelled', async () => {
  const t = setup();
  const signal = new CancelSignal();
  const first = fakeImportFile('b', big, { onRead: (n) => { if (n === 2) signal.cancel(); } });
  const result = await run(t, [fakeImportFile('s', small), first], { signal });
  // Catalog order: big first.
  assert.equal(result.outcome, 'cancelled');
  assert.ok(!t.store.files.has(files.big.sha256));
  assert.ok(!t.store.staged.has(files.big.sha256), 'the file in progress is discarded');
  assert.deepEqual(result.imported, []);
  assert.equal(first.reads.length, 2, 'stops before the third slice');
  assert.ok(t.entries.some((e) => e.message === 'Model import cancelled' && e.details[0].file === 'big' && e.details[0].bytesRead === CHUNK_SIZE * 2));
});

test('cancel after a file: that file is kept, the next one is not started', async () => {
  const t = setup();
  const signal = new CancelSignal();
  const first = fakeImportFile('b', big);
  const second = fakeImportFile('s', small);
  const result = await run(t, [first, second], { signal, onProgress: (event) => { if (event.file.id === 'big' && event.importedBytes === big.length) signal.cancel(); } });
  assert.equal(result.outcome, 'cancelled');
  assert.deepEqual(result.imported.map((f) => f.id), ['big']);
  assert.equal(second.reads.length, 0);
  assert.ok(t.store.files.has(files.big.sha256));
});

test('a file held by another window is skipped; the rest is imported; elsewhere when only it is missing', async () => {
  const lock = { tryAcquire: async (name) => (name === lockName(files.big) ? null : () => undefined) };
  const t = setup({ lock });
  const held = fakeImportFile('b', big);
  const result = await run(t, [held, fakeImportFile('s', small)]);
  assert.equal(held.reads.length, 0);
  assert.equal(result.outcome, 'partial', 'tiny is missing too');
  t.store.markComplete(files.tiny);
  const again = await run(t, [fakeImportFile('b', big)]);
  assert.equal(again.outcome, 'elsewhere');
  assert.ok(t.entries.some((e) => e.message === 'Model import in another window' && e.details[0].file === 'big'));
});

test('the lock is released after each file', async () => {
  const held = new Set();
  const lock = { tryAcquire: async (name) => { held.add(name); return () => held.delete(name); } };
  const t = setup({ lock });
  await run(t, [fakeImportFile('s', small), fakeImportFile('b', big)]);
  assert.equal(held.size, 0);
});

test('reads are never longer than one slice, and the progress counts the bytes imported', async () => {
  const t = setup();
  const copy = fakeImportFile('b', big);
  const progress = [];
  await run(t, [copy], { onProgress: (event) => progress.push([event.file.id, event.importedBytes]) });
  assert.ok(copy.reads.every((read) => read.end - read.start <= CHUNK_SIZE));
  assert.deepEqual(copy.reads.map((read) => [read.start, read.end]), [[0, CHUNK_SIZE], [CHUNK_SIZE, CHUNK_SIZE * 2], [CHUNK_SIZE * 2, big.length]]);
  assert.deepEqual(progress.map((p) => p[1]), [0, CHUNK_SIZE, CHUNK_SIZE * 2, big.length]);
});

test('a mismatch takes its bytes back off the progress', async () => {
  const t = setup();
  const wrong = Buffer.from(small);
  wrong[5] ^= 1;
  const progress = [];
  await run(t, [fakeImportFile('bad', wrong)], { onProgress: (event) => progress.push(event.importedBytes) });
  assert.deepEqual(progress, [0, small.length, 0]);
});

test('no fetcher is needed and the store is only written through the writer', async () => {
  const t = setup();
  assert.equal(t.ports.fetcher, undefined);
  await run(t, [fakeImportFile('s', small)]);
  assert.ok(t.store.events.every((e) => ['begin', 'append', 'commit', 'discard', 'persist'].includes(e[0]) || e[0] === 'release'));
});

test('a file that cannot be read is listed as not part of the model and the import goes on', async () => {
  const t = setup();
  const broken = { name: 'gone.json', size: small.length, read: async () => { throw new Error('NotReadableError'); } };
  const result = await run(t, [broken, fakeImportFile('s', small)]);
  assert.deepEqual(result.imported.map((f) => f.id), ['small']);
  assert.deepEqual(result.unmatched, [{ name: 'gone.json', size: small.length }]);
});

test('a cache that cannot be written throws', async () => {
  const t = setup();
  t.store.failAppendAt = 0;
  await assert.rejects(run(t, [fakeImportFile('s', small)]), /could not write to the cache: QuotaExceededError/);
});

test('log points: names at debug only, never a path or a query, one finished line with counts', async () => {
  const t = setup();
  await run(t, [fakeImportFile('Secret Folder notes.zip', crypto.randomBytes(5)), fakeImportFile('model.onnx', small)]);
  for (const entry of t.entries) {
    const text = JSON.stringify([entry.message, entry.details]);
    if (entry.level === 'debug' && entry.message === 'Model import file picked') continue;
    assert.ok(!text.includes('Secret Folder') && !text.includes('model.onnx'), `${entry.level} ${entry.message}`);
  }
  const picked = t.entries.filter((e) => e.message === 'Model import file picked');
  assert.deepEqual(picked.map((e) => [e.level, e.details[0].name]), [['debug', 'Secret Folder notes.zip'], ['debug', 'model.onnx']]);
  const started = t.entries.find((e) => e.message === 'Model import started');
  assert.deepEqual([started.level, started.details[0].picked], ['info', 2]);
  const imported = t.entries.find((e) => e.message === 'Model file imported');
  assert.deepEqual([imported.level, imported.details[0].file, imported.details[0].bytes], ['info', 'small', small.length]);
  const finished = t.entries.find((e) => e.message === 'Model import finished');
  assert.deepEqual([finished.level, finished.details[0].picked, finished.details[0].matched, finished.details[0].unmatched, finished.details[0].outcome], ['info', 2, 1, 1, 'partial']);
});
