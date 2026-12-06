// retryPause, CancelSignal and wait (model-download D4, D6) with manual timers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');

const { PART_TRIES, RETRY_PAUSES_MS, retryPause, CancelSignal, wait } = loadSource('core/embedding/retry.ts');
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };

test('three tries, pauses of 2 s and 6 s', () => {
  assert.equal(PART_TRIES, 3);
  assert.deepEqual([...RETRY_PAUSES_MS], [2000, 6000]);
});

test('the pause is scaled by 0.8 to 1.2 from the dice', () => {
  assert.equal(retryPause(1, () => 0), 1600);
  assert.equal(retryPause(1, () => 0.5), 2000);
  assert.equal(retryPause(1, () => 1), 2400);
  assert.equal(retryPause(2, () => 0), 4800);
  assert.equal(retryPause(2, () => 0.5), 6000);
  assert.equal(retryPause(2, () => 1), 7200);
});

test('after the third try there is no pause', () => {
  assert.equal(retryPause(3, () => 0.5), null);
  assert.equal(retryPause(4, () => 0.5), null);
});

test('wait resolves when the time has passed', async () => {
  const timers = fakeTimers();
  let done = false;
  const waited = wait(2000, timers).then(() => { done = true; });
  await settle();
  assert.equal(done, false);
  timers.advance(1999);
  await settle();
  assert.equal(done, false);
  timers.advance(1);
  await waited;
  assert.equal(done, true);
});

test('wait ends at once when the signal is cancelled, and clears its timer', async () => {
  const timers = fakeTimers();
  const signal = new CancelSignal();
  const waited = wait(6000, timers, signal);
  assert.equal(timers.pendingCount, 1);
  signal.cancel();
  await waited;
  assert.equal(timers.pendingCount, 0);
  assert.equal(signal.cancelled, true);
});

test('wait on a signal that is already cancelled does not wait', async () => {
  const timers = fakeTimers();
  const signal = new CancelSignal();
  signal.cancel();
  await wait(6000, timers, signal);
  assert.equal(timers.pendingCount, 0);
});

test('a wait that ran out no longer listens to the signal', async () => {
  const timers = fakeTimers();
  const signal = new CancelSignal();
  const waited = wait(10, timers, signal);
  timers.advance(10);
  await waited;
  signal.cancel(); // must not throw or resolve twice
  assert.equal(signal.cancelled, true);
});

test('onCancel: the listener runs once; the returned function removes it', () => {
  const signal = new CancelSignal();
  let calls = 0;
  const off = signal.onCancel(() => calls++);
  signal.onCancel(() => calls++);
  off();
  signal.cancel();
  signal.cancel();
  assert.equal(calls, 1);
});
