// The self-test runner with a fake Embedder, the memory store and a manual clock: download notices,
// the second run, a failure at each step, "already running", the result fields and the log points.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { fakeRangeFetcher, serve, status } = require('./helpers/fake-range-fetcher.cjs');
const { memoryModelStore } = require('./helpers/memory-model-store.cjs');

const { DEFAULT_MODEL, RUNTIME_WASM } = loadSource('core/embedding/catalog.ts');
const fixture = loadSource('core/embedding/self-test-fixture.ts');
const { SelfTest, BATCH_SIZE } = loadSource('core/embedding/self-test.ts');

const sha256 = {
  create() {
    const hash = crypto.createHash('sha256');
    return { update: (b) => hash.update(b), hex: () => hash.digest('hex') };
  },
};
const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };

const A = 'https://files.example/model.bin';
const modelBytes = crypto.randomBytes(3_000_000);
const smallBytes = crypto.randomBytes(2_000);
const files = [
  { id: 'model', path: 'model.bin', size: modelBytes.length, sha256: digest(modelBytes), urls: [A] },
  { id: 'config', path: 'config.json', size: smallBytes.length, sha256: digest(smallBytes), urls: ['https://files.example/config.json'] },
];
const entry = { ...DEFAULT_MODEL, files };
// The runtime binary is marked cached in these tests, so the download is the two test files.
const TOTAL = modelBytes.length + smallBytes.length;

/** Unit vectors: section i is axis i; a query is its expected section's axis (the best case). */
function axis(i) {
  const v = new Float32Array(32);
  v[i] = 1;
  return v;
}
const sectionIndex = new Map(fixture.FIXTURE_SECTIONS.map((s, i) => [s.text, i]));
const queryExpected = new Map(fixture.FIXTURE_QUERIES.map((q) => [q.query, fixture.FIXTURE_SECTIONS.findIndex((s) => s.id === q.expected)]));

function setup({ handler, runtimeCached = true, embedDelays, embedDelays128, wrongQueries = [], threads = { count: 4, reason: 'threads' } } = {}) {
  const store = memoryModelStore();
  if (runtimeCached) store.markComplete(RUNTIME_WASM);
  const timers = fakeTimers();
  let clock = 0;
  const fetcher = fakeRangeFetcher(handler ?? ((url, range, n) => (url.endsWith('model.bin') ? serve(modelBytes) : serve(smallBytes))(url, range, n)));
  const embedderCalls = [];
  let runCalls = 0; // embed calls since the last load
  const embedder = {
    loadCalls: 0,
    failLoad: null,
    failEmbedAtCall: null,
    async load() {
      embedder.loadCalls++;
      runCalls = 0;
      if (embedder.failLoad) throw embedder.failLoad;
      clock += 3200; // the model takes 3.2 s to load
      return { ms: 3000, dimensions: 384, threads };
    },
    async embed(texts, options) {
      embedderCalls.push({ count: texts.length, maxTokens: options.maxTokens });
      if (embedder.failEmbedAtCall === runCalls + 1) throw new Error('the embedding worker stopped: out of memory');
      const n = ++runCalls;
      // The first batch is cold (800 ms), the following ones warm (400 ms); the four at 128 tokens
      // take 250 ms warm; the smoke test's are quick.
      if (n <= 4) clock += (embedDelays ?? [800, 400, 400, 400])[n - 1];
      else if (n <= 8) clock += (embedDelays128 ?? [400, 250, 250, 250])[n - 5];
      else clock += 5;
      const vectors = texts.map((text) => {
        if (sectionIndex.has(text)) return axis(sectionIndex.get(text));
        if (queryExpected.has(text)) return axis(wrongQueries.includes(text) ? 31 : queryExpected.get(text));
        return axis(30); // a benchmark text
      });
      return { vectors, tokens: texts.map(() => 256), ms: 1 };
    },
    dispose() {},
  };
  const { log, entries } = recordingLog();
  const notices = [];
  const ports = { fetcher, store, sha256, timers, now: () => clock };
  const selfTest = new SelfTest({
    entry,
    files: ports,
    embedder,
    log,
    notice: (m) => notices.push(m),
    facts: () => ({ platform: 'macos', hardwareConcurrency: 8, usedJSHeapSize: 123456 }),
  });
  return { selfTest, embedder, notices, entries, store, fetcher, embedderCalls };
}

test('first run: a notice with the total size, a notice when the download ends, then the result', async () => {
  const t = setup();
  const outcome = await t.selfTest.run();
  assert.equal(outcome.status, 'finished');
  assert.match(t.notices[0], new RegExp(`^Latent: downloading the embedding model \\(${Math.round(TOTAL / 1e6)} MB\\) …$`));
  assert.equal(t.notices.length, 3);
  assert.match(t.notices[1], /^Latent: the embedding model is downloaded \(/);
  assert.match(t.notices[2], /^Latent embedding test on macos: 4 threads, load 3\.2 s, 20\.0 sections\/s at 256 tokens \(32\.0 at 128\), smoke test 10 of 10\. The go criteria are met on this device\.$/);
  assert.equal(outcome.result.downloaded, true);
  assert.ok(t.store.files.has(files[0].sha256), 'the files are in the cache');
});

test('second run: nothing is downloaded and the same measurements are shown', async () => {
  const t = setup();
  await t.selfTest.run();
  const requests = t.fetcher.calls.length;
  t.notices.length = 0;
  const outcome = await t.selfTest.run();
  assert.equal(t.fetcher.calls.length, requests, 'no request');
  assert.equal(t.notices.length, 1, 'only the result notice');
  assert.match(t.notices[0], /^Latent embedding test on macos: 4 threads, load 3\.2 s, 20\.0 sections\/s/);
  assert.equal(outcome.result.downloaded, false);
  assert.equal(outcome.result.downloadMs, 0);
});

test('the result: cold and warm batch times, ms per section, sections per second at 256 tokens, ranks', async () => {
  const t = setup();
  const { result } = await t.selfTest.run();
  assert.equal(result.loadMs, 3200);
  assert.equal(result.coldBatchMs, 800);
  assert.equal(result.warmBatchMs, 400);
  assert.equal(result.msPerSection, 50);
  assert.equal(result.sectionsPerSecond, 20);
  assert.equal(result.smokeHits, 10);
  assert.deepEqual(result.ranks.map((r) => [r.id, r.rank]), fixture.FIXTURE_QUERIES.map((q) => [q.id, 1]));
  assert.equal(result.maxNormDeviation, 0);
  assert.equal(result.verdict.allMet, true);
});

test('the result has the thread count and reason and the 128-token numbers', async () => {
  const t = setup();
  const { result } = await t.selfTest.run();
  assert.equal(result.threads, 4);
  assert.equal(result.threadReason, 'threads');
  assert.equal(result.warmBatchMs128, 250);
  assert.equal(result.sectionsPerSecond128, 32);
  const line = t.entries.find((e) => e.message === 'Embedding self-test finished').details[0];
  assert.deepEqual([line.threads, line.threadReason, line.warmBatchMs128, line.sectionsPerSecond128], [4, 'threads', 250, 32]);
});

test('a device where 128 tokens meets 5/s and 256 does not: the go criterion uses the 256-token number', async () => {
  const t = setup({ embedDelays: [3000, 3000, 3000, 3000], embedDelays128: [1000, 1000, 1000, 1000] });
  const { result } = await t.selfTest.run();
  assert.equal(result.sectionsPerSecond, 8 / 3);
  assert.equal(result.sectionsPerSecond128, 8);
  const speed = result.verdict.criteria.find((c) => c.id === 'speed');
  assert.equal(speed.met, false);
  assert.equal(speed.value, result.sectionsPerSecond, 'the 256-token value, not the 128 one');
  assert.match(t.notices.at(-1), /2\.7 sections\/s at 256 tokens \(needs 5\)/);
  assert.match(t.notices.at(-1), /\(8\.0 at 128\)/);
});

test('the notice with one thread names the reason', async () => {
  const t = setup({ threads: { count: 1, reason: 'no-shared-array-buffer' } });
  const { result } = await t.selfTest.run();
  assert.equal(result.threads, 1);
  assert.equal(result.threadReason, 'no-shared-array-buffer');
  assert.match(t.notices.at(-1), /^Latent embedding test on macos: 1 thread \(no shared memory on this device\), load 3\.2 s/);
});

test('the benchmark embeds 4 batches of 8 at 256 tokens, then the sections and queries at the model cap', async () => {
  const t = setup();
  await t.selfTest.run();
  assert.deepEqual(t.embedderCalls.slice(0, 4), Array(4).fill({ count: BATCH_SIZE, maxTokens: 256 }));
  assert.deepEqual(t.embedderCalls.slice(4, 8), Array(4).fill({ count: BATCH_SIZE, maxTokens: 128 }), 'then the same texts cut at 128, for information');
  const rest = t.embedderCalls.slice(8);
  assert.ok(rest.every((call) => call.maxTokens === 512 && call.count <= 8));
  assert.equal(rest.reduce((sum, call) => sum + call.count, 0), 20 + 10);
});

test('a criterion that is missed is named with its value and limit in the notice', async () => {
  const t = setup({ embedDelays: [800, 6000, 6000, 6000], wrongQueries: fixture.FIXTURE_QUERIES.slice(0, 3).map((q) => q.query) });
  const { result } = await t.selfTest.run();
  assert.equal(result.verdict.allMet, false);
  assert.equal(result.smokeHits, 7);
  assert.match(t.notices.at(-1), /Go criteria not met: 1\.3 sections\/s at 256 tokens \(needs 5\); smoke test 7 of 10 \(needs 8\)\.$/);
  assert.ok(!/load time/.test(t.notices.at(-1)), 'the load criterion was met and is not listed');
});

test('failure at the download step: the notice names the step and the reason, the log has the details', async () => {
  const t = setup({ handler: status(404) });
  const outcome = await t.selfTest.run();
  assert.equal(outcome.status, 'failed');
  assert.equal(outcome.step, 'download');
  assert.match(t.notices.at(-1), /^Latent: the embedding test failed at the download step: Could not download model: files\.example: HTTP 404\. Check the network connection/);
  const error = t.entries.find((e) => e.message === 'Embedding self-test failed');
  assert.equal(error.level, 'error');
  assert.deepEqual(error.details[0], { step: 'download', reason: "Could not download model: files.example: HTTP 404. Check the network connection and Latent's log for details." });
});

test('failure at the load step', async () => {
  const t = setup();
  t.embedder.failLoad = new Error('this device\'s WebAssembly has no SIMD support');
  const outcome = await t.selfTest.run();
  assert.equal(outcome.step, 'load');
  assert.match(t.notices.at(-1), /^Latent: the embedding test failed at the load step: this device's WebAssembly has no SIMD support$/);
});

test('failure at the benchmark step', async () => {
  const t = setup();
  t.embedder.failEmbedAtCall = 2;
  const outcome = await t.selfTest.run();
  assert.equal(outcome.step, 'benchmark');
  assert.match(t.notices.at(-1), /failed at the benchmark step: the embedding worker stopped: out of memory$/);
});

test('failure at the smoke-test step', async () => {
  const t = setup();
  t.embedder.failEmbedAtCall = 9;
  const outcome = await t.selfTest.run();
  assert.equal(outcome.step, 'smoke test');
  assert.match(t.notices.at(-1), /failed at the smoke test step/);
});

test('after a failure the next run starts again (the running flag is cleared)', async () => {
  const t = setup();
  t.embedder.failLoad = new Error('nope');
  assert.equal((await t.selfTest.run()).status, 'failed');
  assert.equal(t.selfTest.isRunning, false);
  t.embedder.failLoad = null;
  assert.equal((await t.selfTest.run()).status, 'finished');
});

test('run while running: a notice and no second test', async () => {
  const t = setup({ runtimeCached: true });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const originalLoad = t.embedder.load;
  t.embedder.load = async () => { await gate; return originalLoad.call(t.embedder); };
  const first = t.selfTest.run();
  await settle();
  assert.equal(t.selfTest.isRunning, true);
  const second = await t.selfTest.run();
  assert.deepEqual(second, { status: 'already-running' });
  assert.equal(t.notices.at(-1), 'A test of the embedding model is already running.');
  release();
  assert.equal((await first).status, 'finished');
  assert.equal(t.embedder.loadCalls, 1, 'one load only');
});

test('log points: the finished line has the numbers and ids with ranks, and no text or vector', async () => {
  const t = setup();
  await t.selfTest.run();
  const line = t.entries.find((e) => e.message === 'Embedding self-test finished');
  assert.equal(line.level, 'info');
  const details = line.details[0];
  assert.deepEqual(
    Object.keys(details).sort(),
    ['coldBatchMs', 'criteria', 'downloadMs', 'downloaded', 'hardwareConcurrency', 'loadMs', 'maxNormDeviation', 'msPerSection', 'platform', 'ranks', 'sectionsPerSecond', 'sectionsPerSecond128', 'smokeHits', 'threadReason', 'threads', 'usedJSHeapSize', 'warmBatchMs', 'warmBatchMs128'].sort(),
  );
  assert.equal(details.platform, 'macos');
  assert.equal(details.smokeHits, 10);
  assert.deepEqual(details.ranks[0], { id: 'en-1', rank: 1 });
  assert.deepEqual(details.criteria.map((c) => c.id), ['load', 'speed', 'smoke']);
  const logged = JSON.stringify(t.entries);
  for (const section of fixture.FIXTURE_SECTIONS) assert.ok(!logged.includes(section.text.slice(0, 40)), section.id);
  for (const query of fixture.FIXTURE_QUERIES) assert.ok(!logged.includes(query.query), query.id);
  assert.ok(!entriesHaveFloatArrays(t.entries), 'no vector in any detail');
});

test('log points: the failed line has the step and the reason only', async () => {
  const t = setup();
  t.embedder.failLoad = new Error('boom');
  await t.selfTest.run();
  const line = t.entries.find((e) => e.message === 'Embedding self-test failed');
  assert.deepEqual([line.level, line.details], ['error', [{ step: 'load', reason: 'boom' }]]);
});

function entriesHaveFloatArrays(entries) {
  const walk = (value) => {
    if (value instanceof Float32Array || value instanceof ArrayBuffer) return true;
    if (Array.isArray(value)) return value.length > 16 && value.every((v) => typeof v === 'number') || value.some(walk);
    if (value && typeof value === 'object') return Object.values(value).some(walk);
    return false;
  };
  return entries.some((entry) => entry.details.some(walk));
}
