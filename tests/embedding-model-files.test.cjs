// ensureModelFiles (embedding-model: pinned files, ordered addresses, parts, verification, cache;
// model-download: resume, retry, cancel, the lock per file, log points) with fakes for the ports,
// manual timers and the recording log. No network.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { fakeRangeFetcher, serve, serveWhole, status } = require('./helpers/fake-range-fetcher.cjs');
const { memoryModelStore } = require('./helpers/memory-model-store.cjs');

const { CHUNK_SIZE, DEFAULT_MODEL, RUNTIME_WASM } = loadSource('core/embedding/catalog.ts');
const { ensureModelFiles, missingFiles, isModelDownloadFailed, PART_TIMEOUT_MS, lockName } = loadSource('core/embedding/model-files.ts');
const { CancelSignal } = loadSource('core/embedding/retry.ts');

const sha256 = {
  create() {
    const hash = crypto.createHash('sha256');
    return { update: (bytes) => hash.update(bytes), hex: () => hash.digest('hex') };
  },
};
const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };

/**
 * Runs `promise` to its end, advancing the manual timers (retry pauses, the part limit) while it
 * is pending; resolves to { value } or { error } so a rejection is never unhandled.
 */
async function finish(t, promise) {
  let done = false;
  const settled = promise.then((value) => ({ value }), (error) => ({ error }));
  void settled.then(() => { done = true; });
  for (let i = 0; i < 300 && !done; i++) {
    await settle();
    t.timers.advance(5000);
  }
  return settled;
}

/** A catalog file for `bytes` with the given addresses. */
function fileFor(id, bytes, urls) {
  return { id, path: `${id}.bin`, size: bytes.length, sha256: digest(bytes), urls };
}

/** A test entry; the runtime binary is marked complete in `store` so only the entry's files download. */
function setup({ files, handler, persistResult, extraPorts } = {}) {
  const store = memoryModelStore({ persistResult });
  store.markComplete(RUNTIME_WASM);
  const timers = fakeTimers();
  const fetcher = fakeRangeFetcher(handler ?? (() => { throw new Error('unexpected request'); }));
  const { log, entries } = recordingLog();
  let t = 0;
  const ports = { fetcher, store, sha256, timers, now: () => (t += 10), random: () => 0.5, ...extraPorts };
  const entry = { ...DEFAULT_MODEL, files };
  return { store, timers, fetcher, log, entries, ports, entry };
}

const A = 'https://one.example/model.bin?sig=SECRET';
const B = 'https://two.example/model.bin';

test('a complete file is not fetched; the cache hit is logged at debug', async () => {
  const bytes = crypto.randomBytes(1000);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file] });
  t.store.markComplete(file);
  const result = await ensureModelFiles(t.entry, t.ports, t.log);
  assert.deepEqual(t.fetcher.calls, []);
  assert.deepEqual(result.downloaded, []);
  assert.equal(result.ms, 0);
  assert.deepEqual(t.entries, [{ level: 'debug', message: 'Model file cache hit', details: [{ file: 'model' }] }, { level: 'debug', message: 'Model file cache hit', details: [{ file: 'runtime' }] }]);
  assert.deepEqual(t.store.events, []);
});

test('missingFiles lists the incomplete files, the runtime binary included', async () => {
  const file = fileFor('model', crypto.randomBytes(10), [A]);
  const store = memoryModelStore();
  const entry = { ...DEFAULT_MODEL, files: [file] };
  assert.deepEqual((await missingFiles(entry, store)).map((f) => f.id), ['model', 'runtime']);
  store.markComplete(file);
  assert.deepEqual((await missingFiles(entry, store)).map((f) => f.id), ['runtime']);
});

test('a missing file is downloaded, verified and committed; every log point of the download', async () => {
  const bytes = crypto.randomBytes(5000);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file], handler: serve(bytes), persistResult: 'denied' });
  const result = await ensureModelFiles(t.entry, t.ports, t.log);
  assert.deepEqual(result.downloaded.map((f) => f.id), ['model']);
  assert.ok(result.ms > 0);
  assert.deepEqual(t.store.files.get(file.sha256), bytes);
  assert.deepEqual(t.store.events, [['persist', 'denied'], ['begin', 'model'], ['append', 'model', 5000], ['commit', 'model']]);
  assert.deepEqual(t.fetcher.calls, [{ url: A, range: { start: 0, end: 4999 } }]);
  const [miss, started, part, done] = t.entries;
  assert.deepEqual([miss.level, miss.message, miss.details], ['info', 'Model file cache miss', [{ file: 'model' }]]);
  assert.deepEqual([started.level, started.message, started.details], ['info', 'Model file download started', [{ file: 'model', host: 'one.example', size: 5000, resumedFrom: 0 }]]);
  assert.equal(part.level, 'debug');
  assert.equal(part.message, 'Model file part downloaded');
  assert.deepEqual({ ...part.details[0], ms: 0 }, { file: 'model', part: 1, of: 1, ms: 0 });
  assert.equal(done.level, 'info');
  assert.equal(done.message, 'Model file downloaded');
  assert.deepEqual({ ...done.details[0], ms: 0, hashMs: 0 }, { file: 'model', host: 'one.example', bytes: 5000, ms: 0, hashMs: 0, resumedFrom: 0 });
});

test('log lines carry the host only: no path, no query string, no content', async () => {
  const bytes = crypto.randomBytes(300);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file], handler: serve(bytes) });
  await ensureModelFiles(t.entry, t.ports, t.log);
  const text = JSON.stringify(t.entries);
  assert.ok(!text.includes('SECRET'));
  assert.ok(!text.includes('model.bin'));
  assert.ok(text.includes('one.example'));
});

test('range parts are requested and stored in order, and assembled whole', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE * 2 + 100);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file], handler: serve(bytes) });
  await ensureModelFiles(t.entry, t.ports, t.log);
  assert.deepEqual(t.fetcher.calls.map((c) => c.range), [
    { start: 0, end: CHUNK_SIZE - 1 },
    { start: CHUNK_SIZE, end: CHUNK_SIZE * 2 - 1 },
    { start: CHUNK_SIZE * 2, end: CHUNK_SIZE * 2 + 99 },
  ]);
  assert.deepEqual(t.store.events.filter((e) => e[0] === 'append').map((e) => e[2]), [CHUNK_SIZE, CHUNK_SIZE, 100]);
  assert.ok(t.store.files.get(file.sha256).equals(bytes));
  const parts = t.entries.filter((e) => e.message === 'Model file part downloaded').map((e) => [e.details[0].part, e.details[0].of]);
  assert.deepEqual(parts, [[1, 3], [2, 3], [3, 3]]);
});

test('a host that ignores the range and sends the whole file (200) is accepted', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE + 500);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file], handler: serveWhole(bytes) });
  await ensureModelFiles(t.entry, t.ports, t.log);
  assert.equal(t.fetcher.calls.length, 1, 'one request');
  assert.ok(t.store.files.get(file.sha256).equals(bytes));
});

test('a part of the wrong length ends the address at once; the parts stored before it stay', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE + 500);
  const file = fileFor('model', bytes, [A]);
  const full = serve(bytes);
  const t = setup({
    files: [file],
    handler: (url, range, call) => {
      const response = full(url, range);
      return call === 2 ? { ...response, body: response.body.slice(0, 100) } : response;
    },
  });
  const { error } = await finish(t, ensureModelFiles(t.entry, t.ports, t.log));
  assert.ok(isModelDownloadFailed(error));
  assert.match(error.message, /model.*one\.example.*wrong part length/);
  assert.equal(t.fetcher.calls.length, 2, 'a response that does not fit is not asked for again');
  assert.equal(t.store.files.has(file.sha256), false);
  assert.equal(t.store.staged.get(file.sha256).length, 1, 'the checked first part is kept for a later download');
  assert.deepEqual(t.store.events.at(-1), ['release', 'model']);
});

test('a later part answered with 200 and the whole file: the stored parts are discarded and the file is verified as a whole', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE + 500);
  const file = fileFor('model', bytes, [A]);
  const full = serve(bytes);
  const t = setup({
    files: [file],
    handler: (url, range, call) => (call === 2 ? serveWhole(bytes)(url) : full(url, range)),
  });
  const { error } = await finish(t, ensureModelFiles(t.entry, t.ports, t.log));
  assert.equal(error, undefined);
  assert.ok(t.store.files.get(file.sha256).equals(bytes));
  const discarded = t.entries.find((e) => e.message === 'Model file partial discarded');
  assert.deepEqual([discarded.level, discarded.details[0]], ['warn', { file: 'model', reason: 'host sent the whole file' }]);
  assert.equal(t.fetcher.calls.length, 2);
});

test('a later part answered with 200 and another length ends the address; it is not asked again', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE + 500);
  const file = fileFor('model', bytes, [A]);
  const full = serve(bytes);
  const t = setup({
    files: [file],
    handler: (url, range, call) => (call === 2 ? { status: 200, body: bytes.subarray(0, 77).buffer.slice(0, 77), host: 'one.example' } : full(url, range)),
  });
  const { error } = await finish(t, ensureModelFiles(t.entry, t.ports, t.log));
  assert.match(error.message, /one\.example: wrong size: 77 bytes/);
  assert.equal(t.fetcher.calls.length, 2);
  assert.equal(t.store.files.has(file.sha256), false);
});

test('a 206 whose Content-Range does not match the request, or is missing, ends the address', async () => {
  const bytes = crypto.randomBytes(2000);
  const file = fileFor('model', bytes, [A]);
  for (const [name, change] of [
    ['a different total', (r) => ({ ...r, contentRange: { ...r.contentRange, total: 9999 } })],
    ['a different start', (r) => ({ ...r, contentRange: { ...r.contentRange, start: 1 } })],
    ['no header', (r) => ({ status: r.status, body: r.body, host: r.host })],
  ]) {
    const t = setup({ files: [file], handler: (url, range) => change(serve(bytes)(url, range)) });
    const { error } = await finish(t, ensureModelFiles(t.entry, t.ports, t.log));
    assert.match(error.message, /one\.example: (unexpected Content-Range|HTTP 206 without)/, name);
    assert.equal(t.fetcher.calls.length, 1, `${name}: no second try`);
    assert.equal(t.store.staged.size, 0, name);
  }
});

test('with two addresses: a 404 on the first (no second try), then success on the second; the failure is logged', async () => {
  const bytes = crypto.randomBytes(800);
  const file = fileFor('model', bytes, [A, B]);
  const t = setup({ files: [file], handler: { [A]: status(404), [B]: serve(bytes) } });
  const result = await ensureModelFiles(t.entry, t.ports, t.log);
  assert.deepEqual(result.downloaded.map((f) => f.id), ['model']);
  assert.ok(t.store.files.get(file.sha256).equals(bytes));
  assert.deepEqual(t.fetcher.calls.map((c) => new URL(c.url).hostname), ['one.example', 'two.example']);
  const warn = t.entries.find((e) => e.message === 'Model file download failed on a host');
  assert.equal(warn.level, 'warn');
  assert.deepEqual(warn.details[0], { file: 'model', host: 'one.example', status: 404, reason: 'HTTP 404', kind: 'other' });
  assert.ok(t.store.events.some((e) => e[0] === 'release'), 'the failed address was released');
});

test('with two addresses: a checksum mismatch, then success on the second; the mismatch is logged with both digests', async () => {
  const bytes = crypto.randomBytes(800);
  const tampered = Buffer.from(bytes);
  tampered[0] ^= 0xff;
  const file = fileFor('model', bytes, [A, B]);
  const t = setup({ files: [file], handler: { [A]: serve(tampered), [B]: serve(bytes) } });
  await ensureModelFiles(t.entry, t.ports, t.log);
  assert.ok(t.store.files.get(file.sha256).equals(bytes), 'only the verified bytes are stored');
  const mismatch = t.entries.find((e) => e.message === 'Model file checksum mismatch');
  assert.equal(mismatch.level, 'warn');
  assert.deepEqual(mismatch.details[0], { file: 'model', host: 'one.example', expected: file.sha256, actual: digest(tampered) });
  assert.deepEqual(t.fetcher.calls.map((c) => new URL(c.url).hostname), ['one.example', 'two.example']);
});

test('a first address that works means no later address is contacted', async () => {
  const bytes = crypto.randomBytes(100);
  const file = fileFor('model', bytes, [A, B]);
  const t = setup({ files: [file], handler: { [A]: serve(bytes) } });
  await ensureModelFiles(t.entry, t.ports, t.log);
  assert.deepEqual(t.fetcher.calls.map((c) => new URL(c.url).hostname), ['one.example']);
});

test("the default catalog's one address per file: a failure names the file, the host, the reason and the hint", async () => {
  const store = memoryModelStore();
  const timers = fakeTimers();
  const fetcher = fakeRangeFetcher(status(404));
  const { log, entries } = recordingLog();
  let t = 0;
  const { error } = await finish({ timers }, ensureModelFiles(DEFAULT_MODEL, { fetcher, store, sha256, timers, now: () => (t += 1) }, log));
  assert.ok(isModelDownloadFailed(error));
  assert.equal(error.file.id, 'model');
  assert.deepEqual(error.attempts, [{ host: 'huggingface.co', reason: 'HTTP 404', kind: 'other' }]);
  assert.equal(error.message, `Could not download model: huggingface.co: HTTP 404. ${error.summary.hint}`);
  assert.equal(fetcher.calls.length, 1, 'a 404 is not tried again');
  const last = entries.at(-1);
  assert.deepEqual([last.level, last.message], ['error', 'Model file could not be downloaded']);
  assert.deepEqual(last.details[0], { file: 'model', attempts: [{ host: 'huggingface.co', reason: 'HTTP 404', kind: 'other' }], kind: 'other' });
});

test('every address failing: the error lists each host and reason with the hint, and nothing complete stays in the cache', async () => {
  const bytes = crypto.randomBytes(500);
  const file = fileFor('model', bytes, [A, B]);
  const t = setup({
    files: [file],
    handler: { [A]: () => { throw new Error('getaddrinfo ENOTFOUND one.example'); }, [B]: status(503) },
  });
  const { error } = await finish(t, ensureModelFiles(t.entry, t.ports, t.log));
  assert.deepEqual(error.attempts, [
    { host: 'one.example', reason: 'getaddrinfo ENOTFOUND one.example', kind: 'other' },
    { host: 'two.example', reason: 'HTTP 503', kind: 'other' },
  ]);
  assert.match(error.message, /one\.example: getaddrinfo ENOTFOUND one\.example; two\.example: HTTP 503\. Check the network connection/);
  assert.equal(t.fetcher.calls.length, 6, 'three tries on each address');
  assert.equal(t.store.files.has(file.sha256), false);
  assert.equal(t.entries.filter((e) => e.message === 'Model file download failed on a host').length, 2);
});

test('a part over the 60 s limit is tried again; after the pause the second try answers', async () => {
  const bytes = crypto.randomBytes(500);
  const file = fileFor('model', bytes, [A, B]);
  const full = serve(bytes);
  const t = setup({ files: [file], handler: { [A]: (url, range, call) => (call === 1 ? new Promise(() => {}) : full(url, range)), [B]: serve(bytes) } });
  const done = ensureModelFiles(t.entry, t.ports, t.log);
  await settle();
  assert.equal(t.fetcher.calls.length, 1);
  t.timers.advance(PART_TIMEOUT_MS - 1);
  await settle();
  assert.equal(t.fetcher.calls.length, 1, 'not yet');
  t.timers.advance(1);
  await settle();
  assert.equal(t.fetcher.calls.length, 1, 'the pause of 2 s (the dice at 0.5) comes first');
  t.timers.advance(2000);
  await settle();
  const result = await done;
  assert.deepEqual(t.fetcher.calls.map((c) => new URL(c.url).hostname), ['one.example', 'one.example'], 'the same address, no other');
  assert.deepEqual(result.downloaded.map((f) => f.id), ['model']);
  const warns = t.entries.filter((e) => e.level === 'warn');
  assert.equal(warns.length, 1, 'one warning for the failed try');
  assert.deepEqual(warns[0].details[0], { file: 'model', host: 'one.example', part: 1, try: 1, of: 3, reason: 'no answer within 60 s', kind: 'timeout', retry: true });
  const pause = t.entries.find((e) => e.message === 'Model file retry pause');
  assert.deepEqual([pause.level, pause.details[0]], ['debug', { file: 'model', host: 'one.example', ms: 2000 }]);
  assert.equal(t.timers.pendingCount, 0, 'timers are cleared');
});

test('three timeouts abandon the address; the second address continues after the stored parts', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE + 500);
  const file = fileFor('model', bytes, [A, B]);
  const full = serve(bytes);
  const t = setup({
    files: [file],
    handler: { [A]: (url, range, call) => (call === 1 ? full(url, range) : new Promise(() => {})), [B]: serve(bytes) },
  });
  const { error } = await finish(t, ensureModelFiles(t.entry, t.ports, t.log));
  assert.equal(error, undefined);
  assert.deepEqual(t.fetcher.calls.map((c) => [new URL(c.url).hostname, c.range.start]), [
    ['one.example', 0],
    ['one.example', CHUNK_SIZE],
    ['one.example', CHUNK_SIZE],
    ['one.example', CHUNK_SIZE],
    ['two.example', CHUNK_SIZE],
  ]);
  assert.ok(t.store.files.get(file.sha256).equals(bytes), 'the parts of both addresses make the verified file');
  const tries = t.entries.filter((e) => e.message === 'Model file part failed').map((e) => [e.details[0].try, e.details[0].retry]);
  assert.deepEqual(tries, [[1, true], [2, true], [3, false]]);
  assert.equal(t.entries.filter((e) => e.message === 'Model file download failed on a host').length, 1);
  const resumed = t.entries.find((e) => e.message === 'Model file resume checked');
  assert.deepEqual(resumed.details[0].chunks, 1);
});

test('a hanging single address fails the file after three tries and keeps the stored parts', async () => {
  const bytes = crypto.randomBytes(500);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file], handler: () => new Promise(() => {}) });
  const { error } = await finish(t, ensureModelFiles(t.entry, t.ports, t.log));
  assert.match(error.message, /one\.example: no answer within 60 s/);
  assert.equal(error.summary.kind, 'timeout');
  assert.equal(t.fetcher.calls.length, 3);
  assert.equal(t.store.staged.size, 0);
});

test('a cache that was evicted makes the next call download again', async () => {
  const bytes = crypto.randomBytes(700);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file], handler: serve(bytes) });
  await ensureModelFiles(t.entry, t.ports, t.log);
  assert.equal(t.fetcher.calls.length, 1);
  await ensureModelFiles(t.entry, t.ports, t.log);
  assert.equal(t.fetcher.calls.length, 1, 'cached: no request');
  t.store.evict();
  t.store.markComplete(RUNTIME_WASM);
  const again = await ensureModelFiles(t.entry, t.ports, t.log);
  assert.equal(t.fetcher.calls.length, 2, 'evicted: downloaded again');
  assert.deepEqual(again.downloaded.map((f) => f.id), ['model']);
});

test('an interrupted download leaves nothing complete, only the parts stored so far', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE + 10);
  const file = fileFor('model', bytes, [A]);
  const full = serve(bytes);
  const t = setup({ files: [file], handler: (url, range, call) => { if (call >= 2) throw new Error('socket hang up'); return full(url, range); } });
  const { error } = await finish(t, ensureModelFiles(t.entry, t.ports, t.log));
  assert.match(error.message, /socket hang up/);
  assert.equal(await t.store.isComplete(file), false);
  assert.equal(t.store.staged.get(file.sha256).length, 1);
});

test('a cache that cannot take a part ends the download without trying another address', async () => {
  const bytes = crypto.randomBytes(500);
  const file = fileFor('model', bytes, [A, B]);
  const t = setup({ files: [file], handler: { [A]: serve(bytes), [B]: serve(bytes) } });
  t.store.failAppendAt = 0;
  await assert.rejects(ensureModelFiles(t.entry, t.ports, t.log), /could not write to the cache: QuotaExceededError/);
  assert.equal(t.fetcher.calls.length, 1);
  assert.equal(t.store.staged.size, 0);
});

test('the persistence request happens once, before the first download, and not on a cache hit', async () => {
  const one = crypto.randomBytes(100);
  const two = crypto.randomBytes(120);
  const a = fileFor('a', one, ['https://one.example/a']);
  const b = fileFor('b', two, ['https://one.example/b']);
  const t = setup({ files: [a, b], handler: (url, range) => serve(url.endsWith('/a') ? one : two)(url, range) });
  await ensureModelFiles(t.entry, t.ports, t.log);
  assert.equal(t.store.events.filter((e) => e[0] === 'persist').length, 1);
  assert.equal(t.store.events[0][0], 'persist');
  const cached = setup({ files: [a] });
  cached.store.markComplete(a);
  await ensureModelFiles(cached.entry, cached.ports, cached.log);
  assert.deepEqual(cached.store.events, []);
});

test('progress is reported per part with the bytes received so far and the total of the missing files', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE + 100);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file], handler: serve(bytes) });
  const seen = [];
  await ensureModelFiles(t.entry, t.ports, t.log, { onProgress: (event) => seen.push([event.file.id, event.host, event.receivedBytes, event.totalBytes]) });
  assert.deepEqual(seen, [['model', 'one.example', CHUNK_SIZE, bytes.length], ['model', 'one.example', CHUNK_SIZE + 100, bytes.length]]);
});
// --- model-download: resume ---------------------------------------------------------------------

/** The parts of `bytes` as the store keeps them: full parts, then a short last one. */
function partsOf(bytes, count) {
  const parts = [];
  for (let i = 0; i < count; i++) parts.push(bytes.subarray(i * CHUNK_SIZE, Math.min((i + 1) * CHUNK_SIZE, bytes.length)));
  return parts;
}

test('resume after two stored parts: the requests start at the third range, and the resume is logged', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE * 2 + 1000);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file], handler: serve(bytes) });
  t.store.seedPartial(file, partsOf(bytes, 2));
  const seen = [];
  const result = await ensureModelFiles(t.entry, t.ports, t.log, { onProgress: (e) => seen.push(e.receivedBytes) });
  assert.deepEqual(t.fetcher.calls.map((c) => c.range), [{ start: CHUNK_SIZE * 2, end: bytes.length - 1 }]);
  assert.ok(t.store.files.get(file.sha256).equals(bytes), 'the checksum passed over the stored and the new parts');
  assert.deepEqual(result.downloaded.map((f) => f.id), ['model']);
  const checked = t.entries.find((e) => e.message === 'Model file resume checked');
  assert.deepEqual([checked.level, { ...checked.details[0], hashMs: 0 }], ['info', { file: 'model', chunks: 2, bytes: CHUNK_SIZE * 2, hashMs: 0 }]);
  const started = t.entries.find((e) => e.message === 'Model file download started');
  assert.equal(started.details[0].resumedFrom, CHUNK_SIZE * 2);
  assert.equal(t.entries.find((e) => e.message === 'Model file downloaded').details[0].resumedFrom, CHUNK_SIZE * 2);
  assert.deepEqual(seen, [CHUNK_SIZE * 2, bytes.length], 'progress starts at the bytes resumed');
});

test('a partial that holds every part, a short last part included, is committed without a request', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE + 1000);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file] });
  t.store.seedPartial(file, partsOf(bytes, 2));
  const result = await ensureModelFiles(t.entry, t.ports, t.log);
  assert.equal(t.fetcher.calls.length, 0);
  assert.ok(t.store.files.get(file.sha256).equals(bytes));
  assert.deepEqual(result.downloaded.map((f) => f.id), ['model']);
  assert.equal(t.store.staged.size, 0);
});

test('a partial that is one whole-file part is committed without a request', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE + 77);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file] });
  t.store.seedPartial(file, [bytes]);
  await ensureModelFiles(t.entry, t.ports, t.log);
  assert.equal(t.fetcher.calls.length, 0);
  assert.ok(t.store.files.get(file.sha256).equals(bytes));
});

test('a partial with a corrupt part passes the check and fails the final checksum: discarded, the next address starts at 0', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE + 1000);
  const file = fileFor('model', bytes, [A, B]);
  const t = setup({ files: [file], handler: { [A]: (url, range) => serve(bytes)(url, range), [B]: serve(bytes) } });
  const bad = Buffer.from(bytes.subarray(0, CHUNK_SIZE));
  bad[5] ^= 0xff;
  t.store.seedPartial(file, [bad]);
  const { error } = await finish(t, ensureModelFiles(t.entry, t.ports, t.log));
  assert.equal(error, undefined);
  assert.ok(t.store.files.get(file.sha256).equals(bytes));
  assert.deepEqual(t.fetcher.calls.map((c) => [new URL(c.url).hostname, c.range.start]), [['one.example', CHUNK_SIZE], ['two.example', 0], ['two.example', CHUNK_SIZE]]);
  const mismatch = t.entries.find((e) => e.message === 'Model file checksum mismatch');
  assert.equal(mismatch.details[0].expected, file.sha256);
  assert.ok(t.store.events.some((e) => e[0] === 'discard'));
});

test('a partial whose bytes exceed the file is discarded and the file starts at 0', async () => {
  const bytes = crypto.randomBytes(5000);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file], handler: serve(bytes) });
  t.store.seedPartial(file, [crypto.randomBytes(5010)]);
  await ensureModelFiles(t.entry, t.ports, t.log);
  const discarded = t.entries.find((e) => e.message === 'Model file partial discarded');
  assert.deepEqual([discarded.level, discarded.details[0]], ['warn', { file: 'model', reason: 'size mismatch' }]);
  assert.deepEqual(t.fetcher.calls.map((c) => c.range), [{ start: 0, end: 4999 }]);
  assert.ok(t.store.files.get(file.sha256).equals(bytes));
  assert.equal(t.entries.find((e) => e.message === 'Model file download started').details[0].resumedFrom, 0);
});

test('a partial whose parts are not full parts is discarded', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE * 2 + 10);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file], handler: serve(bytes) });
  t.store.seedPartial(file, [bytes.subarray(0, 1000), bytes.subarray(1000, 2000)]);
  await ensureModelFiles(t.entry, t.ports, t.log);
  assert.equal(t.entries.find((e) => e.message === 'Model file partial discarded').details[0].reason, 'size mismatch');
  assert.equal(t.fetcher.calls[0].range.start, 0);
  assert.ok(t.store.files.get(file.sha256).equals(bytes));
});

test('a partial with an unreadable part is discarded and the file starts at 0', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE * 2 + 10);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file], handler: serve(bytes) });
  t.store.seedPartial(file, partsOf(bytes, 2));
  t.store.failReadAt = 1;
  await ensureModelFiles(t.entry, t.ports, t.log);
  assert.equal(t.entries.find((e) => e.message === 'Model file partial discarded').details[0].reason, 'unreadable chunk');
  assert.equal(t.fetcher.calls[0].range.start, 0);
  assert.ok(t.store.files.get(file.sha256).equals(bytes));
});

test('resume after two stored parts against a host that answers 200 with the whole file: discarded, then verified as a whole', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE * 2 + 1000);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file], handler: serveWhole(bytes) });
  t.store.seedPartial(file, partsOf(bytes, 2));
  await ensureModelFiles(t.entry, t.ports, t.log);
  assert.equal(t.fetcher.calls.length, 1);
  const discarded = t.entries.filter((e) => e.message === 'Model file partial discarded');
  assert.deepEqual(discarded.map((e) => e.details[0].reason), ['host sent the whole file']);
  assert.ok(t.store.files.get(file.sha256).equals(bytes));
  assert.equal(t.entries.find((e) => e.message === 'Model file downloaded').details[0].resumedFrom, 0);
});

test('progress over several files: the total is the sum of the missing files, resumed bytes included', async () => {
  const one = crypto.randomBytes(CHUNK_SIZE + 10);
  const two = crypto.randomBytes(300);
  const a = fileFor('a', one, ['https://one.example/a']);
  const b = fileFor('b', two, ['https://one.example/b']);
  const t = setup({ files: [a, b], handler: (url, range) => serve(url.endsWith('/a') ? one : two)(url, range) });
  t.store.seedPartial(a, partsOf(one, 1));
  const seen = [];
  await ensureModelFiles(t.entry, t.ports, t.log, { onProgress: (e) => seen.push([e.file.id, e.receivedBytes, e.totalBytes]) });
  const total = one.length + two.length;
  assert.deepEqual(seen, [['a', CHUNK_SIZE, total], ['a', one.length, total], ['b', one.length + two.length, total]]);
});

// --- model-download: retry, kinds and hints ----------------------------------------------------

test('404 and a certificate error are not tried again; the summary names the kind and the hint', async () => {
  const bytes = crypto.randomBytes(500);
  const file = fileFor('model', bytes, [A, B]);
  const t = setup({
    files: [file],
    handler: { [A]: () => { throw new Error('net::ERR_CERT_AUTHORITY_INVALID'); }, [B]: status(404) },
  });
  const { error } = await finish(t, ensureModelFiles(t.entry, t.ports, t.log));
  assert.equal(t.fetcher.calls.length, 2, 'one try on each address');
  assert.equal(error.summary.file, 'model');
  assert.equal(error.summary.kind, 'other', 'the kind of the last address tried');
  assert.deepEqual(error.summary.attempts, [
    { host: 'one.example', reason: 'net::ERR_CERT_AUTHORITY_INVALID', kind: 'certificate' },
    { host: 'two.example', reason: 'HTTP 404', kind: 'other' },
  ]);
  const only = setup({ files: [file], handler: { [A]: () => { throw new Error('net::ERR_CERT_AUTHORITY_INVALID'); } } });
  const failed = await finish(only, ensureModelFiles({ ...only.entry, files: [fileFor('model', bytes, [A])] }, only.ports, only.log));
  assert.equal(failed.error.summary.kind, 'certificate');
  assert.match(failed.error.summary.hint, /certificate is not trusted/);
  assert.match(failed.error.message, /NSS database/);
  const failedTry = only.entries.find((e) => e.message === 'Model file part failed');
  assert.deepEqual(failedTry.details[0], { file: 'model', host: 'one.example', part: 1, try: 1, of: 3, reason: 'net::ERR_CERT_AUTHORITY_INVALID', kind: 'certificate', retry: false });
  const error2 = only.entries.at(-1);
  assert.deepEqual(error2.details[0].kind, 'certificate');
});

test('a name that does not resolve keeps its three tries, then ends the address with the host-not-found hint', async () => {
  const bytes = crypto.randomBytes(500);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file], handler: () => { throw new Error('net::ERR_NAME_NOT_RESOLVED'); } });
  const { error } = await finish(t, ensureModelFiles(t.entry, t.ports, t.log));
  assert.equal(t.fetcher.calls.length, 3);
  assert.equal(error.summary.kind, 'host-not-found');
  assert.match(error.message, /may be blocked/);
});

test('a passing failure then success: the second try goes on from the same address', async () => {
  const bytes = crypto.randomBytes(500);
  const file = fileFor('model', bytes, [A, B]);
  const full = serve(bytes);
  const t = setup({ files: [file], handler: { [A]: (url, range, call) => { if (call === 1) return { status: 503, body: new ArrayBuffer(0), host: 'one.example' }; return full(url, range); }, [B]: serve(bytes) } });
  const { error } = await finish(t, ensureModelFiles(t.entry, t.ports, t.log));
  assert.equal(error, undefined);
  assert.deepEqual(t.fetcher.calls.map((c) => new URL(c.url).hostname), ['one.example', 'one.example']);
  assert.equal(t.entries.filter((e) => e.level === 'warn').length, 1);
});

test('the pauses are 2 s and 6 s scaled by the dice', async () => {
  const bytes = crypto.randomBytes(500);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file], handler: () => { throw new Error('boom'); }, extraPorts: { random: () => 0 } });
  await finish(t, ensureModelFiles(t.entry, t.ports, t.log));
  assert.deepEqual(t.entries.filter((e) => e.message === 'Model file retry pause').map((e) => e.details[0].ms), [1600, 4800]);
});

test('no log field of a failed try or an abandoned address holds a path or a query', async () => {
  const bytes = crypto.randomBytes(500);
  const file = fileFor('model', bytes, [A, B]);
  const t = setup({ files: [file], handler: { [A]: status(503), [B]: () => { throw new Error('net::ERR_CONNECTION_REFUSED'); } } });
  await finish(t, ensureModelFiles(t.entry, t.ports, t.log));
  for (const entry of t.entries) {
    const details = entry.details[0] ?? {};
    for (const key of ['host']) {
      if (key in details) assert.ok(!/[/?]/.test(details[key]), `${entry.message}: ${details[key]}`);
    }
  }
  const text = JSON.stringify(t.entries);
  assert.ok(!text.includes('SECRET') && !text.includes('model.bin'));
});

// --- model-download: cancel, unload, lock --------------------------------------------------------

test('cancel between parts: the part in flight is stored, no further part is requested, the parts are kept', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE * 2 + 10);
  const file = fileFor('model', bytes, [A]);
  const signal = new CancelSignal();
  const full = serve(bytes);
  const t = setup({ files: [file], handler: (url, range, call) => { if (call === 1) signal.cancel(); return full(url, range); } });
  const result = await ensureModelFiles(t.entry, t.ports, t.log, { signal });
  assert.equal(result.outcome, 'cancelled');
  assert.equal(t.fetcher.calls.length, 1);
  assert.equal(t.store.staged.get(file.sha256).length, 1);
  assert.equal(t.store.files.has(file.sha256), false);
  const cancelled = t.entries.find((e) => e.message === 'Model download cancelled');
  assert.deepEqual([cancelled.level, cancelled.details[0]], ['info', { file: 'model', bytesStored: CHUNK_SIZE }]);
  assert.deepEqual(t.store.events.at(-1), ['release', 'model']);
});

test('cancel during a pause between tries: the download stops at once, without the next try', async () => {
  const bytes = crypto.randomBytes(500);
  const file = fileFor('model', bytes, [A]);
  const signal = new CancelSignal();
  const t = setup({ files: [file], handler: () => { throw new Error('boom'); } });
  const done = ensureModelFiles(t.entry, t.ports, t.log, { signal });
  await settle();
  assert.equal(t.fetcher.calls.length, 1);
  assert.equal(t.timers.pendingCount, 1, 'the pause');
  signal.cancel();
  const result = await done;
  assert.equal(result.outcome, 'cancelled');
  assert.equal(t.fetcher.calls.length, 1);
  assert.equal(t.timers.pendingCount, 0);
});

test('a download cancelled before it starts requests nothing', async () => {
  const bytes = crypto.randomBytes(500);
  const file = fileFor('model', bytes, [A]);
  const signal = new CancelSignal();
  signal.cancel();
  const t = setup({ files: [file] });
  const result = await ensureModelFiles(t.entry, t.ports, t.log, { signal });
  assert.equal(result.outcome, 'cancelled');
  assert.equal(t.fetcher.calls.length, 0);
});

test('cancel during the check of stored parts stops after the current part', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE * 2 + 10);
  const file = fileFor('model', bytes, [A]);
  const signal = new CancelSignal();
  const t = setup({ files: [file] });
  t.store.seedPartial(file, partsOf(bytes, 2));
  const read = t.store.beginWrite.bind(t.store);
  t.store.beginWrite = async (f) => {
    const writer = await read(f);
    const readChunk = writer.readStoredChunk;
    writer.readStoredChunk = async (index) => { const chunk = await readChunk(index); signal.cancel(); return chunk; };
    return writer;
  };
  const result = await ensureModelFiles(t.entry, t.ports, t.log, { signal });
  assert.equal(result.outcome, 'cancelled');
  assert.equal(t.fetcher.calls.length, 0);
  assert.equal(t.store.staged.get(file.sha256).length, 2, 'the parts are kept');
});

test('after dispose the part that arrives late is not written', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE + 10);
  const file = fileFor('model', bytes, [A]);
  const signal = new CancelSignal();
  const full = serve(bytes);
  const t = setup({ files: [file], handler: (url, range) => { signal.dispose(); return full(url, range); } });
  const result = await ensureModelFiles(t.entry, t.ports, t.log, { signal });
  assert.equal(result.outcome, 'cancelled');
  assert.equal(t.store.events.filter((e) => e[0] === 'append').length, 0);
  assert.equal(t.store.staged.size, 0);
});

test('a file held by another window is skipped: outcome elsewhere, no request for it, the other files go on', async () => {
  const one = crypto.randomBytes(100);
  const two = crypto.randomBytes(120);
  const a = fileFor('a', one, ['https://one.example/a']);
  const b = fileFor('b', two, ['https://one.example/b']);
  const held = [];
  const lock = { async tryAcquire(name) { held.push(name); return name === lockName(a) ? null : () => held.push(`released ${name}`); } };
  const t = setup({ files: [a, b], handler: (url, range) => serve(url.endsWith('/a') ? one : two)(url, range), extraPorts: { lock } });
  const result = await ensureModelFiles(t.entry, t.ports, t.log);
  assert.equal(result.outcome, 'elsewhere');
  assert.deepEqual(result.elsewhere.map((f) => f.id), ['a']);
  assert.deepEqual(result.downloaded.map((f) => f.id), ['b']);
  assert.deepEqual(t.fetcher.calls.map((c) => c.url), ['https://one.example/b']);
  assert.deepEqual(held, [`latent-model-download:${a.sha256}`, `latent-model-download:${b.sha256}`, `released latent-model-download:${b.sha256}`]);
  const line = t.entries.find((e) => e.message === 'Model download in another window');
  assert.deepEqual([line.level, line.details[0]], ['info', { file: 'a' }]);
});

test('the lock is released when the download fails', async () => {
  const bytes = crypto.randomBytes(100);
  const file = fileFor('model', bytes, [A]);
  const released = [];
  const lock = { async tryAcquire() { return () => released.push('released'); } };
  const t = setup({ files: [file], handler: status(404), extraPorts: { lock } });
  await finish(t, ensureModelFiles(t.entry, t.ports, t.log));
  assert.deepEqual(released, ['released']);
});
