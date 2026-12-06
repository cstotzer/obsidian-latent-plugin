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

const NO_ENDPOINTS = { huggingFaceEndpoint: '', runtimeEndpoint: '' };

function setup({ handler, runtimeComplete = true, lock, endpoints = { ...NO_ENDPOINTS }, entry: entryOverride } = {}) {
  const store = memoryModelStore();
  if (runtimeComplete) store.markComplete(RUNTIME_WASM);
  const timers = fakeTimers();
  const fetcher = fakeRangeFetcher(handler ?? serve(bytes));
  const { log, entries } = recordingLog();
  let t = 0;
  const ports = { fetcher, store, sha256, timers, now: () => (t += 10), random: () => 0.5, ...(lock ? { lock } : {}) };
  const downloads = new ModelDownloads({ entry: entryOverride ?? entry, ports, log, endpoints: () => endpoints });
  const states = [];
  downloads.subscribe((state) => states.push(state));
  return { downloads, store, timers, fetcher, entries, states, endpoints };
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

// --- model-sources: mirror endpoints (design D1, D2, D9) --------------------------------------------

const HF_URL = 'https://huggingface.co/org/model/resolve/abc123/model.bin';
const hfModel = { ...model, urls: [HF_URL] };
const hfEntry = { ...DEFAULT_MODEL, files: [hfModel] };
const MIRROR = 'https://mirror.example.com/artifactory/api/huggingfaceml/hf-remote';
const MIRROR_URL = `${MIRROR}/org/model/resolve/abc123/model.bin`;

/** Routes by address: `routes` maps an address to a handler. */
function routed(routes) {
  const full = serve(bytes);
  return (url, range, call) => {
    const route = routes[url];
    if (!route) throw new Error(`no route for ${url}`);
    return route === 'serve' ? full(url, range) : route(url, range, call);
  };
}

test('with an endpoint the first request goes to the endpoint address; the file is complete and no upstream request is made', async () => {
  const t = setup({ entry: hfEntry, endpoints: { ...NO_ENDPOINTS, huggingFaceEndpoint: `${MIRROR}/` }, handler: routed({ [MIRROR_URL]: 'serve' }) });
  const result = await t.downloads.download();
  assert.equal(result.outcome, 'ready');
  assert.ok(t.fetcher.calls.every((call) => call.url === MIRROR_URL));
  assert.equal(t.fetcher.calls.length, 3);
  const line = t.entries.find((e) => e.message === 'Model file addresses include an endpoint');
  assert.deepEqual([line.level, line.details[0]], ['info', { file: 'model', host: 'mirror.example.com' }]);
});

test('the endpoint answers 404: the upstream continues the file after the parts stored', async () => {
  const full = serve(bytes);
  const t = setup({
    entry: hfEntry,
    endpoints: { ...NO_ENDPOINTS, huggingFaceEndpoint: MIRROR },
    handler: routed({
      [MIRROR_URL]: (url, range, call) => (call === 1 ? full(url, range) : status(404)(url)),
      [HF_URL]: 'serve',
    }),
  });
  const result = await finish(t, t.downloads.download());
  assert.equal(result.outcome, 'ready');
  const upstream = t.fetcher.calls.filter((call) => call.url === HF_URL);
  assert.equal(upstream[0].range.start, CHUNK_SIZE, 'the upstream continues after the stored part');
  assert.ok(t.store.files.get(hfModel.sha256).equals(bytes));
  const failed = t.entries.find((e) => e.message === 'Model file download failed on a host');
  assert.equal(failed.details[0].host, 'mirror.example.com');
});

test('the endpoint is unreachable: its tries are used up, then the upstream delivers', async () => {
  const t = setup({
    entry: hfEntry,
    endpoints: { ...NO_ENDPOINTS, huggingFaceEndpoint: MIRROR },
    handler: routed({ [MIRROR_URL]: () => { throw new Error('net::ERR_NAME_NOT_RESOLVED'); }, [HF_URL]: 'serve' }),
  });
  const result = await finish(t, t.downloads.download());
  assert.equal(result.outcome, 'ready');
  assert.equal(t.fetcher.calls.filter((call) => call.url === MIRROR_URL).length, 3, 'three tries on the endpoint');
  assert.equal(t.fetcher.calls.filter((call) => call.url === HF_URL).length, 3);
});

test('a stored endpoint with credentials: upstream only, one warning without the value, "u" or "p"', async () => {
  const endpoints = { ...NO_ENDPOINTS, huggingFaceEndpoint: 'https://uu:pp-secret@mirror.example.com/hf' };
  const t = setup({ entry: hfEntry, endpoints, handler: routed({ [HF_URL]: 'serve' }) });
  const result = await t.downloads.download();
  assert.equal(result.outcome, 'ready');
  assert.ok(t.fetcher.calls.every((call) => call.url === HF_URL));
  const warnings = t.entries.filter((e) => e.message === 'Endpoint not used');
  assert.equal(warnings.length, 1);
  assert.deepEqual([warnings[0].level, warnings[0].details], ['warn', [{ setting: 'huggingFaceEndpoint', reason: 'credentials' }]]);
  const logged = JSON.stringify(t.entries);
  for (const secret of ['uu:', 'pp-secret', 'mirror.example.com/hf']) assert.ok(!logged.includes(secret), secret);
  assert.ok(!t.entries.some((e) => e.message === 'Model file addresses include an endpoint'));
});

test('an empty endpoint is silent; each refusal warns once per download', async () => {
  const quiet = setup({ entry: hfEntry, handler: routed({ [HF_URL]: 'serve' }) });
  await quiet.downloads.download();
  assert.ok(!quiet.entries.some((e) => e.message.startsWith('Endpoint') || e.message === 'Model file addresses include an endpoint'));
  const endpoints = { huggingFaceEndpoint: 'http://a.example', runtimeEndpoint: 'x y' };
  const t = setup({ entry: hfEntry, endpoints, handler: routed({ [HF_URL]: 'serve' }) });
  await t.downloads.download();
  assert.deepEqual(t.entries.filter((e) => e.message === 'Endpoint not used').map((e) => e.details[0]), [
    { setting: 'huggingFaceEndpoint', reason: 'not-https' },
    { setting: 'runtimeEndpoint', reason: 'not-an-address' },
  ]);
});

test('endpoints changed between two downloads apply to the second only, and the stored parts are kept', async () => {
  let downloads;
  const full = serve(bytes);
  const t = setup({
    entry: hfEntry,
    handler: routed({
      [HF_URL]: (url, range, call) => { if (call === 1) downloads.cancel(); return full(url, range); },
      [MIRROR_URL]: 'serve',
    }),
  });
  downloads = t.downloads;
  assert.deepEqual(await t.downloads.download(), { outcome: 'cancelled' });
  assert.deepEqual(t.fetcher.calls.map((call) => call.url), [HF_URL]);
  t.endpoints.huggingFaceEndpoint = MIRROR; // applies from the next download
  const second = await t.downloads.download();
  assert.equal(second.outcome, 'ready');
  const mirror = t.fetcher.calls.filter((call) => call.url === MIRROR_URL);
  assert.equal(mirror[0].range.start, CHUNK_SIZE, 'the stored part is kept; the new first address continues after it');
});

test('no logged host holds a slash or a question mark', async () => {
  const t = setup({
    entry: hfEntry,
    endpoints: { ...NO_ENDPOINTS, huggingFaceEndpoint: MIRROR },
    handler: routed({ [MIRROR_URL]: status(404), [HF_URL]: 'serve' }),
  });
  await finish(t, t.downloads.download());
  const hosts = t.entries.flatMap((e) => e.details.map((d) => d && d.host)).filter((host) => typeof host === 'string');
  assert.ok(hosts.length > 0);
  for (const host of hosts) assert.ok(!/[/?]/.test(host), host);
});

// --- model-sources: the import as a mode of the service (design D4) ---------------------------------

const { fakeImportFile } = require('./helpers/fake-import-file.cjs');

const other = crypto.randomBytes(300);
const otherFile = { id: 'other', path: 'other.bin', size: other.length, sha256: digest(other), urls: ['https://two.example/other.bin'] };
const twoEntry = { ...DEFAULT_MODEL, files: [model, otherFile] };
const TWO_TOTAL = bytes.length + other.length + RUNTIME_WASM.size;

function importSetup(options = {}) {
  const handler = options.handler ?? ((url, range) => (url === otherFile.urls[0] ? serve(other)(url, range) : serve(bytes)(url, range)));
  return setup({ ...options, handler, entry: twoEntry });
}

test('an import: importing states with the whole model as total, the complete files plus the bytes imported so far, then missing (partly) or ready', async () => {
  const t = importSetup();
  const result = await t.downloads.importFiles([fakeImportFile('m.bin', bytes)]);
  assert.equal(result.outcome, 'partial');
  assert.deepEqual(result.missing, ['other']);
  assert.deepEqual(result.imported.map((f) => f.id), ['model']);
  const base = RUNTIME_WASM.size;
  assert.deepEqual(t.states.map((s) => [s.kind, s.receivedBytes ?? s.storedBytes]), [
    ['importing', base],
    ['importing', base],
    ['importing', base + CHUNK_SIZE],
    ['importing', base + CHUNK_SIZE * 2],
    ['importing', base + bytes.length],
    ['missing', base + bytes.length],
  ]);
  assert.ok(t.states.filter((s) => s.kind === 'importing').every((s) => s.totalBytes === TWO_TOTAL));
  assert.equal(t.fetcher.calls.length, 0, 'no request');
  const done = await t.downloads.importFiles([fakeImportFile('o.bin', other)]);
  assert.equal(done.outcome, 'ready');
  assert.deepEqual(t.downloads.state(), { kind: 'ready', storedBytes: TWO_TOTAL });
});

test('a candidate whose checksum does not match takes its bytes back off when it is discarded', async () => {
  const t = importSetup();
  const wrong = Buffer.from(other);
  wrong[3] ^= 1;
  const result = await t.downloads.importFiles([fakeImportFile('bad.bin', wrong)]);
  assert.deepEqual(result.unmatched, [{ name: 'bad.bin', size: other.length }]);
  const received = t.states.filter((s) => s.kind === 'importing').map((s) => s.receivedBytes - RUNTIME_WASM.size);
  assert.deepEqual(received, [0, 0, other.length, 0]);
  assert.deepEqual(t.downloads.state().kind, 'missing');
});

test('an import result is told to the listeners before its final state', async () => {
  const t = importSetup();
  const order = [];
  t.downloads.subscribeImport((result) => order.push(['result', result.outcome]));
  t.downloads.subscribe((state) => { if (state.kind !== 'importing') order.push(['state', state.kind]); });
  await t.downloads.importFiles([fakeImportFile('m.bin', bytes)]);
  assert.deepEqual(order, [['result', 'partial'], ['state', 'missing']]);
});

test('an import is refused while a download runs: nothing is read, the debug line says so', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const full = serve(bytes);
  const t = importSetup({ handler: async (url, range) => { await gate; return full(url, range); } });
  const running = t.downloads.download();
  const copy = fakeImportFile('m.bin', bytes);
  assert.deepEqual(await t.downloads.importFiles([copy]), { outcome: 'refused' });
  assert.equal(copy.reads.length, 0);
  assert.ok(t.entries.some((e) => e.level === 'debug' && e.message === 'Model import refused'));
  release();
  t.fetcher.calls.length = 0;
  await finish(t, running).catch(() => undefined);
});

test('a second import while one runs is refused too; remove and refresh leave a running import alone', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const t = importSetup();
  const slow = fakeImportFile('m.bin', bytes, { onRead: () => gate });
  const first = t.downloads.importFiles([slow]);
  await settle();
  assert.deepEqual(await t.downloads.importFiles([fakeImportFile('x', other)]), { outcome: 'refused' });
  assert.equal(await t.downloads.remove(), false);
  const before = t.states.length;
  await t.downloads.refresh();
  assert.equal(t.states.length, before);
  release();
  assert.equal((await first).outcome, 'partial');
});

test('a download during an import waits for it, then fetches only what is still missing', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const t = importSetup();
  const slow = fakeImportFile('m.bin', bytes, { onRead: (n) => (n === 1 ? gate : undefined) });
  const importing = t.downloads.importFiles([slow]);
  await settle();
  const download = t.downloads.download();
  const joined = t.downloads.download();
  assert.equal(download, joined, 'a second ask joins the waiting download');
  await settle();
  assert.equal(t.fetcher.calls.length, 0, 'nothing is fetched while the import runs');
  release();
  assert.equal((await importing).outcome, 'partial');
  const result = await download;
  assert.equal(result.outcome, 'ready');
  assert.deepEqual(result.downloaded.map((f) => f.id), ['other']);
  assert.deepEqual(t.fetcher.calls.map((c) => c.url), [otherFile.urls[0]], 'only the missing file is requested');
  assert.deepEqual(t.downloads.state(), { kind: 'ready', storedBytes: TWO_TOTAL });
});

test('cancel stops an import after the slice in flight: the file in progress is not stored, the state is missing', async () => {
  let downloads;
  const t = importSetup();
  downloads = t.downloads;
  const copy = fakeImportFile('m.bin', bytes, { onRead: (n) => { if (n === 1) downloads.cancel(); } });
  const result = await t.downloads.importFiles([copy]);
  assert.equal(result.outcome, 'cancelled');
  assert.equal(copy.reads.length, 1);
  assert.ok(!t.store.files.has(model.sha256));
  assert.deepEqual(t.downloads.state(), { kind: 'missing', storedBytes: RUNTIME_WASM.size, totalBytes: TWO_TOTAL });
  assert.equal(t.downloads.isDownloading, false);
});

test('a file held by another window: the state says elsewhere', async () => {
  const lock = { tryAcquire: async (name) => (name === lockName(model) ? null : () => undefined) };
  const t = importSetup({ lock });
  t.store.markComplete(otherFile);
  const result = await t.downloads.importFiles([fakeImportFile('m.bin', bytes)]);
  assert.equal(result.outcome, 'elsewhere');
  assert.deepEqual(t.downloads.state(), { kind: 'elsewhere', file: 'model', storedBytes: RUNTIME_WASM.size + other.length });
});

test('a cache that cannot be written ends the import as a failed state with its own message', async () => {
  const t = importSetup();
  t.store.failAppendAt = 0;
  const result = await t.downloads.importFiles([fakeImportFile('m.bin', bytes)]);
  assert.equal(result.outcome, 'failed');
  assert.match(result.message, /^Could not import the model files: could not write to the cache: QuotaExceededError\./);
  assert.equal(t.downloads.state().kind, 'failed');
});

test('after dispose an import is refused', async () => {
  const t = importSetup();
  t.downloads.dispose();
  assert.deepEqual(await t.downloads.importFiles([fakeImportFile('m.bin', bytes)]), { outcome: 'refused' });
});
