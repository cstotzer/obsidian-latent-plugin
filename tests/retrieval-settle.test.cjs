// SettleService (public-api spec "A caller can wait until named notes are indexed", "Settle answers for
// excluded notes as for missing ones", "Settle answers at once when nothing can bring a note in", "Settle
// checks its arguments and can be stopped"; index-settle design Q1, Q4): over a whole vault index and an
// IndexSync with fake timers, a fake note reader that records stamp checks and reads, and a counting embedder.
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { loadSource } = require('./helpers/load-source.cjs');
const { syncSetup, settle } = require('./helpers/sync-setup.cjs');
const { notes, sectioned } = require('./helpers/index-setup.cjs');
const { isSearchError } = loadSource('core/retrieval/errors.ts');
const { SettleService } = loadSource('core/retrieval/settle.ts');

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

/** A started, up-to-date index with a settle service whose subscriptions are counted. */
async function started(options) {
  const run = syncSetup(options);
  await run.begin();
  const listeners = { changes: 0, status: 0 };
  const index = {
    holdsAsNow: (path, withVectors) => run.index.holdsAsNow(path, withVectors),
    subscribe(listener) {
      listeners.status++;
      const end = run.index.subscribe(listener);
      return () => { listeners.status--; end(); };
    },
    subscribeChanges(listener) {
      listeners.changes++;
      const end = run.index.subscribeChanges(listener);
      return () => { listeners.changes--; end(); };
    },
  };
  const service = new SettleService({ scope: run.scope, index, sync: run.sync, timers: run.timers });
  return { ...run, service, listeners, settleOf: (paths, options) => service.settle(paths, options) };
}

const rejection = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return null;
};

const A = 'N/00.md';
const B = 'N/01.md';

// --- the answer --------------------------------------------------------------------------------------

test('a note that is already indexed settles at once, with no hurry, read or timer', async () => {
  const run = await started({ files: notes(2) });
  const timers = run.timers.pendingCount;
  run.reader.stampCalls.length = 0;
  const result = await run.settleOf([A]);
  assert.deepEqual([result.settled, result.pending, result.timedOut], [true, [], false]);
  assert.deepEqual(run.reader.reads, []);
  assert.equal(run.timers.pendingCount, timers);
  assert.equal(run.all('Index sync hurried').length, 0);
});

test('an empty list settles at once and asks nothing', async () => {
  const run = await started({ files: notes(1) });
  run.reader.stampCalls.length = 0;
  const result = await run.settleOf([]);
  assert.deepEqual([result.settled, result.pending, result.notes], [true, [], 0]);
  assert.deepEqual(run.reader.stampCalls, []);
});

test('the caller just wrote a note: settle skips the 2 s and the note is found at once', async () => {
  const run = await started({ files: notes(2) });
  run.edit(A, 'Ein ganz neues Wort: Seeigel.');
  const settled = run.settleOf([A]);
  await run.advance(0);
  const result = await settled;
  assert.deepEqual([result.settled, result.pending], [true, []]);
  assert.equal(run.store.stampOf(A).size, run.reader.stamp(A).size);
  assert.equal(run.keywords.held.get(A).stamp.size, run.reader.stamp(A).size);
  assert.equal(run.timers.now(), 0, 'no 2 s passed');
});

test('a behind note whose event has not arrived yet is queued', async () => {
  const run = await started({ files: notes(2) });
  run.put(A, 'Geschrieben ohne Ereignis, länger als vorher.');
  const settled = run.settleOf([A]);
  await run.advance(0);
  assert.equal((await settled).settled, true);
  assert.equal(run.embedder.texts().at(-1).includes('Geschrieben'), true);
});

test('on an embedding device settle waits for the vectors, not only the keywords', async () => {
  const run = await started({ files: notes(2) });
  run.embedder.hold = true;
  run.edit(A, 'Ein neuer Text, der embedded werden muss.');
  let done = null;
  const settled = run.settleOf([A]).then((result) => { done = result; });
  await run.advance(0);
  await settle();
  assert.equal(run.keywords.held.get(A).stamp.size, run.reader.stamp(A).size, 'the keyword index is current');
  assert.equal(done, null, 'the vectors are not');
  run.embedder.hold = false;
  run.embedder.release();
  await settled;
  assert.deepEqual([done.settled, done.pending], [true, []]);
});

test('on a keyword-only device (indexing off here) settle waits for the keyword index only', async () => {
  const run = await started({ files: notes(2) });
  run.sync.setDeviceIndexing(false);
  await settle();
  const batches = run.embedder.batches.length;
  run.edit(A, 'Nur für die Stichwortsuche, länger als vorher.');
  const settled = run.settleOf([A]);
  await run.advance(0);
  assert.equal((await settled).settled, true);
  assert.equal(run.embedder.batches.length, batches, 'nothing was embedded');
  assert.equal(run.store.stampOf(A).size === run.reader.stamp(A).size, false);
});

test('on a keyword-only device (model missing) settle waits for the keyword index only', async () => {
  const run = await started({ files: notes(2) });
  run.model.change(false);
  await settle();
  const batches = run.embedder.batches.length;
  run.edit(A, 'Ohne Modell, länger als vorher.');
  const settled = run.settleOf([A]);
  await run.advance(0);
  assert.equal((await settled).settled, true);
  assert.equal(run.embedder.batches.length, batches);
});

test('a note that is gone settles once neither index holds it', async () => {
  const run = await started({ files: notes(2) });
  run.drop(A); // no event yet
  const settled = run.settleOf([A]);
  await run.advance(0);
  assert.deepEqual((await settled).pending, []);
  assert.equal(run.store.hasNote(A), false);
  assert.equal(run.keywords.has(A), false);
  const again = await run.settleOf([A]);
  assert.equal(again.settled, true);
});

test('a path that never was a note settles at once', async () => {
  const run = await started({ files: notes(1) });
  const result = await run.settleOf(['Nowhere/y.md', 'Nowhere/y.md']);
  assert.deepEqual([result.settled, result.pending, result.notes], [true, [], 1]);
});

test('duplicates are answered once, in the caller order', async () => {
  const run = await started({ files: notes(3) });
  run.put('N/02.md', 'Zwei, länger als vorher.');
  run.put(B, 'Eins, länger als vorher.');
  const result = await run.settleOf(['N/02.md', A, B, 'N/02.md', B], { timeoutMs: 0 });
  assert.deepEqual([result.settled, result.pending, result.notes, result.timedOut], [false, ['N/02.md', B], 3, false]);
});

// --- scope: excluded and undecided -------------------------------------------------------------------

test('excluded and undecided paths are settled at once: no stamp check, no read, never pending', async () => {
  const run = await started({
    files: { ...notes(1), 'Privat/x.md': 'Geheim', 'U/u.md': 'Unklar' },
    excludeRules: 'folder: Privat\ntag: secret',
    unread: ['U/u.md'],
  });
  run.put(A, 'Geändert, länger als vorher.');
  run.reader.stampCalls.length = 0;
  run.reader.reads.length = 0;
  const result = await run.settleOf(['Privat/x.md', 'U/u.md', A], { timeoutMs: 0 });
  assert.deepEqual([result.settled, result.pending], [false, [A]]);
  assert.deepEqual(run.reader.stampCalls.filter((path) => path !== A), []);
  assert.deepEqual(run.reader.reads, []);
  const alone = await run.settleOf(['Privat/x.md', 'U/u.md']);
  assert.deepEqual([alone.settled, alone.pending], [true, []]);
  const missing = await run.settleOf(['Nowhere/y.md']);
  assert.deepEqual([alone.settled, alone.pending], [missing.settled, missing.pending]);
});

test('a rule that excludes a note during the wait leaves it out of the answer', async () => {
  const run = await started({ files: { 'Privat/x.md': 'Eins', ...notes(1) } });
  run.embedder.hold = true;
  run.edit('Privat/x.md', 'Eins und mehr, länger als vorher.');
  let done = null;
  const settled = run.settleOf(['Privat/x.md']).then((result) => { done = result; });
  await run.advance(0);
  await settle();
  assert.equal(done, null);
  run.exclude('folder: Privat');
  run.embedder.hold = false;
  run.embedder.release();
  await settled;
  assert.deepEqual([done.settled, done.pending], [true, []]);
});

// --- nothing can happen -------------------------------------------------------------------------------

test('while paused it answers at once with what is behind, and reads no note', async () => {
  const run = await started({ files: notes(2) });
  run.sync.pause();
  run.put(A, 'Geändert, länger als vorher.');
  run.reader.reads.length = 0;
  const timers = run.timers.pendingCount;
  const result = await run.settleOf([A, B]);
  assert.deepEqual([result.settled, result.pending, result.timedOut], [false, [A], false]);
  assert.deepEqual(run.reader.reads, []);
  assert.equal(run.timers.pendingCount, timers, 'no wait, no hurry');
  assert.equal(run.all('Index sync hurried').length, 0);
});

test('a pause during the wait answers at once with what is behind', async () => {
  const run = await started({ files: notes(2) });
  run.edit(A, 'Geändert, länger als vorher.');
  let done = null;
  const settled = run.settleOf([A]).then((result) => { done = result; });
  run.sync.pause();
  await settle();
  assert.deepEqual([done?.settled, done?.pending], [false, [A]]);
  await settled;
  assert.deepEqual(run.reader.reads, [], 'nothing was read');
});

test('settle does not change the status', async () => {
  const run = await started({ files: notes(2) });
  run.sync.pause();
  run.put(A, 'Geändert, länger als vorher.');
  const before = JSON.stringify(run.index.status());
  await run.settleOf([A]);
  assert.equal(JSON.stringify(run.index.status()), before);
});

// --- timeouts ---------------------------------------------------------------------------------------

test('the timeout resolves with what is behind and does not reject', async () => {
  const run = await started({ files: notes(3) });
  run.embedder.hold = true;
  run.edit(B, 'Bleibt hängen, länger als vorher.');
  const timers = run.timers.pendingCount;
  const settled = run.settleOf([A, B, B], { timeoutMs: 500 });
  await run.advance(499);
  let early = null;
  void settled.then((result) => { early = result; });
  await settle();
  assert.equal(early, null);
  await run.advance(1);
  const result = await settled;
  assert.deepEqual([result.settled, result.pending, result.timedOut, result.notes], [false, [B], true, 2]);
  run.embedder.hold = false;
  run.embedder.release();
  await settle();
  assert.ok(run.timers.pendingCount <= timers);
});

test('timeoutMs 0 hurries the note, answers at once, and the note is synced right after', async () => {
  const run = await started({ files: notes(2) });
  run.edit(A, 'Geändert, länger als vorher.');
  const result = await run.settleOf([A], { timeoutMs: 0 });
  assert.deepEqual([result.settled, result.pending, result.timedOut], [false, [A], false]);
  assert.equal(run.all('Index sync hurried').length, 1);
  await run.advance(0);
  assert.equal(run.store.hasNote(A), true);
  assert.equal((await run.settleOf([A], { timeoutMs: 0 })).settled, true);
  assert.equal(run.timers.now(), 0);
});

test('the default timeout is 10 s', async () => {
  const run = await started({ files: notes(2) });
  run.embedder.hold = true;
  run.edit(A, 'Bleibt hängen, länger als vorher.');
  const settled = run.settleOf([A]);
  await run.advance(9999);
  let early = null;
  void settled.then((result) => { early = result; });
  await settle();
  assert.equal(early, null);
  await run.advance(1);
  assert.equal((await settled).timedOut, true);
});

// --- arguments, stop and unload (design Q4) ---------------------------------------------------------

test('bad arguments reject invalid-argument with no path in the message and leave nothing behind', async () => {
  const run = await started({ files: notes(1) });
  for (const [paths, options] of [['x', undefined], [['Geheim/a.md', 3], undefined], [[A], { timeoutMs: -1 }]]) {
    const error = await rejection(run.settleOf(paths, options));
    assert.equal(isSearchError(error) && error.code, 'invalid-argument');
    assert.doesNotMatch(error.message, /Geheim/);
  }
  assert.deepEqual(run.listeners, { changes: 0, status: 0 });
});

test('a pre-aborted signal rejects aborted before anything is asked', async () => {
  const run = await started({ files: notes(2) });
  run.reader.stampCalls.length = 0;
  const controller = new AbortController();
  controller.abort();
  const error = await rejection(run.settleOf([A], { signal: controller.signal }));
  assert.equal(error.code, 'aborted');
  assert.deepEqual(run.reader.stampCalls, []);
  assert.deepEqual(run.listeners, { changes: 0, status: 0 });
});

test('an abort during the wait rejects aborted and leaves no timer, listener or abort handler', async () => {
  const run = await started({ files: notes(2) });
  run.embedder.hold = true;
  run.edit(A, 'Bleibt hängen, länger als vorher.');
  const timers = run.timers.pendingCount;
  const controller = new AbortController();
  let handlers = 0;
  const signal = {
    get aborted() { return controller.signal.aborted; },
    addEventListener(type, listener, options) { handlers++; controller.signal.addEventListener(type, listener, options); },
    removeEventListener(type, listener) { handlers--; controller.signal.removeEventListener(type, listener); },
  };
  const settled = run.settleOf([A], { signal, timeoutMs: 5000 });
  const failed = rejection(settled);
  await settle();
  assert.equal(handlers, 1);
  assert.deepEqual(run.listeners, { changes: 1, status: 1 });
  controller.abort();
  assert.equal((await failed).code, 'aborted');
  assert.equal(handlers, 0);
  assert.deepEqual(run.listeners, { changes: 0, status: 0 });
  run.embedder.hold = false;
  run.embedder.release();
  await settle();
  // the settle timer is gone: only the sync's own timers may remain
  await run.advance(0);
  assert.ok(run.timers.pendingCount <= timers + 1);
});

test('dispose rejects a waiting settle with not-ready, unloaded, and leaves nothing', async () => {
  const run = await started({ files: notes(2) });
  run.embedder.hold = true;
  run.edit(A, 'Bleibt hängen, länger als vorher.');
  const failed = rejection(run.settleOf([A], { timeoutMs: 5000 }));
  await settle();
  assert.deepEqual(run.listeners, { changes: 1, status: 1 });
  const pending = run.timers.pendingCount;
  run.service.dispose();
  const error = await failed;
  assert.deepEqual([error.code, error.reason], ['not-ready', 'unloaded']);
  assert.deepEqual(run.listeners, { changes: 0, status: 0 });
  assert.equal(run.timers.pendingCount, pending - 1, 'the settle timer is cleared');
  const later = await rejection(run.settleOf([A]));
  assert.deepEqual([later.code, later.reason], ['not-ready', 'unloaded']);
});

test('no timer or listener is left after a settle, a timeout, an abort or a dispose', async () => {
  const run = await started({ files: notes(2) });
  const base = run.timers.pendingCount;
  run.edit(A, 'Eins, länger als vorher.');
  const settled = run.settleOf([A]);
  await run.advance(0);
  await settled;
  assert.deepEqual(run.listeners, { changes: 0, status: 0 });
  assert.equal(run.timers.pendingCount, base);
  run.embedder.hold = true;
  run.edit(B, 'Zwei, länger als vorher.');
  const timedOut = run.settleOf([B], { timeoutMs: 300 });
  await run.advance(300);
  await timedOut;
  assert.deepEqual(run.listeners, { changes: 0, status: 0 });
  run.embedder.hold = false;
  run.embedder.release();
  await settle();
});

// --- runs that do not finish -------------------------------------------------------------------------

test('a hand build that is running holds the hurried sync back; settle waits for it within the timeout', async () => {
  const run = await started({ files: { 'a.md': 'a' } });
  run.embedder.hold = true;
  run.put('a.md', 'Alpha neu, länger als vorher.');
  const build = run.index.build();
  await settle();
  let done = null;
  const settled = run.settleOf(['a.md'], { timeoutMs: 5000 }).then((result) => { done = result; });
  await run.advance(0);
  await settle();
  run.embedder.hold = false;
  run.embedder.release();
  await build;
  await run.advance(0);
  await settled;
  assert.deepEqual([done.settled, done.pending], [true, []]);
});

test('a run the user cancels leaves the note pending until the timeout', async () => {
  const run = await started({ files: notes(2) });
  run.embedder.hold = true;
  run.edit(A, sectioned(100));
  const settled = run.settleOf([A], { timeoutMs: 1000 });
  await run.advance(0);
  await settle();
  run.index.stop('user');
  run.embedder.hold = false;
  run.embedder.release();
  await settle();
  await run.advance(1000);
  const result = await settled;
  assert.deepEqual([result.settled, result.pending, result.timedOut], [false, [A], true]);
});
