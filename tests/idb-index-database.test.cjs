// IdbIndexDatabases over fake-indexeddb (index-store design D2, D3, D5; vault-index: "A save is all
// or nothing"): the two stores, one transaction per write with the manifest last, the failure
// mapping and its debug line, and `persist`.
require('fake-indexeddb/auto');
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { openDB } = require('idb');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');

const { IdbIndexDatabases } = loadSource('adapters/index-db/idb-index-database.ts');

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

const record = (bucket, path = 'Geheim/pfad.md', value = 0.25) => ({
  bucket,
  notes: path ? [{ path, mtime: 1, size: 2, sections: [{ headings: [], part: null, lines: [0, 0], hash: 'h' }] }] : [],
  vectors: new Float32Array(path ? [value] : []).buffer,
});
const manifest = (builtAt) => ({ format: 1, builtAt, buckets: [] });
const ok = (result) => {
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.value;
};

function databases(options = {}) {
  const { log, entries } = recordingLog();
  return { databases: new IdbIndexDatabases({ log, ...options }), entries };
}

/** An `open` whose transactions run `onPut(store name, transaction)` before each put. */
const wrappedOpen = (onPut) => async (name, version, callbacks) => {
  const db = await openDB(name, version, callbacks);
  return {
    get: (...args) => db.get(...args),
    close: () => db.close(),
    transaction: (...args) => {
      const transaction = db.transaction(...args);
      return {
        get done() { return transaction.done; },
        get error() { return transaction.error; },
        abort: () => transaction.abort(),
        objectStore: (storeName) => {
          const store = transaction.objectStore(storeName);
          return {
            clear: () => store.clear(),
            delete: (key) => store.delete(key),
            put: (value, key) => {
              const replaced = onPut(storeName, transaction);
              return replaced ?? store.put(value, key);
            },
          };
        },
      };
    },
  };
};

test('open creates the database latent-index-<id> with the stores manifest and buckets', async () => {
  const { databases: all } = databases();
  const database = ok(await all.open('abc'));
  assert.equal(ok(await database.readManifest()), null);
  database.close();
  const raw = await openDB('latent-index-abc');
  assert.equal(raw.version, 1);
  assert.deepEqual([...raw.objectStoreNames].sort(), ['buckets', 'manifest']);
  raw.close();
});

test('write then read round trip; a bucket without a record is null; an empty record is deleted', async () => {
  const database = ok(await databases().databases.open('a'));
  ok(await database.write({ buckets: [record(0), record(3, 'b.md', 0.5)], replaceAll: false, manifest: manifest('one') }));
  assert.deepEqual(ok(await database.readManifest()), manifest('one'));
  assert.deepEqual(ok(await database.readBucket(3)), record(3, 'b.md', 0.5));
  assert.equal(ok(await database.readBucket(1)), null);
  ok(await database.write({ buckets: [record(3, null)], replaceAll: false, manifest: manifest('two') }));
  assert.equal(ok(await database.readBucket(3)), null);
  assert.notEqual(ok(await database.readBucket(0)), null);
  database.close();
});

test('replaceAll removes the buckets that are not written again', async () => {
  const database = ok(await databases().databases.open('a'));
  ok(await database.write({ buckets: [record(0), record(1)], replaceAll: false, manifest: manifest('one') }));
  ok(await database.write({ buckets: [record(2)], replaceAll: true, manifest: manifest('two') }));
  assert.equal(ok(await database.readBucket(0)), null);
  assert.equal(ok(await database.readBucket(1)), null);
  assert.notEqual(ok(await database.readBucket(2)), null);
  database.close();
});

test('the manifest is put last in the same transaction: an abort there leaves the old manifest and buckets', async () => {
  const puts = [];
  let abort = false;
  const open = wrappedOpen((store, transaction) => {
    puts.push(store);
    if (abort && store === 'manifest') {
      transaction.abort();
      return Promise.resolve();
    }
    return undefined;
  });
  const { databases: all, entries } = databases({ open });
  const database = ok(await all.open('a'));
  ok(await database.write({ buckets: [record(0)], replaceAll: false, manifest: manifest('one') }));
  puts.length = 0;
  abort = true;
  const result = await database.write({ buckets: [record(0, 'neu.md'), record(1)], replaceAll: true, manifest: manifest('two') });
  assert.deepEqual(result, { ok: false, failure: 'aborted' });
  assert.deepEqual(puts, ['buckets', 'buckets', 'manifest']);
  assert.deepEqual(ok(await database.readManifest()), manifest('one'));
  assert.deepEqual(ok(await database.readBucket(0)), record(0));
  assert.equal(ok(await database.readBucket(1)), null);
  assert.deepEqual(entries, [
    { level: 'debug', message: 'Index database request failed', details: [{ operation: 'write', store: 'none', name: 'AbortError' }] },
  ]);
  database.close();
});

test('a put that throws aborts the whole write; a full disk is quota, with no record contents in the log', async () => {
  let full = false;
  const open = wrappedOpen((store) => {
    if (full && store === 'manifest') throw new DOMException('Geheim/pfad.md does not fit', 'QuotaExceededError');
    return undefined;
  });
  const { databases: all, entries } = databases({ open });
  const database = ok(await all.open('a'));
  full = true;
  const result = await database.write({ buckets: [record(0)], replaceAll: false, manifest: manifest('one') });
  assert.deepEqual(result, { ok: false, failure: 'quota' });
  assert.equal(ok(await database.readBucket(0)), null);
  assert.deepEqual(entries.map((entry) => entry.details), [[{ operation: 'write', store: 'manifest', name: 'QuotaExceededError' }]]);
  assert.doesNotMatch(JSON.stringify(entries), /Geheim|pfad/);
  database.close();
});

test('failure kinds of open and read', async () => {
  for (const [name, failure] of [
    ['InvalidStateError', 'unavailable'],
    ['UnknownError', 'unavailable'],
    ['VersionError', 'other'],
  ]) {
    const { databases: all, entries } = databases({ open: async () => { throw new DOMException('x', name); } });
    assert.deepEqual(await all.open('a'), { ok: false, failure });
    assert.deepEqual(entries.map((entry) => entry.details), [[{ operation: 'open', store: 'none', name }]]);
  }
  const { databases: closed, entries } = databases();
  const database = ok(await closed.open('a'));
  database.close();
  assert.deepEqual(await database.readManifest(), { ok: false, failure: 'unavailable' });
  assert.deepEqual(await database.readBucket(0), { ok: false, failure: 'unavailable' });
  assert.deepEqual(entries.map((entry) => [entry.details[0].operation, entry.details[0].store]), [['read', 'manifest'], ['read', 'buckets']]);
});

test('a blocked open is reported as blocked', async () => {
  const { databases: all } = databases({
    open: (name, version, callbacks) => {
      callbacks.blocked();
      return new Promise(() => {});
    },
  });
  assert.deepEqual(await all.open('a'), { ok: false, failure: 'blocked' });
});

test('without IndexedDB every call says unavailable', async () => {
  delete globalThis.indexedDB;
  const { databases: all } = databases();
  assert.deepEqual(await all.open('a'), { ok: false, failure: 'unavailable' });
  assert.deepEqual(await all.delete('a'), { ok: false, failure: 'unavailable' });
});

test('delete then open is empty; deleting what never existed is ok', async () => {
  const { databases: all } = databases();
  const database = ok(await all.open('a'));
  ok(await database.write({ buckets: [record(0)], replaceAll: false, manifest: manifest('one') }));
  database.close();
  ok(await all.delete('a'));
  ok(await all.delete('never'));
  const again = ok(await all.open('a'));
  assert.equal(ok(await again.readManifest()), null);
  assert.equal(ok(await again.readBucket(0)), null);
  again.close();
});

test('a delete that another connection blocks is reported as blocked', async () => {
  const { databases: all, entries } = databases();
  const other = await openDB('latent-index-a', 1);
  assert.deepEqual(await all.delete('a'), { ok: false, failure: 'blocked' });
  assert.equal(entries[0].details[0].operation, 'delete');
  other.close();
});

test('persist logs granted, denied and unsupported', async () => {
  for (const [storage, persisted] of [
    [{ persist: async () => true }, true],
    [{ persist: async () => false }, false],
    [undefined, 'unsupported'],
    [{ persist: async () => { throw new Error('no'); } }, 'unsupported'],
  ]) {
    const { databases: all, entries } = databases({ storage });
    await all.persist();
    assert.deepEqual(entries, [{ level: 'info', message: 'Index storage persistence', details: [{ persisted }] }]);
  }
});
