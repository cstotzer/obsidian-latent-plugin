// VaultIndex.holdsAsNow (index-settle design Q1): whether a note is indexed as it is now, by its
// file stamp: the keyword index's and, where this device embeds, the stored index's too.
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { setup, notes } = require('./helpers/index-setup.cjs');

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

const A = 'N/00.md';

async function built(files = notes(2)) {
  const run = setup({ files });
  await run.index.build();
  return run;
}

test('a note that has not changed is held as it is now, with and without vectors', async () => {
  const { index } = await built();
  assert.equal(index.holdsAsNow(A, false), true);
  assert.equal(index.holdsAsNow(A, true), true);
});

test('a note whose stamp changed is behind in the keyword index, whatever the vectors say', async () => {
  const { index, reader } = await built();
  reader.stamps.set(A, { mtime: 5000, size: 99 });
  assert.equal(index.holdsAsNow(A, false), false);
  assert.equal(index.holdsAsNow(A, true), false);
});

test('a note whose vectors are stale but whose keywords are current counts only without vectors', async () => {
  const { index, reader, keywords } = await built();
  reader.stamps.set(A, { mtime: 5000, size: 99 });
  keywords.held.get(A).stamp = { mtime: 5000, size: 99 };
  assert.equal(index.holdsAsNow(A, false), true);
  assert.equal(index.holdsAsNow(A, true), false);
});

test('a note the stored index lacks but the keyword index holds counts only without vectors', async () => {
  const { index, store } = await built();
  store.removeNote(A);
  assert.equal(index.holdsAsNow(A, false), true);
  assert.equal(index.holdsAsNow(A, true), false);
});

test('a note that is new is not held', async () => {
  const run = await built();
  run.files['N/new.md'] = 'Neu.';
  assert.equal(run.index.holdsAsNow('N/new.md', false), false);
  assert.equal(run.index.holdsAsNow('N/new.md', true), false);
});

test('a gone note counts once neither index holds it', async () => {
  const run = await built();
  delete run.files[A];
  assert.equal(run.index.holdsAsNow(A, false), false, 'still held');
  assert.equal(run.index.holdsAsNow(A, true), false, 'still held');
  await run.index.applyChanges({ paths: [A], renames: new Map() });
  assert.equal(run.index.holdsAsNow(A, false), true);
  assert.equal(run.index.holdsAsNow(A, true), true);
});

test('a gone note held by one index only is still behind', async () => {
  const run = await built();
  delete run.files[A];
  run.keywords.remove(A);
  assert.equal(run.index.holdsAsNow(A, true), false, 'the stored index still holds it');
  run.store.removeNote(A);
  assert.equal(run.index.holdsAsNow(A, true), true);
});

test('a path that never was a note counts as held (nothing to wait for)', async () => {
  const { index } = await built();
  assert.equal(index.holdsAsNow('Nowhere/y.md', true), true);
});

test('a note stored with no section is held by its stamp', async () => {
  const { index } = await built({ 'E/empty.md': '' });
  assert.equal(index.holdsAsNow('E/empty.md', true), true);
  assert.equal(index.holdsAsNow('E/empty.md', false), true);
});

test('holdsAsNow reads no note text', async () => {
  const { index, reader } = await built();
  reader.reads.length = 0;
  index.holdsAsNow(A, true);
  assert.deepEqual(reader.reads, []);
});
