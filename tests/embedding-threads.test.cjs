// The thread choice (embedding-model "Embeddings use several threads where the device allows").
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { chooseThreads, MAX_THREADS } = loadSource('core/embedding/threads.ts');

const facts = (hardwareConcurrency, extra = {}) => ({ hardwareConcurrency, sharedArrayBuffer: true, threadsProbe: true, ...extra });

test('half the logical cores, at least 1, at most 4', () => {
  const cases = [
    [undefined, 1],
    [0, 1],
    [-1, 1],
    [NaN, 1],
    [1, 1],
    [2, 1],
    [3, 1],
    [4, 2],
    [8, 4],
    [12, 4],
    [64, 4],
  ];
  for (const [cores, expected] of cases) {
    assert.equal(chooseThreads(facts(cores)).threads, expected, `${cores} cores`);
  }
  assert.equal(MAX_THREADS, 4);
});

test('reasons: threads with two or more, one-core below that', () => {
  assert.deepEqual(chooseThreads(facts(12)), { threads: 4, reason: 'threads' });
  assert.deepEqual(chooseThreads(facts(4)), { threads: 2, reason: 'threads' });
  assert.deepEqual(chooseThreads(facts(3)), { threads: 1, reason: 'one-core' });
  assert.deepEqual(chooseThreads(facts(undefined)), { threads: 1, reason: 'one-core' });
});

test('no SharedArrayBuffer is one thread, and wins over one core', () => {
  assert.deepEqual(chooseThreads(facts(12, { sharedArrayBuffer: false })), { threads: 1, reason: 'no-shared-array-buffer' });
  assert.deepEqual(chooseThreads(facts(1, { sharedArrayBuffer: false })), { threads: 1, reason: 'no-shared-array-buffer' });
});

test('a failing probe is one thread with its own reason', () => {
  assert.deepEqual(chooseThreads(facts(12, { threadsProbe: false })), { threads: 1, reason: 'no-wasm-threads' });
});

test('crossOriginIsolated never changes the result', () => {
  for (const cores of [undefined, 1, 4, 12]) {
    const base = chooseThreads(facts(cores));
    assert.deepEqual(chooseThreads(facts(cores, { crossOriginIsolated: true })), base);
    assert.deepEqual(chooseThreads(facts(cores, { crossOriginIsolated: false })), base);
  }
});
