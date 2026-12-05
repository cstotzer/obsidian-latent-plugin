// IdbModelStore over fake-indexeddb: write and commit, isComplete, abort, an interrupted write
// cleaned by the next beginWrite, a missing chunk counting as incomplete, the read side assembling
// chunks in order, a second commit doing nothing, and the persistence log point.
const test = require('node:test');
const assert = require('node:assert/strict');
require('fake-indexeddb/auto'); // the IndexedDB globals idb needs
const { IDBFactory } = require('fake-indexeddb');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');

const { IdbModelStore, DATABASE_NAME } = loadSource('adapters/embedding/idb-model-store.ts');

const file = { id: 'model', path: 'onnx/model.onnx', size: 9, sha256: 'a'.repeat(64), urls: ['https://x.example/m'] };
const other = { ...file, id: 'tok', sha256: 'b'.repeat(64) };
const buf = (...values) => new Uint8Array(values).buffer;
const bytesOf = async (blob) => [...new Uint8Array(await blob.arrayBuffer())];

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

async function writeAll(store, f, chunks) {
  const writer = await store.beginWrite(f);
  for (const chunk of chunks) await writer.append(chunk);
  await writer.commit();
}

test('a write is complete only after commit', async () => {
  const store = new IdbModelStore();
  assert.equal(await store.isComplete(file), false);
  const writer = await store.beginWrite(file);
  await writer.append(buf(1, 2, 3));
  assert.equal(await store.isComplete(file), false, 'staged chunks do not count');
  await writer.commit();
  assert.equal(await store.isComplete(file), true);
});

test('the read side returns the chunks in order as one Blob', async () => {
  const store = new IdbModelStore();
  await writeAll(store, file, [buf(1, 2, 3), buf(4, 5, 6), buf(7, 8, 9)]);
  assert.deepEqual(await bytesOf(await store.read(file.sha256)), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(await store.read(other.sha256), undefined);
});

test('the read side returns nothing for a file that is not complete', async () => {
  const store = new IdbModelStore();
  const writer = await store.beginWrite(file);
  await writer.append(buf(1));
  assert.equal(await store.read(file.sha256), undefined);
});

test('abort deletes what was staged', async () => {
  const store = new IdbModelStore();
  const writer = await store.beginWrite(file);
  await writer.append(buf(1, 2));
  await writer.abort();
  const db = await indexedDB.databases();
  assert.ok(db.some((d) => d.name === DATABASE_NAME));
  assert.equal(await store.isComplete(file), false);
  // The same file can be written again from the start.
  await writeAll(store, file, [buf(9)]);
  assert.deepEqual(await bytesOf(await store.read(file.sha256)), [9]);
});

test('an interrupted write (no commit, no abort) is cleaned by the next beginWrite', async () => {
  const first = new IdbModelStore();
  const interrupted = await first.beginWrite(file);
  await interrupted.append(buf(1, 1, 1, 1, 1));
  await first.close(); // Obsidian closed mid-download
  const second = new IdbModelStore();
  assert.equal(await second.isComplete(file), false);
  await writeAll(second, file, [buf(7), buf(8)]);
  assert.deepEqual(await bytesOf(await second.read(file.sha256)), [7, 8], 'no leftover chunk from the interrupted write');
});

test('a record with a missing chunk counts as incomplete and is removed', async () => {
  const store = new IdbModelStore();
  await writeAll(store, file, [buf(1), buf(2), buf(3)]);
  const raw = await new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise((resolve, reject) => {
    const tx = raw.transaction('chunks', 'readwrite');
    tx.objectStore('chunks').delete([file.sha256, 1]);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  raw.close();
  assert.equal(await store.isComplete(file), false);
  assert.equal(await store.read(file.sha256), undefined, 'the record was removed with it');
  await writeAll(store, file, [buf(4)]);
  assert.equal(await store.isComplete(file), true);
});

test('a second commit of the same file does nothing', async () => {
  const store = new IdbModelStore({ now: (() => { let t = 0; return () => ++t; })() });
  const one = await store.beginWrite(file);
  await one.append(buf(1, 2));
  await one.commit();
  const raw = async () => {
    const db = await new Promise((resolve) => { const r = indexedDB.open(DATABASE_NAME, 1); r.onsuccess = () => resolve(r.result); });
    const record = await new Promise((resolve) => { const r = db.transaction('files').objectStore('files').get(file.sha256); r.onsuccess = () => resolve(r.result); });
    db.close();
    return record;
  };
  const before = await raw();
  // A second window writes the same bytes and commits: the record stays as it was.
  const two = await store.beginWrite(file);
  await two.append(buf(1, 2));
  await two.commit();
  assert.deepEqual(await raw(), before);
  assert.equal(await store.isComplete(file), true);
});

test('abort after another window completed the same file keeps the complete file', async () => {
  const store = new IdbModelStore();
  const late = await store.beginWrite(file);
  await writeAll(new IdbModelStore(), file, [buf(5, 6)]); // note: beginWrite clears chunks first, then writes anew
  await late.abort();
  assert.equal(await store.isComplete(file), true);
});

test('remove deletes the record and the chunks; other files are untouched', async () => {
  const store = new IdbModelStore();
  await writeAll(store, file, [buf(1)]);
  await writeAll(store, other, [buf(2)]);
  await store.remove(file);
  assert.equal(await store.isComplete(file), false);
  assert.equal(await store.isComplete(other), true);
});

test('persist logs granted, denied and unsupported', async () => {
  for (const [storage, expected] of [
    [{ persist: async () => true }, 'granted'],
    [{ persist: async () => false }, 'denied'],
    [{}, 'unsupported'],
    [undefined, 'unsupported'],
    [{ persist: async () => { throw new Error('nope'); } }, 'unsupported'],
  ]) {
    const { log, entries } = recordingLog();
    await new IdbModelStore({ log, storage }).persist();
    assert.deepEqual(entries, [{ level: 'info', message: 'Model cache persistence', details: [{ persisted: expected }] }]);
  }
});

test('entries are keyed by checksum: two files do not collide', async () => {
  const store = new IdbModelStore();
  await writeAll(store, file, [buf(1)]);
  await writeAll(store, other, [buf(2)]);
  assert.deepEqual(await bytesOf(await store.read(file.sha256)), [1]);
  assert.deepEqual(await bytesOf(await store.read(other.sha256)), [2]);
});
