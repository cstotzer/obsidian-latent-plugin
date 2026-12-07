// The build notice (vault-index: "A build shows its progress in a notice"; section-index design D10).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');

const { BuildNotice, NOTICE_HIDE_MS, NOTICE_UPDATE_MS } = loadSource('ui/vault-index/build-notice.ts');

function setup() {
  let listener = null;
  const notices = [];
  const timers = fakeTimers();
  const presenter = new BuildNotice({
    index: { subscribe: (l) => { listener = l; return () => { listener = null; }; } },
    open: (message) => {
      const notice = { messages: [message], hidden: false, setMessage: (m) => notice.messages.push(m), hide: () => { notice.hidden = true; } };
      notices.push(notice);
      return notice;
    },
    timers,
  });
  const send = (status) => listener?.(status);
  const progress = (done, total = 10) => send({ state: 'indexing', progress: { done, total } });
  return { presenter, notices, timers, send, progress, listening: () => listener !== null };
}

const finished = { state: 'ready', counts: { notes: 10, sections: 25 }, lastRun: { outcome: 'finished', unchanged: 0, done: 10, total: 10 } };

test('one notice per build, updated at most every 250 ms, ended with the outcome and hidden after 8 s', () => {
  const { notices, timers, send, progress } = setup();
  send({ state: 'indexing' }); // the metadata wait: no notice yet
  assert.equal(notices.length, 0);
  progress(0);
  progress(1);
  progress(2);
  assert.deepEqual(notices[0].messages, ['Latent: building the index, 0 of 10 notes']);
  timers.advance(NOTICE_UPDATE_MS);
  assert.deepEqual(notices[0].messages.slice(1), ['Latent: building the index, 2 of 10 notes']);
  timers.advance(NOTICE_UPDATE_MS);
  progress(3);
  assert.equal(notices[0].messages.at(-1), 'Latent: building the index, 3 of 10 notes');
  progress(4);
  send(finished);
  assert.equal(notices[0].messages.at(-1), 'Latent: index built, 10 notes, 25 sections.');
  send(finished);
  timers.advance(NOTICE_HIDE_MS - 1);
  assert.equal(notices[0].hidden, false);
  timers.advance(1);
  assert.equal(notices[0].hidden, true);
  assert.equal(notices.length, 1);
  assert.equal(timers.pendingCount, 0);
});

test('cancelled and failed outcomes; a new build opens a new notice', () => {
  const { notices, send, progress } = setup();
  progress(0);
  send({ state: 'ready', lastRun: { outcome: 'cancelled', done: 4, total: 10 } });
  assert.equal(notices[0].messages.at(-1), 'Latent: index build cancelled after 4 of 10 notes.');
  progress(0);
  assert.equal(notices[0].hidden, true);
  send({ state: 'error', error: { code: 'internal', message: 'It broke.' }, lastRun: { outcome: 'failed' } });
  assert.equal(notices[1].messages.at(-1), 'Latent: the index could not be built. It broke.');
});

test('no build, no notice; dispose closes and stops listening', () => {
  const { presenter, notices, timers, send, progress, listening } = setup();
  send(finished);
  assert.equal(notices.length, 0);
  progress(0);
  presenter.dispose();
  assert.equal(notices[0].hidden, true);
  assert.equal(listening(), false);
  assert.equal(timers.pendingCount, 0);
});
