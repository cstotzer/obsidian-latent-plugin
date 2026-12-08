// "Notes changed" (public-api design D7): the paths of notes put into, removed from or moved in the
// keyword index or the section store, sorted and without duplicates, once per run, sync, batch of
// removals and moves, and at each intermediate save of a long run.
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { setup, disk, notes, settle } = require('./helpers/index-setup.cjs');

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

/** A setup whose change events are recorded; `forget` drops what was heard so far. */
function listen(options) {
  const made = setup(options);
  const heard = [];
  made.index.subscribeChanges((paths) => heard.push([...paths]));
  return { ...made, heard, forget: () => heard.splice(0) };
}
async function built(options) {
  const made = listen(options);
  await made.index.build();
  made.forget();
  return made;
}
const NOTHING = new Map();

test('a build names every note once, sorted', async () => {
  const { index, heard } = listen({ files: notes(3) });
  await index.build();
  assert.deepEqual(heard, [['N/00.md', 'N/01.md', 'N/02.md']]);
});

test('a sync of one edited note names it once', async () => {
  const { index, files, heard } = await built({ files: notes(3) });
  files['N/01.md'] = 'Ein ganz neuer Satz.';
  await index.sync(['N/01.md']);
  assert.deepEqual(heard, [['N/01.md']]);
});

test('a run with nothing changed emits nothing', async () => {
  const { index, heard } = await built({ files: notes(3) });
  await index.build();
  await index.reconcile('interval');
  await index.applyChanges({ paths: ['N/00.md'], renames: NOTHING });
  assert.deepEqual(heard, []);
});

test('a long run emits at each intermediate save', async () => {
  const made = listen({ files: notes(3) });
  made.clock.step = 6_000; // every stored note is older than the save interval
  await made.index.build();
  assert.ok(made.heard.length > 1, `${made.heard.length} events`);
  assert.deepEqual([...new Set(made.heard.flat())].sort(), ['N/00.md', 'N/01.md', 'N/02.md']);
});

test('a rename names both paths', async () => {
  const { index, files, vault, heard } = await built({ files: notes(2) });
  files['M/00.md'] = files['N/00.md'];
  delete files['N/00.md'];
  vault.notes.find((note) => note.path === 'N/00.md').path = 'M/00.md';
  await index.applyChanges({ paths: ['M/00.md'], renames: new Map([['M/00.md', 'N/00.md']]) });
  assert.deepEqual(heard, [['M/00.md', 'N/00.md']]);
});

test('a delete names the note', async () => {
  const { index, files, heard } = await built({ files: notes(2) });
  delete files['N/00.md'];
  await index.applyChanges({ paths: ['N/00.md'], renames: NOTHING });
  assert.deepEqual(heard, [['N/00.md']]);
});

test('a scope change that removes notes names them', async () => {
  const { exclude, heard } = await built({ files: { ...notes(2), ...notes(1, 'M') } });
  await exclude('folder: N');
  await settle();
  assert.deepEqual(heard, [['N/00.md', 'N/01.md']]);
});

test('a keyword-only run (device off) names what it put', async () => {
  const { index, heard, embedder } = listen({ files: notes(2) });
  await index.reconcile('device-off', false);
  assert.equal(embedder.loads, 0);
  assert.deepEqual(heard, [['N/00.md', 'N/01.md']]);
});

test('a note only the keyword index holds is named when it goes', async () => {
  const { index, files, heard, forget } = listen({ files: notes(2) });
  await index.reconcile('device-off', false);
  forget();
  delete files['N/00.md'];
  await index.applyChanges({ paths: ['N/00.md'], renames: NOTHING });
  assert.deepEqual(heard, [['N/00.md']]);
});

test('a cancelled and a failed run name what they changed', async () => {
  const cancelled = listen({ files: notes(40) });
  cancelled.embedder.hold = true;
  const done = cancelled.index.build();
  await settle();
  cancelled.index.cancel();
  cancelled.embedder.hold = false;
  cancelled.embedder.release();
  assert.equal((await done).outcome, 'cancelled');
  assert.ok(cancelled.heard.flat().length > 0);

  globalThis.indexedDB = new IDBFactory();
  const failed = listen({ files: notes(2) });
  failed.embedder.loadError = new Error('no');
  assert.equal((await failed.index.build()).outcome, 'failed');
  assert.deepEqual(failed.heard, [['N/00.md', 'N/01.md']]);
});

test('notes the load removes are named, and so are the vectors a delete removes', async () => {
  const device = disk();
  const first = await built({ files: notes(2), device });
  await settle();
  first.index.dispose();
  const files = notes(2);
  delete files['N/00.md'];
  const second = listen({ files, device });
  await second.index.load();
  assert.deepEqual(second.heard, [['N/00.md']]);
  second.forget();
  await second.index.deleteIndex();
  assert.deepEqual(second.heard, [['N/01.md']]);
});

test('the listener can be removed, and nothing is emitted after dispose', async () => {
  const { index, files, heard } = await built({ files: notes(2) });
  const other = [];
  const stop = index.subscribeChanges((paths) => other.push(paths));
  stop();
  delete files['N/00.md'];
  await index.applyChanges({ paths: ['N/00.md'], renames: NOTHING });
  assert.deepEqual(other, []);
  assert.equal(heard.length, 1);
  index.dispose();
  delete files['N/01.md'];
  await index.applyChanges({ paths: ['N/01.md'], renames: NOTHING });
  assert.equal(heard.length, 1);
});
