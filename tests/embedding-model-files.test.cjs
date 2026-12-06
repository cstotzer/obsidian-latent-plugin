// ensureModelFiles (embedding-model: pinned files, ordered addresses, parts, verification, cache)
// with fakes for the three ports, manual timers and the recording log. No network.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { fakeRangeFetcher, serve, serveWhole, status } = require('./helpers/fake-range-fetcher.cjs');
const { memoryModelStore } = require('./helpers/memory-model-store.cjs');

const { CHUNK_SIZE, DEFAULT_MODEL, RUNTIME_WASM } = loadSource('core/embedding/catalog.ts');
const { ensureModelFiles, missingFiles, isModelDownloadFailed, PART_TIMEOUT_MS } = loadSource('core/embedding/model-files.ts');

const sha256 = {
  create() {
    const hash = crypto.createHash('sha256');
    return { update: (bytes) => hash.update(bytes), hex: () => hash.digest('hex') };
  },
};
const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };

/** A catalog file for `bytes` with the given addresses. */
function fileFor(id, bytes, urls) {
  return { id, path: `${id}.bin`, size: bytes.length, sha256: digest(bytes), urls };
}

/** A test entry; the runtime binary is marked complete in `store` so only the entry's files download. */
function setup({ files, handler, persistResult } = {}) {
  const store = memoryModelStore({ persistResult });
  store.markComplete(RUNTIME_WASM);
  const timers = fakeTimers();
  const fetcher = fakeRangeFetcher(handler ?? (() => { throw new Error('unexpected request'); }));
  const { log, entries } = recordingLog();
  let t = 0;
  const ports = { fetcher, store, sha256, timers, now: () => (t += 10) };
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
  assert.deepEqual([started.level, started.message, started.details], ['info', 'Model file download started', [{ file: 'model', host: 'one.example', size: 5000 }]]);
  assert.equal(part.level, 'debug');
  assert.equal(part.message, 'Model file part downloaded');
  assert.deepEqual({ ...part.details[0], ms: 0 }, { file: 'model', part: 1, of: 1, ms: 0 });
  assert.equal(done.level, 'info');
  assert.equal(done.message, 'Model file downloaded');
  assert.deepEqual({ ...done.details[0], ms: 0, hashMs: 0 }, { file: 'model', host: 'one.example', bytes: 5000, ms: 0, hashMs: 0 });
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

test('a part of the wrong length ends the address and discards what was staged', async () => {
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
  await assert.rejects(ensureModelFiles(t.entry, t.ports, t.log), (error) => {
    assert.ok(isModelDownloadFailed(error));
    assert.match(error.message, /model.*one\.example.*wrong part length/);
    return true;
  });
  assert.equal(t.store.files.has(file.sha256), false);
  assert.equal(t.store.staged.size, 0);
  assert.deepEqual(t.store.events.at(-1), ['discard', 'model']);
});

test('a later part answered with 200 ends the address', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE + 500);
  const file = fileFor('model', bytes, [A]);
  const full = serve(bytes);
  const t = setup({
    files: [file],
    handler: (url, range, call) => (call === 2 ? serveWhole(bytes)(url) : full(url, range)),
  });
  await assert.rejects(ensureModelFiles(t.entry, t.ports, t.log), /HTTP 200 for a later part/);
  assert.equal(t.store.staged.size, 0);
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
    await assert.rejects(ensureModelFiles(t.entry, t.ports, t.log), /one\.example: (unexpected Content-Range|HTTP 206 without)/, name);
    assert.equal(t.store.staged.size, 0, name);
  }
});

test('with two addresses: a 404 on the first, then success on the second; the failure is logged', async () => {
  const bytes = crypto.randomBytes(800);
  const file = fileFor('model', bytes, [A, B]);
  const t = setup({ files: [file], handler: { [A]: status(404), [B]: serve(bytes) } });
  const result = await ensureModelFiles(t.entry, t.ports, t.log);
  assert.deepEqual(result.downloaded.map((f) => f.id), ['model']);
  assert.ok(t.store.files.get(file.sha256).equals(bytes));
  assert.deepEqual(t.fetcher.calls.map((c) => new URL(c.url).hostname), ['one.example', 'two.example']);
  const warn = t.entries.find((e) => e.message === 'Model file download failed on a host');
  assert.equal(warn.level, 'warn');
  assert.deepEqual(warn.details[0], { file: 'model', host: 'one.example', status: 404, reason: 'HTTP 404' });
  assert.ok(t.store.events.some((e) => e[0] === 'discard'), 'the failed address was discarded');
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

test("the default catalog's one address per file: a failure names the file, the host and the reason", async () => {
  const store = memoryModelStore();
  const timers = fakeTimers();
  const fetcher = fakeRangeFetcher(status(404));
  const { log, entries } = recordingLog();
  let t = 0;
  await assert.rejects(ensureModelFiles(DEFAULT_MODEL, { fetcher, store, sha256, timers, now: () => (t += 1) }, log), (error) => {
    assert.ok(isModelDownloadFailed(error));
    assert.equal(error.file.id, 'model');
    assert.deepEqual(error.attempts, [{ host: 'huggingface.co', reason: 'HTTP 404' }]);
    assert.equal(error.message, 'Could not download model: huggingface.co: HTTP 404');
    return true;
  });
  assert.equal(fetcher.calls.length, 1);
  const last = entries.at(-1);
  assert.deepEqual([last.level, last.message], ['error', 'Model file could not be downloaded']);
  assert.deepEqual(last.details[0], { file: 'model', attempts: [{ host: 'huggingface.co', reason: 'HTTP 404' }] });
});

test('every address failing: the error lists each host and reason, and nothing stays in the cache', async () => {
  const bytes = crypto.randomBytes(500);
  const file = fileFor('model', bytes, [A, B]);
  const t = setup({
    files: [file],
    handler: { [A]: () => { throw new Error('getaddrinfo ENOTFOUND one.example'); }, [B]: status(503) },
  });
  await assert.rejects(ensureModelFiles(t.entry, t.ports, t.log), (error) => {
    assert.deepEqual(error.attempts, [
      { host: 'one.example', reason: 'getaddrinfo ENOTFOUND one.example' },
      { host: 'two.example', reason: 'HTTP 503' },
    ]);
    assert.match(error.message, /one\.example: getaddrinfo ENOTFOUND one\.example; two\.example: HTTP 503/);
    return true;
  });
  assert.equal(t.store.files.has(file.sha256), false);
  assert.equal(t.store.staged.size, 0);
  assert.equal(t.entries.filter((e) => e.message === 'Model file download failed on a host').length, 2);
});

test('a part over the 60 s limit ends the address; the next address is tried', async () => {
  const bytes = crypto.randomBytes(500);
  const file = fileFor('model', bytes, [A, B]);
  const t = setup({ files: [file], handler: { [A]: () => new Promise(() => {}), [B]: serve(bytes) } });
  const done = ensureModelFiles(t.entry, t.ports, t.log);
  await settle();
  assert.equal(t.fetcher.calls.length, 1);
  t.timers.advance(PART_TIMEOUT_MS - 1);
  await settle();
  assert.equal(t.fetcher.calls.length, 1, 'not yet');
  t.timers.advance(1);
  await done;
  assert.deepEqual(t.fetcher.calls.map((c) => new URL(c.url).hostname), ['one.example', 'two.example']);
  const warn = t.entries.find((e) => e.message === 'Model file download failed on a host');
  assert.equal(warn.details[0].reason, 'no answer within 60 s');
  assert.equal(t.timers.pendingCount, 0, 'timers are cleared');
  assert.equal(t.store.staged.size, 0);
});

test('a hanging single address fails the file and discards the staged data', async () => {
  const bytes = crypto.randomBytes(500);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file], handler: () => new Promise(() => {}) });
  const done = ensureModelFiles(t.entry, t.ports, t.log);
  const outcome = assert.rejects(done, /one\.example: no answer within 60 s/);
  await settle();
  t.timers.advance(PART_TIMEOUT_MS);
  await outcome;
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

test('an interrupted write leaves nothing complete: a failed download is not a cache entry', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE + 10);
  const file = fileFor('model', bytes, [A]);
  const full = serve(bytes);
  const t = setup({ files: [file], handler: (url, range, call) => { if (call === 2) throw new Error('socket hang up'); return full(url, range); } });
  await assert.rejects(ensureModelFiles(t.entry, t.ports, t.log), /socket hang up/);
  assert.equal(await t.store.isComplete(file), false);
  assert.equal(t.store.staged.size, 0);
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

test('progress is reported per part with the bytes received so far', async () => {
  const bytes = crypto.randomBytes(CHUNK_SIZE + 100);
  const file = fileFor('model', bytes, [A]);
  const t = setup({ files: [file], handler: serve(bytes) });
  const seen = [];
  await ensureModelFiles(t.entry, t.ports, t.log, (event) => seen.push([event.file.id, event.host, event.receivedBytes]));
  assert.deepEqual(seen, [['model', 'one.example', CHUNK_SIZE], ['model', 'one.example', CHUNK_SIZE + 100]]);
});
