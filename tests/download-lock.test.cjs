// WebDownloadLock (model-download D3) over a fake `navigator.locks`: granted, held elsewhere,
// released, a missing API and a failing one.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');

const { WebDownloadLock } = loadSource('adapters/embedding/download-lock.ts');
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };

/** A lock manager with Web Locks' `ifAvailable` rule: the callback gets null when the name is held. */
function fakeLocks() {
  const held = new Set();
  return {
    held,
    request(name, options, callback) {
      assert.deepEqual(options, { ifAvailable: true });
      if (held.has(name)) return Promise.resolve(callback(null));
      held.add(name);
      return Promise.resolve(callback({ name })).finally(() => held.delete(name));
    },
  };
}

test('a free lock is granted and held until released', async () => {
  const locks = fakeLocks();
  const lock = new WebDownloadLock(locks);
  const release = await lock.tryAcquire('latent-model-download:a');
  assert.equal(typeof release, 'function');
  assert.ok(locks.held.has('latent-model-download:a'));
  release();
  await settle();
  assert.equal(locks.held.has('latent-model-download:a'), false);
});

test('a lock held elsewhere gives null, and a second name is independent', async () => {
  const locks = fakeLocks();
  const lock = new WebDownloadLock(locks);
  const first = await lock.tryAcquire('latent-model-download:a');
  assert.equal(await new WebDownloadLock(locks).tryAcquire('latent-model-download:a'), null);
  const other = await lock.tryAcquire('latent-model-download:b');
  assert.equal(typeof other, 'function');
  first();
  await settle();
  const again = await lock.tryAcquire('latent-model-download:a');
  assert.equal(typeof again, 'function', 'free again after the release');
});

test('without navigator.locks every lock is granted, with one debug line', async () => {
  const { log, entries } = recordingLog();
  const lock = new WebDownloadLock(undefined, log);
  const one = await lock.tryAcquire('x');
  const two = await lock.tryAcquire('x');
  assert.equal(typeof one, 'function');
  assert.equal(typeof two, 'function');
  one();
  assert.deepEqual(entries, [{ level: 'debug', message: 'Web Locks unavailable', details: [] }]);
});

test('a lock manager that fails counts as unavailable', async () => {
  const { log, entries } = recordingLog();
  const lock = new WebDownloadLock({ request: () => Promise.reject(new Error('SecurityError')) }, log);
  assert.equal(typeof (await lock.tryAcquire('x')), 'function');
  assert.equal(entries.length, 1);
});
