// ModelDownloads (model-download design D2): the state sequence, joining, cancel, failure, a lock
// held elsewhere, remove, dispose. Fakes for the ports, manual timers, the recording log.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { fakeRangeFetcher, serve, status } = require('./helpers/fake-range-fetcher.cjs');
const { memoryModelStore } = require('./helpers/memory-model-store.cjs');

const { CHUNK_SIZE, DEFAULT_MODEL, RUNTIME_WASM } = loadSource('core/embedding/catalog.ts');
const { ModelDownloads } = loadSource('core/embedding/downloads.ts');
const { lockName } = loadSource('core/embedding/model-files.ts');

const sha256 = {
  create() {
    const hash = crypto.createHash('sha256');
    return { update: (b) => hash.update(b), hex: () => hash.digest('hex') };
  },
};
const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };

const A = 'https://one.example/model.bin?sig=SECRET';
const bytes = crypto.randomBytes(CHUNK_SIZE * 2 + 500);
const model = { id: 'model', path: 'model.bin', size: bytes.length, sha256: digest(bytes), urls: [A] };
const entry = { ...DEFAULT_MODEL, files: [model] };
const TOTAL = bytes.length + RUNTIME_WASM.size;

function setup({ handler, runtimeComplete = true, lock } = {}) {
  const store = memoryModelStore();
  if (runtimeComplete) store.markComplete(RUNTIME_WASM);
  const timers = fakeTimers();
  const fetcher = fakeRangeFetcher(handler ?? serve(bytes));
  const { log, entries } = recordingLog();
  let t = 0;
  const ports = { fetcher, store, sha256, timers, now: () => (t += 10), random: () => 0.5, ...(lock ? { lock } : {}) };
  const downloads = new ModelDownloads({ entry, ports, log });
  const states = [];
  downloads.subscribe((state) => states.push(state));
  return { downloads, store, timers, fetcher, entries, states };
}

/** Lets timers (retry pauses) run while `promise` is pending. */
async function finish(t, promise) {
  let done = false;
  void promise.then(() => { done = true; }, () => { done = true; });
  for (let i = 0; i < 300 && !done; i++) {
    await settle();
    t.timers.advance(5000);
  }
  return promise;
}

test('nothing is read and nothing is requested until the first ask; the state starts as "checking"', () => {
  const t = setup();
  assert.deepEqual(t.downloads.state(), { kind: 'checking' });
  assert.equal(t.fetcher.calls.length, 0);
  assert.deepEqual(t.store.events, []);
});

test('refresh: missing with nothing stored, partly downloaded with parts stored, ready when complete', async () => {
  const t = setup();
  await t.downloads.refresh();
  assert.deepEqual(t.downloads.state(), { kind: 'missing', storedBytes: RUNTIME_WASM.size, totalBytes: TOTAL });
  t.store.seedPartial(model, [bytes.subarray(0, CHUNK_SIZE)]);
  await t.downloads.refresh();
  assert.deepEqual(t.downloads.state(), { kind: 'missing', storedBytes: RUNTIME_WASM.size + CHUNK_SIZE, totalBytes: TOTAL });
  t.store.markComplete(model);
  await t.downloads.refresh();
  assert.deepEqual(t.downloads.state(), { kind: 'ready', storedBytes: TOTAL });
  assert.equal(t.fetcher.calls.length, 0, 'refresh never requests a file');
});

test('the state sequence of a fresh download: checking, missing, downloading for each part, ready', async () => {
  const t = setup();
  await t.downloads.refresh();
  const result = await t.downloads.download();
  assert.equal(result.outcome, 'ready');
  assert.deepEqual(result.downloaded.map((f) => f.id), ['model']);
  const base = RUNTIME_WASM.size;
  assert.deepEqual(t.states.map((s) => [s.kind, s.receivedBytes ?? s.storedBytes]), [
    ['missing', base],
    ['downloading', base],
    ['downloading', base + CHUNK_SIZE],
    ['downloading', base + CHUNK_SIZE * 2],
    ['downloading', TOTAL],
    ['ready', TOTAL],
  ]);
  assert.ok(t.states.filter((s) => s.kind === 'downloading').every((s) => s.totalBytes === TOTAL && s.file === 'model'));
  assert.deepEqual(t.downloads.state(), { kind: 'ready', storedBytes: TOTAL });
  assert.ok(t.store.files.get(model.sha256).equals(bytes));
});

test('two download calls join one download: one request sequence, one result', async () => {
  const t = setup();
  const first = t.downloads.download();
  const second = t.downloads.download();
  assert.equal(first, second, 'the same running download');
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a, b);
  assert.deepEqual(t.fetcher.calls.map((c) => c.range.start), [0, CHUNK_SIZE, CHUNK_SIZE * 2]);
  assert.equal(t.downloads.isDownloading, false);
  const third = await t.downloads.download();
  assert.deepEqual(third, { outcome: 'ready', downloaded: [], ms: 0 }, 'a complete model: nothing to do');
  assert.equal(t.fetcher.calls.length, 3);
});

test('cancel: the part in flight is stored, the state is missing with the stored bytes, the outcome cancelled', async () => {
  let downloads;
  const full = serve(bytes);
  const t = setup({ handler: (url, range, call) => { if (call === 1) downloads.cancel(); return full(url, range); } });
  downloads = t.downloads;
  const result = await t.downloads.download();
  assert.deepEqual(result, { outcome: 'cancelled' });
  assert.deepEqual(t.downloads.state(), { kind: 'missing', storedBytes: RUNTIME_WASM.size + CHUNK_SIZE, totalBytes: TOTAL });
  assert.equal(t.fetcher.calls.length, 1);
  assert.equal(t.downloads.isDownloading, false);
  // A later download continues after the stored part.
  const again = await t.downloads.download();
  assert.equal(again.outcome, 'ready');
  assert.equal(t.fetcher.calls[1].range.start, CHUNK_SIZE);
});

test('cancel without a download does nothing', () => {
  const t = setup();
  t.downloads.cancel();
  assert.deepEqual(t.downloads.state(), { kind: 'checking' });
});

test('a failed download: the state holds the summary, the message with the hint and the stored bytes', async () => {
  const t = setup({ handler: status(404) });
  const result = await finish(t, t.downloads.download());
  assert.equal(result.outcome, 'failed');
  assert.equal(result.failure.file, 'model');
  assert.equal(result.failure.kind, 'other');
  assert.match(result.message, /^Could not download model: one\.example: HTTP 404\. Check the network connection/);
  const state = t.downloads.state();
  assert.equal(state.kind, 'failed');
  assert.deepEqual([state.message, state.failure, state.storedBytes, state.totalBytes], [result.message, result.failure, RUNTIME_WASM.size, TOTAL]);
  assert.equal(t.downloads.isDownloading, false, 'a new download can start');
});

test('a failure that is not a download failure (the cache cannot be read) is reported as a failed state', async () => {
  const t = setup();
  t.store.isComplete = async () => { throw new Error('IndexedDB is not available'); };
  const result = await t.downloads.download();
  assert.equal(result.outcome, 'failed');
  assert.match(result.message, /Could not download the embedding model: IndexedDB is not available\. Check the network connection/);
  assert.equal(t.downloads.state().kind, 'failed');
});

test('a file held by another window: the outcome and the state say elsewhere', async () => {
  const lock = { tryAcquire: async (name) => (name === lockName(model) ? null : () => undefined) };
  const t = setup({ lock });
  const result = await t.downloads.download();
  assert.deepEqual(result, { outcome: 'elsewhere' });
  assert.deepEqual(t.downloads.state(), { kind: 'elsewhere', file: 'model', storedBytes: RUNTIME_WASM.size });
  assert.equal(t.fetcher.calls.length, 0);
  assert.ok(t.entries.some((e) => e.message === 'Model download in another window'));
});

test('remove: every file and partial goes, the state is missing with 0 bytes, the log line names the files and bytes', async () => {
  const t = setup();
  t.store.seedPartial(model, [bytes.subarray(0, CHUNK_SIZE)]);
  assert.equal(await t.downloads.remove(), true);
  assert.equal(t.store.files.size, 0);
  assert.equal(t.store.staged.size, 0);
  assert.deepEqual(t.downloads.state(), { kind: 'missing', storedBytes: 0, totalBytes: TOTAL });
  const line = t.entries.find((e) => e.message === 'Model files removed');
  assert.deepEqual([line.level, line.details[0]], ['info', { files: ['model', 'runtime'], bytes: RUNTIME_WASM.size + CHUNK_SIZE }]);
});

test('remove during a download is refused: nothing is deleted', async () => {
  let downloads;
  let removed;
  const full = serve(bytes);
  const t = setup({ handler: async (url, range, call) => { if (call === 1) removed = await downloads.remove(); return full(url, range); } });
  downloads = t.downloads;
  await t.downloads.download();
  assert.equal(removed, false);
  assert.ok(t.store.files.has(model.sha256));
  assert.ok(t.entries.some((e) => e.level === 'debug' && e.message === 'Remove ignored: a download is running'));
});

test('dispose mid-part: the late part is not written, the listeners hear nothing more, later calls do nothing', async () => {
  let downloads;
  const full = serve(bytes);
  const t = setup({ handler: (url, range, call) => { if (call === 1) downloads.dispose(); return full(url, range); } });
  downloads = t.downloads;
  const result = await t.downloads.download();
  assert.equal(result.outcome, 'cancelled');
  assert.equal(t.store.events.filter((e) => e[0] === 'append').length, 0);
  const heard = t.states.length;
  await t.downloads.refresh();
  assert.deepEqual(await t.downloads.download(), { outcome: 'cancelled' });
  assert.equal(await t.downloads.remove(), false);
  assert.equal(t.states.length, heard, 'no event after the dispose');
  assert.equal(t.fetcher.calls.length, 1);
});

test('a listener that throws does not stop the download; unsubscribe stops the events', async () => {
  const t = setup();
  t.downloads.subscribe(() => { throw new Error('listener'); });
  const off = t.downloads.subscribe(() => { throw new Error('not heard'); });
  off();
  const result = await t.downloads.download();
  assert.equal(result.outcome, 'ready');
  assert.ok(t.entries.some((e) => e.level === 'error' && e.message === 'A download listener failed'));
});
