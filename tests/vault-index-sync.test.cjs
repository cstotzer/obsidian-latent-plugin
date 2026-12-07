// Run kinds, the run queue, the notice flag and their log points (vault-index spec; index-sync
// design D2, D9, D10, D13), and removals and moves that do not wait for a run (D4, D5).
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { setup, notes, sectioned, settle } = require('./helpers/index-setup.cjs');

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

const running = (index) => index.status().running;
const hold = (embedder) => { embedder.hold = true; };
const letGo = async (embedder) => { embedder.hold = false; embedder.release(); await settle(); };

// --- run kinds ---------------------------------------------------------------------------------

test('running tells kind, reason and notice while indexing, and is gone after', async () => {
  const { index, embedder } = setup({ files: notes(2) });
  hold(embedder);
  const done = index.reconcile('load');
  await settle();
  assert.deepEqual(running(index), { kind: 'reconcile', reason: 'load', notice: true });
  await letGo(embedder);
  await done;
  assert.equal(running(index), undefined);
  assert.equal(index.status().lastRun.reason, 'load');
});

test('build() is a reconcile by hand', async () => {
  const { index, embedder } = setup({ files: notes(2) });
  hold(embedder);
  const done = index.build();
  await settle();
  assert.deepEqual(running(index), { kind: 'reconcile', reason: 'user', notice: true });
  assert.equal(index.isHandBuild(), true);
  await letGo(embedder);
  await done;
  assert.equal(index.isHandBuild(), false);
  assert.equal(index.status().lastRun.reason, 'user');
});

test('sync reads only its paths, removes nothing else, waits for no metadata and leaves lastRun', async () => {
  const { index, embedder, reader, files, vault, store } = setup({ files: notes(3) });
  await index.build();
  const lastRun = index.status().lastRun;
  files['N/01.md'] = 'Neuer Satz.';
  vault.notes.splice(0, 1); // gone, but a sync does not look for gone notes
  reader.ready = false; // a build would wait for the metadata
  reader.reads.length = 0;
  hold(embedder);
  const done = index.sync(['N/01.md']);
  await settle();
  assert.deepEqual(running(index), { kind: 'sync', reason: 'events', notice: false });
  assert.deepEqual(index.status().progress, { done: 0, total: 1 });
  assert.equal(index.isHandBuild(), false);
  await letGo(embedder);
  assert.deepEqual(await done, { outcome: 'finished' });
  assert.deepEqual(reader.reads, ['N/01.md']);
  assert.equal(store.paths().length, 3);
  assert.equal(index.status().lastRun, lastRun);
  assert.equal(index.status().state, 'ready');
});

test('a sync into an empty index leaves idle when nothing is stored', async () => {
  const { index } = setup({ files: {} });
  await index.sync(['weg.md']);
  assert.equal(index.status().state, 'idle');
  assert.equal(index.status().lastRun, undefined);
});

test('a failed sync sets the error, and the next successful run clears it', async () => {
  const { index, embedder, files, line } = setup({ files: notes(1) });
  await index.build();
  files['N/00.md'] = 'Anders.';
  embedder.loadError = new Error('no memory');
  assert.deepEqual(await index.sync(['N/00.md']), { outcome: 'failed' });
  assert.equal(index.status().state, 'error');
  assert.equal(index.status().error.code, 'model-load-failed');
  assert.equal(line('Index build failed', 'error').details[0].reason, 'events');
  embedder.loadError = null;
  await index.sync(['N/00.md']);
  assert.equal(index.status().error, undefined);
});

// --- join and queue ------------------------------------------------------------------------------

test('a reconcile joins a running reconcile', async () => {
  const { index, embedder } = setup({ files: notes(2) });
  hold(embedder);
  const first = index.reconcile('load');
  assert.equal(index.reconcile('interval'), first);
  await settle();
  await letGo(embedder);
  await first;
  assert.equal(embedder.batches.length, 1);
});

test('Build twice joins the running build by hand', () => {
  const { index } = setup({ files: notes(2) });
  assert.equal(index.build(), index.build());
});

test('Build while an automatic reconcile runs joins it and turns it into a build by hand with its notice', async () => {
  const { index, reader, embedder } = setup({ files: notes(2) });
  await index.build();
  reader.stamps.set('N/00.md', { mtime: 2, size: 2 });
  reader.ready = false;
  const auto = index.reconcile('interval');
  await settle();
  assert.deepEqual(running(index), { kind: 'reconcile', reason: 'interval', notice: false });
  assert.equal(index.build(), auto);
  assert.deepEqual(running(index), { kind: 'reconcile', reason: 'user', notice: true });
  reader.resolve();
  await auto;
  assert.equal(index.status().lastRun.reason, 'user');
  assert.equal(embedder.batches.length, 1);
});

test('a reconcile asked for during a sync is queued and resolves at its own end', async () => {
  const { index, embedder, files, reader } = setup({ files: notes(2) });
  await index.build();
  files['N/00.md'] = 'Das ist neu.';
  hold(embedder);
  const sync = index.sync(['N/00.md']);
  await settle();
  let ended = false;
  const queued = index.build().then((result) => { ended = true; return result; });
  assert.equal(index.isHandBuild(), false, 'queued, not running');
  await settle();
  assert.equal(ended, false);
  reader.stamps.set('N/01.md', { mtime: 9, size: 9 });
  reader.reads.length = 0;
  await letGo(embedder);
  await sync;
  assert.deepEqual(await queued, { outcome: 'finished' });
  assert.equal(reader.reads.includes('N/01.md'), true);
  assert.equal(index.status().lastRun.reason, 'user');
});

test('paths asked for during a run are synced after it, as one sync', async () => {
  const { index, embedder, files, reader, all } = setup({ files: notes(3) });
  hold(embedder);
  const first = index.build();
  await settle();
  files['N/00.md'] = 'A ist ganz neu.';
  files['N/01.md'] = 'B ist ganz neu.';
  const a = index.sync(['N/00.md']);
  const b = index.sync(['N/01.md']);
  reader.reads.length = 0;
  await letGo(embedder);
  await Promise.all([first, a, b]);
  assert.deepEqual(reader.reads, ['N/00.md', 'N/01.md']);
  assert.equal(all('Index sync').length, 1);
});

test('a queued reconcile runs first and drops the paths queued before it; later paths follow it', async () => {
  const { index, embedder, files, all } = setup({ files: notes(3) });
  await index.build();
  files['N/00.md'] = 'Eins, ganz neu.';
  hold(embedder);
  const first = index.sync(['N/00.md']);
  await settle();
  const early = index.sync(['N/01.md']);
  const reconcile = index.reconcile('interval');
  files['N/02.md'] = 'Drei neu.';
  await letGo(embedder);
  await Promise.all([first, early, reconcile]);
  assert.equal(all('Index sync').length, 1, 'the early path was left to the reconcile');
  // Paths asked for while the queued reconcile runs are synced after it.
  files['N/00.md'] = 'Eins wieder neu.';
  hold(embedder);
  const next = index.reconcile('interval');
  await settle();
  const later = index.sync(['N/01.md']);
  await letGo(embedder);
  await Promise.all([next, later]);
  assert.equal(all('Index sync').length, 2);
});

test('Cancel stops a run that started on its own after its batch, keeps the notes, drops the queue and starts nothing', async () => {
  const { index, embedder, store, reader } = setup({ files: { 'a.md': sectioned(10), 'b.md': sectioned(10), 'c.md': 'c' } });
  hold(embedder);
  const auto = index.reconcile('load');
  await settle();
  const queued = index.sync(['c.md']);
  index.cancel();
  await letGo(embedder);
  assert.deepEqual(await auto, { outcome: 'cancelled' });
  assert.deepEqual(await queued, { outcome: 'cancelled' });
  assert.deepEqual(store.paths(), ['a.md']);
  assert.equal(index.isBuilding(), false);
  assert.equal(embedder.batches.length, 1);
  reader.reads.length = 0;
  await index.sync(['b.md']);
  assert.deepEqual(reader.reads, ['b.md'], 'the next change is synced as usual');
});

test('a reconcile asked for while a stopped reconcile still ends is run after it, not joined', async () => {
  const { index, embedder, all } = setup({ files: { 'a.md': sectioned(20) } });
  hold(embedder);
  const first = index.reconcile('load');
  await settle();
  index.stop('scope-change');
  const next = index.reconcile('scope-change');
  assert.notEqual(next, first);
  await letGo(embedder);
  assert.deepEqual(await first, { outcome: 'cancelled' });
  assert.deepEqual(await next, { outcome: 'finished' });
  assert.equal(all('Index build started').length, 2);
});

test('device-off stops a run on its own and what it queued, but no build by hand', async () => {
  const hand = setup({ files: notes(2) });
  hold(hand.embedder);
  const build = hand.index.build();
  await settle();
  hand.index.stop('device-off');
  await letGo(hand.embedder);
  assert.deepEqual(await build, { outcome: 'finished' });

  const auto = setup({ files: notes(2) });
  hold(auto.embedder);
  const run = auto.index.reconcile('load');
  await settle();
  const queued = auto.index.sync(['N/00.md']);
  auto.index.stop('device-off');
  await letGo(auto.embedder);
  assert.deepEqual(await run, { outcome: 'cancelled' });
  assert.deepEqual(await queued, { outcome: 'cancelled' });
  assert.equal(auto.index.status().lastRun.by, 'device-off');
});

test('pause stops a build by hand too and drops the queue', async () => {
  const { index, embedder } = setup({ files: notes(2) });
  hold(embedder);
  const build = index.build();
  await settle();
  index.stop('pause');
  await letGo(embedder);
  assert.deepEqual(await build, { outcome: 'cancelled' });
  assert.equal(index.status().lastRun.by, 'pause');
});

test('dispose resolves what is queued', async () => {
  const { index, embedder } = setup({ files: notes(2) });
  hold(embedder);
  void index.build();
  await settle();
  const queued = index.sync(['N/00.md']);
  index.dispose();
  assert.deepEqual(await queued, { outcome: 'cancelled' });
});

// --- the notice ----------------------------------------------------------------------------------

test('the first run on its own into an empty index with notes in scope gets a notice, only once', async () => {
  const { index, embedder, statuses, files } = setup({ files: notes(2) });
  embedder.loadError = new Error('no memory');
  await index.reconcile('load');
  const notices = () => statuses.filter((status) => status.running?.notice).length;
  assert.ok(notices() > 0);
  const given = notices();
  await index.reconcile('interval');
  assert.equal(notices(), given, 'the failed first one used it');
  files['N/00.md'] = 'x';
  await index.sync(['N/00.md']);
  assert.equal(notices(), given);
  embedder.loadError = null;
  await index.build();
  assert.ok(notices() > given, 'a build by hand always has its notice');
});

test('no notice for a run on its own into an index that holds notes, or with nothing in scope', async () => {
  const held = setup({ files: notes(2) });
  await held.index.build();
  held.statuses.length = 0;
  await held.index.reconcile('interval');
  assert.equal(held.statuses.some((status) => status.running?.notice), false);

  const empty = setup({ files: { 'Privat/a.md': 'a' }, excludeRules: 'folder: Privat' });
  await empty.index.reconcile('load');
  assert.equal(empty.statuses.some((status) => status.running?.notice), false);
});

// --- logging ---------------------------------------------------------------------------------------

test('a reconcile on its own logs its start at info; its end at info when it changed something, else at debug', async () => {
  const { index, line, all, entries } = setup({ files: notes(2) });
  await index.reconcile('load');
  assert.equal(line('Index build started', 'info').details[0].reason, 'load');
  assert.equal(line('Index build started').details[0].inScope, 2);
  const [finished] = all('Index build finished');
  assert.equal(finished.level, 'info');
  assert.deepEqual([finished.details[0].reason, finished.details[0].removed, finished.details[0].moved], ['load', 0, 0]);
  entries.length = 0;
  await index.reconcile('interval');
  assert.equal(line('Index build finished').level, 'debug');
  assert.equal(line('Index build started').level, 'info');
});

test('a build by hand that changed nothing still ends at info', async () => {
  const { index, entries, line } = setup({ files: notes(2) });
  await index.build();
  entries.length = 0;
  await index.build();
  assert.equal(line('Index build finished').level, 'info');
});

test('a sync logs one debug line with counts and nothing at info', async () => {
  const { index, files, entries, line } = setup({ files: { 'a.md': sectioned(3), 'b.md': 'b' } });
  await index.build();
  entries.length = 0;
  files['a.md'] = `${sectioned(3)}\n\nMehr.`;
  await index.sync(['a.md']);
  assert.deepEqual(entries.filter((e) => e.level === 'info'), []);
  const { ms, ...details } = line('Index sync', 'debug').details[0];
  assert.equal(typeof ms, 'number');
  assert.deepEqual(details, { notes: 1, read: 1, sections: 1, reused: 2, removed: 0, moved: 0, failed: 0 });
});

test('a refused run on its own is a debug line only', async () => {
  const { index, entries, line } = setup({ files: notes(2), ready: false });
  assert.deepEqual(await index.reconcile('load'), { outcome: 'refused', reason: 'model-missing' });
  assert.deepEqual(line('Automatic index run refused', 'debug').details, [{ reason: 'load', refusal: 'model-missing' }]);
  assert.deepEqual(entries.filter((e) => e.level === 'info'), []);
});
