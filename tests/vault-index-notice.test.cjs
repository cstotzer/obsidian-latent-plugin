// The build notice (vault-index: "A build shows its progress in a notice", "Automatic runs open no
// notice"; section-index design D10, index-sync design D10).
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
  const progress = (done, total = 10) =>
    send({ state: 'indexing', progress: { done, total }, running: { kind: 'reconcile', reason: 'user', notice: true } });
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

// --- runs that start on their own, over a real index --------------------------------------------------

require('fake-indexeddb/auto');
const { IDBFactory } = require('fake-indexeddb');
const { setup: indexSetup, notes, settle } = require('./helpers/index-setup.cjs');

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

function withIndex(options) {
  const run = indexSetup(options);
  const notices = [];
  const presenter = new BuildNotice({
    index: run.index,
    open: (message) => {
      const notice = { messages: [message], hidden: false, setMessage: (m) => notice.messages.push(m), hide: () => { notice.hidden = true; } };
      notices.push(notice);
      return notice;
    },
    timers: run.timers,
  });
  return { ...run, notices, presenter };
}

test('a sync on its own opens no notice', async () => {
  const run = withIndex({ files: notes(2) });
  await run.index.reconcile('load');
  run.notices.length = 0;
  run.files['N/00.md'] = 'Ein anderer Satz.';
  await run.index.sync(['N/00.md']);
  assert.equal(run.notices.length, 0);
});

test('the first run on its own into an empty index opens one notice; later ones open none', async () => {
  const run = withIndex({ files: notes(2) });
  await run.index.reconcile('load');
  assert.equal(run.notices.length, 1);
  assert.equal(run.notices[0].messages.at(-1), 'Latent: index built, 2 notes, 2 sections.');
  run.files['N/00.md'] = 'Ein anderer Satz.';
  await run.index.reconcile('interval');
  assert.equal(run.notices.length, 1);
});

test('a failing first run on its own ends its notice with the failure; the still empty index opens no other', async () => {
  const run = withIndex({ files: notes(2) });
  run.embedder.loadError = new Error('no memory');
  await run.index.reconcile('load');
  assert.equal(run.notices.length, 1);
  assert.match(run.notices[0].messages.at(-1), /^Latent: the index could not be built\. The embedding model could not be loaded\./);
  await run.index.reconcile('interval');
  assert.equal(run.notices.length, 1);
});

test('a build by hand that joins a run on its own opens a notice from then on', async () => {
  const run = withIndex({ files: notes(2) });
  await run.index.reconcile('load');
  run.notices.length = 0;
  run.reader.stamps.set('N/00.md', { mtime: 5, size: 5 });
  run.reader.ready = false;
  const auto = run.index.reconcile('interval');
  await settle();
  void run.index.build();
  assert.equal(run.notices.length, 0, 'no progress yet');
  run.reader.resolve();
  await auto;
  assert.equal(run.notices.length, 1);
});
