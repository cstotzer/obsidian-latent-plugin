// IdbModelStore over fake-indexeddb: write and commit, isComplete, discard and release, partial
// records (atomic parts, continued by the next beginWrite), the upgrade from version 1, usage,
// remove, a missing chunk counting as incomplete, the read side assembling chunks in order, a
// second commit doing nothing, and the persistence log point.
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

test('discard deletes what was staged', async () => {
  const store = new IdbModelStore();
  const writer = await store.beginWrite(file);
  await writer.append(buf(1, 2));
  await writer.discard();
  const db = await indexedDB.databases();
  assert.ok(db.some((d) => d.name === DATABASE_NAME));
  assert.equal(await store.isComplete(file), false);
  // The same file can be written again from the start.
  await writeAll(store, file, [buf(9)]);
  assert.deepEqual(await bytesOf(await store.read(file.sha256)), [9]);
});

test('an interrupted write leaves a partial that the next beginWrite continues', async () => {
  const first = new IdbModelStore();
  const interrupted = await first.beginWrite(file);
  await interrupted.append(buf(1, 1, 1));
  await interrupted.append(buf(2, 2));
  await first.close(); // Obsidian closed mid-download
  const second = new IdbModelStore();
  assert.equal(await second.isComplete(file), false, 'a partial is not a complete file');
  const resumed = await second.beginWrite(file);
  assert.deepEqual(resumed.stored, { chunks: 2, bytes: 5 });
  await resumed.append(buf(3));
  await resumed.commit();
  assert.deepEqual(await bytesOf(await second.read(file.sha256)), [1, 1, 1, 2, 2, 3]);
});

test('a record with a missing chunk counts as incomplete and is removed', async () => {
  const store = new IdbModelStore();
  await writeAll(store, file, [buf(1), buf(2), buf(3)]);
  const raw = await new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 2);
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
    const db = await new Promise((resolve) => { const r = indexedDB.open(DATABASE_NAME, 2); r.onsuccess = () => resolve(r.result); });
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

test('discard after another window completed the same file keeps the complete file', async () => {
  const store = new IdbModelStore();
  const late = await store.beginWrite(file);
  await writeAll(new IdbModelStore(), file, [buf(5, 6)]);
  await late.discard();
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

// --- model-download: partials, release, usage, the upgrade from version 1 ---------------------------

/** A version 1 database as the earlier plugin wrote it: `files` and `chunks` only. */
async function writeVersion1({ complete, orphans }) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('files');
      request.result.createObjectStore('chunks');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['files', 'chunks'], 'readwrite');
    tx.objectStore('files').put({ sha256: complete.sha256, size: complete.size, chunkCount: 1, path: complete.path, completedAt: 1 }, complete.sha256);
    tx.objectStore('chunks').put(new Blob([new Uint8Array([1, 2, 3])]), [complete.sha256, 0]);
    for (const [index, chunk] of orphans.chunks.entries()) tx.objectStore('chunks').put(new Blob([chunk]), [orphans.file.sha256, index]);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

test('a version 1 database is upgraded: the complete file stays, orphaned chunks go with the next beginWrite', async () => {
  await writeVersion1({ complete: file, orphans: { file: other, chunks: [new Uint8Array([9, 9]), new Uint8Array([8])] } });
  const { log, entries } = recordingLog();
  const store = new IdbModelStore({ log });
  assert.equal(await store.isComplete(file), true, 'the file written before the upgrade is still complete');
  assert.deepEqual(await bytesOf(await store.read(file.sha256)), [1, 2, 3]);
  assert.deepEqual(entries.filter((e) => e.message === 'Model cache upgraded'), [{ level: 'info', message: 'Model cache upgraded', details: [{ from: 1, to: 2 }] }]);
  // The orphans have no partial record: beginWrite deletes them and starts at zero.
  const writer = await store.beginWrite(other);
  assert.deepEqual(writer.stored, { chunks: 0, bytes: 0 });
  await writer.append(buf(7));
  await writer.commit();
  assert.deepEqual(await bytesOf(await store.read(other.sha256)), [7], 'no orphan chunk is left in the new file');
});

test('a new database is created without an upgrade line', async () => {
  const { log, entries } = recordingLog();
  const store = new IdbModelStore({ log });
  await store.isComplete(file);
  assert.deepEqual(entries, []);
});

test('a write released after two parts is continued by a new store: stored, readStoredChunk', async () => {
  const first = new IdbModelStore();
  const writer = await first.beginWrite(file);
  assert.deepEqual(writer.stored, { chunks: 0, bytes: 0 });
  await writer.append(buf(1, 2, 3));
  await writer.append(buf(4, 5));
  await writer.release();
  await first.close();
  const second = new IdbModelStore();
  const resumed = await second.beginWrite(file);
  assert.deepEqual(resumed.stored, { chunks: 2, bytes: 5 });
  assert.deepEqual([...new Uint8Array(await resumed.readStoredChunk(0))], [1, 2, 3]);
  assert.deepEqual([...new Uint8Array(await resumed.readStoredChunk(1))], [4, 5]);
  await assert.rejects(resumed.readStoredChunk(2), /missing/);
  await resumed.append(buf(6));
  await resumed.commit();
  assert.deepEqual(await bytesOf(await second.read(file.sha256)), [1, 2, 3, 4, 5, 6]);
});

test('discard removes the parts and the partial record: the next write starts at zero', async () => {
  const store = new IdbModelStore();
  const writer = await store.beginWrite(file);
  await writer.append(buf(1, 2));
  await writer.discard();
  assert.deepEqual((await store.beginWrite(file)).stored, { chunks: 0, bytes: 0 });
  assert.deepEqual(await store.usage([file]), { complete: 0, partial: 0 });
  // The same writer can go on from zero after a discard.
  await writer.append(buf(9));
  assert.deepEqual((await store.beginWrite(file)).stored, { chunks: 1, bytes: 1 });
});

test('commit removes the partial record', async () => {
  const store = new IdbModelStore();
  const writer = await store.beginWrite(file);
  await writer.append(buf(1, 2));
  assert.deepEqual(await store.usage([file]), { complete: 0, partial: 2 });
  await writer.commit();
  assert.deepEqual(await store.usage([file]), { complete: file.size, partial: 0 });
  assert.deepEqual((await store.beginWrite(file)).stored, { chunks: 0, bytes: 0 }, 'no partial record is left');
});

test('usage: complete files by their size, partial files by the bytes stored, others zero', async () => {
  const store = new IdbModelStore();
  await writeAll(store, file, [buf(1)]);
  const partial = await store.beginWrite(other);
  await partial.append(buf(1, 2, 3, 4));
  const third = { ...file, id: 'cfg', sha256: 'c'.repeat(64) };
  assert.deepEqual(await store.usage([file, other, third]), { complete: file.size, partial: 4 });
  assert.deepEqual(await store.usage([]), { complete: 0, partial: 0 });
});

test('remove also deletes a partial file', async () => {
  const store = new IdbModelStore();
  const writer = await store.beginWrite(file);
  await writer.append(buf(1, 2));
  await writer.release();
  await store.remove(file);
  assert.deepEqual(await store.usage([file]), { complete: 0, partial: 0 });
  assert.deepEqual((await store.beginWrite(file)).stored, { chunks: 0, bytes: 0 });
});

test('an append that fails leaves the partial record as it was', async () => {
  const store = new IdbModelStore();
  const writer = await store.beginWrite(file);
  await writer.append(buf(1, 2));
  await assert.rejects(writer.append({ byteLength: 1, [Symbol.toPrimitive]() { throw new Error('x'); } }));
  const resumed = await new IdbModelStore().beginWrite(file);
  assert.deepEqual(resumed.stored, { chunks: 1, bytes: 2 }, 'the failed part left no trace in the partial record');
});

test('append recreates a partial record that remove deleted under its feet', async () => {
  const store = new IdbModelStore();
  const writer = await store.beginWrite(file);
  await writer.append(buf(1, 2));
  await store.remove(file); // another window removed the model
  await writer.append(buf(3));
  assert.deepEqual((await store.beginWrite(file)).stored, { chunks: 2, bytes: 3 });
});
