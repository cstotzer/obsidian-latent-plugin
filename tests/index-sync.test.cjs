// IndexSync (vault-index spec; index-sync design D3, D6 to D9, D12, D13): the per-note debounce, the
// automatic starts, the reconcile timer, "Index on this device" and pause, over a real VaultIndex
// with fake-indexeddb, a fake event source, fake timers and a counting embedder.
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { syncSetup, fakeDevice, settle, SYNC_DELAY_MS, RECONCILE_INTERVAL_MS } = require('./helpers/sync-setup.cjs');
const { disk, notes, sectioned } = require('./helpers/index-setup.cjs');

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

/** A started, up-to-date index. */
async function started(options) {
  const run = syncSetup(options);
  await run.begin();
  return run;
}

// --- the delay (spec: "Changes are synced two seconds after the last change of a note") ------------

test('a note waits 2 s', () => {
  assert.equal(SYNC_DELAY_MS, 2000);
});

test('a burst of typing is one sync, 2 s after the last change, and nothing is read before', async () => {
  const run = await started({ files: { 'a.md': 'a' } });
  for (let i = 0; i < 10; i++) {
    run.edit('a.md', `Satz ${'x'.repeat(i + 2)}`);
    await run.advance(1000);
  }
  assert.deepEqual(run.reader.reads, []);
  await run.advance(999);
  assert.deepEqual(run.reader.reads, []);
  await run.advance(1);
  assert.deepEqual(run.reader.reads, ['a.md']);
  assert.equal(run.all('Index sync').length, 1);
});

test('two notes are each synced at their own 2 s', async () => {
  const run = await started({ files: { 'a.md': 'a', 'b.md': 'b' } });
  run.edit('a.md', 'Alpha neu');
  await run.advance(1500);
  run.edit('b.md', 'Beta neu');
  await run.advance(500);
  assert.deepEqual(run.reader.reads, ['a.md']);
  await run.advance(1500);
  assert.deepEqual(run.reader.reads, ['a.md', 'b.md']);
});

test('a storm of 1,000 paths keeps one timer pending and is one batch', async () => {
  const run = await started({ files: notes(1) });
  const before = run.timers.pendingCount;
  for (let i = 0; i < 1000; i++) run.events.deleted(`x/${i}.md`);
  assert.equal(run.timers.pendingCount, before + 1);
  await run.advance();
  assert.equal(run.all('Index sync due').length, 1);
  assert.equal(run.timers.pendingCount, before);
});

test('events before start are never seen', async () => {
  const run = syncSetup({ files: notes(1) });
  run.edit('N/00.md', 'Früh geändert');
  assert.equal(run.timers.pendingCount, 0);
  assert.equal(run.events.listenerCount(), 0);
});

test('an event during a run is synced after it', async () => {
  const run = syncSetup({ files: { 'a.md': sectioned(20) } });
  run.embedder.hold = true;
  await run.sync.start();
  void run.index.build();
  await settle();
  run.create('b.md', 'neu');
  await run.advance();
  assert.equal(run.store.hasNote('b.md'), false);
  run.embedder.hold = false;
  run.embedder.release();
  await settle();
  assert.deepEqual(run.store.paths().sort(), ['a.md', 'b.md']);
});

// --- following the vault (spec: "The index follows vault changes") ---------------------------------

test('an edited paragraph embeds that section only and reads no other note', async () => {
  const run = await started({ files: { 'a.md': sectioned(5), 'b.md': 'b' } });
  run.edit('a.md', sectioned(5).replace('Text 2.', 'Ganz anderer Text 2.'));
  await run.advance();
  assert.equal(run.embedder.texts().length, 1);
  assert.deepEqual(run.reader.reads, ['a.md']);
  assert.equal(run.store.sectionsOf('a.md').length, 5);
  assert.equal(run.line('Index sync').details[0].reused, 4);
});

test('a new note is in the index a few seconds later', async () => {
  const run = await started({ files: notes(1) });
  run.create('neu.md', 'Ein Absatz.');
  await run.advance();
  assert.equal(run.store.hasNote('neu.md'), true);
  assert.equal(run.index.status().notIndexed, 0);
});

test('a note skipped for stale metadata is read again at its changed event', async () => {
  const run = await started({ files: { 'a.md': '# H\n\nText.' } });
  run.reader.stale.add('a.md');
  run.edit('a.md', '# H\n\nGeänderter Text.');
  await run.advance();
  assert.equal(run.line('A note could not be indexed').details[0].kind, 'stale-metadata');
  run.reader.stale.delete('a.md');
  run.events.changed('a.md');
  await run.advance();
  assert.equal(run.embedder.texts().at(-1).includes('Geänderter Text.'), true);
});

test('the debounce firing is one debug line with counts', async () => {
  const run = await started({ files: notes(2) });
  run.edit('N/00.md', 'Ein anderer Satz.');
  run.events.changed('N/01.md'); // unchanged
  await run.advance();
  assert.deepEqual(run.line('Index sync due', 'debug').details, [{ notes: 2, reads: 1 }]);
});

// --- removals and moves (spec: "Removals and moves do not wait for a run") -------------------------

test('a note deleted with the model missing is removed', async () => {
  const run = await started({ files: notes(2) });
  run.model.change(false);
  run.remove('N/00.md');
  await run.advance();
  assert.deepEqual(run.store.paths(), ['N/01.md']);
});

// --- renames (spec: "A rename keeps unchanged vectors") --------------------------------------------

test('a folder move: 12 notes follow, nothing read or embedded', async () => {
  const run = await started({ files: notes(12, 'Projekte') });
  const loads = run.embedder.loads;
  for (const path of Object.keys(run.files).sort()) run.rename(path, `Archiv/${path}`);
  await run.advance();
  assert.equal(run.store.paths().length, 12);
  assert.ok(run.store.paths().every((path) => path.startsWith('Archiv/Projekte/')));
  assert.deepEqual([run.reader.reads, run.embedder.texts(), run.embedder.loads], [[], [], loads]);
  assert.equal(run.line('Index changes applied').details[0].moved, 12);
});

test('a folder rename plus per-file renames is no double work', async () => {
  const run = await started({ files: notes(3, 'P') });
  for (const path of Object.keys(run.files).sort()) {
    run.rename(path, `A/${path}`);
    run.events.renamed(path, `A/${path}`);
  }
  await run.advance();
  assert.deepEqual(run.store.paths().sort(), ['A/P/00.md', 'A/P/01.md', 'A/P/02.md']);
  assert.deepEqual(run.reader.reads, []);
});

test('a renamed file is embedded again under its new title only', async () => {
  const run = await started({ files: { 'Lakehouse.md': sectioned(3) } });
  run.rename('Lakehouse.md', 'Data Lakehouse.md');
  await run.advance();
  assert.deepEqual(run.store.paths(), ['Data Lakehouse.md']);
  assert.equal(run.embedder.texts().length, 3);
});

test('a chain of renames moves the note from its first path; renaming back does nothing', async () => {
  const run = await started({ files: { 'x/a.md': 'a' } });
  run.rename('x/a.md', 'y/a.md');
  await run.advance(500);
  run.rename('y/a.md', 'z/a.md');
  await run.advance();
  assert.deepEqual(run.store.paths(), ['z/a.md']);
  assert.deepEqual(run.reader.reads, []);
  run.rename('z/a.md', 'w/a.md');
  run.rename('w/a.md', 'z/a.md');
  await run.advance();
  assert.deepEqual(run.store.paths(), ['z/a.md']);
  assert.deepEqual(run.reader.reads, []);
});

test('a rename onto a path another rename just left behind removes what is gone', async () => {
  const run = await started({ files: { 'a.md': 'a', 'c.md': 'c' } });
  run.rename('a.md', 'b.md');
  run.remove('b.md');
  run.rename('c.md', 'b.md');
  await run.advance();
  assert.deepEqual(run.store.paths(), ['b.md']);
});

test('renamed out of scope and into scope', async () => {
  const run = await started({ files: { 'a.md': 'a', 'Privat/b.md': 'b' }, excludeRules: 'folder: Privat' });
  run.rename('a.md', 'Privat/a.md');
  run.rename('Privat/b.md', 'b.md');
  await run.advance();
  assert.deepEqual(run.store.paths(), ['b.md']);
  assert.deepEqual(run.reader.reads, ['b.md']);
});

// --- undecided notes (design D12) -------------------------------------------------------------------

test('a note undecided at load is decided when the metadata resolves, without a read', async () => {
  const device = disk();
  const files = { 'a.md': 'a', 'b.md': 'b' };
  const first = await started({ files: { ...files }, device });
  first.index.dispose();
  const run = syncSetup({ files, device, excludeRules: 'tag: #hr', unread: ['a.md', 'b.md'] });
  run.reader.ready = false;
  const start = run.sync.start();
  await settle();
  run.timers.advance(30_000);
  await start;
  await settle();
  run.reader.reads.length = 0;
  assert.deepEqual(run.store.paths().sort(), ['a.md', 'b.md']);
  delete run.note('a.md').unread;
  Object.assign(run.note('b.md'), { unread: false, tags: ['#hr'] });
  run.reader.resolve();
  await run.advance();
  assert.deepEqual(run.store.paths(), ['a.md']);
  assert.deepEqual(run.reader.reads, []);
});

test('dispose clears every timer and listener', async () => {
  const run = await started({ files: notes(2) });
  run.edit('N/00.md', 'Anders und länger.');
  run.sync.dispose();
  assert.equal(run.timers.pendingCount, 0);
  assert.equal(run.events.listenerCount(), 0);
  assert.equal(run.reader.listenerCount(), 0);
});
