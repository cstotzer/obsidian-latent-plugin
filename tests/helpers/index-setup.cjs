// A whole vault index for tests: a real IndexScope over fake ports, a fake reader, embedder and
// model, and a PersistentSectionStore with the real IndexedDB adapter on fake-indexeddb. `disk()` is
// what outlives a "restart": the index id of one vault on one device, with a recording wrapper
// around the databases. A second `setup` with the same disk and files is the restart.
require('fake-indexeddb/auto');
const { loadSource } = require('./load-source.cjs');
const { storeWith } = require('./settings-store.cjs');
const { recordingLog } = require('./recording-log.cjs');
const { fakeVaultNotes } = require('./fake-vault-notes.cjs');
const { fakeExcludedFiles } = require('./fake-excluded-files.cjs');
const { fakeNoteReader } = require('./fake-note-reader.cjs');
const { fakeTimers } = require('./fake-timers.cjs');
const { noteContent } = require('./note-cache.cjs');
const { recordingSink } = require('./recording-sink.cjs');

const { VaultIndex } = loadSource('core/vault-index/vault-index.ts');
const { MemorySectionStore } = loadSource('core/vault-index/store.ts');
const { PersistentSectionStore, sortedNames } = loadSource('core/vault-index/persistent-store.ts');
const { IdbIndexDatabases } = loadSource('adapters/index-db/idb-index-database.ts');
const { IndexScope } = loadSource('core/index-scope/scope.ts');
const { parseRuleLines } = loadSource('core/index-scope/rules.ts');
const { DEFAULT_MODEL } = loadSource('core/embedding/catalog.ts');
const { NobleSha256Factory } = loadSource('adapters/embedding/sha256.ts');

const settle = async () => { for (let i = 0; i < 60; i++) await new Promise((resolve) => setImmediate(resolve)); };

/** Unit vectors that depend on the text; `tokens(text)` is settable; `hold` stops batches until released. */
function fakeEmbedder() {
  const embedder = {
    loads: 0,
    batches: [],
    failures: 0,
    loadError: null,
    hold: false,
    held: [],
    tokens: () => 100,
    texts: () => embedder.batches.flat(),
    async load() {
      embedder.loads++;
      if (embedder.loadError) throw embedder.loadError;
      return { ms: 1, dimensions: 384 };
    },
    async embed(texts) {
      embedder.batches.push(texts);
      if (embedder.hold) await new Promise((resolve) => embedder.held.push(resolve));
      if (embedder.failures > 0) {
        embedder.failures--;
        throw Object.assign(new Error(`could not embed ${texts[0]}`), { name: 'EmbeddingCrashed' });
      }
      const vectors = texts.map((text) => {
        const vector = new Float32Array(384);
        vector[text.length % 384] = 1;
        vector[(text.length + 1) % 384] = 1 / (1 + text.charCodeAt(text.length - 2));
        return vector;
      });
      return { vectors, tokens: texts.map(embedder.tokens), ms: 1 };
    },
    release() {
      for (const resolve of embedder.held.splice(0)) resolve();
    },
  };
  return embedder;
}

/**
 * One vault on one device. `writes` and `reads` record what reached the database; `failWrite` and
 * `failOpen` answer with that failure; `failRead` fails `manifest` or `bucket` reads; `holdWrite`
 * stops writes until `release()`.
 */
function disk(name = 'index') {
  const log = recordingLog();
  const real = new IdbIndexDatabases({ log: log.log });
  let made = 0;
  const state = {
    log,
    writes: [],
    reads: [],
    persists: 0,
    failWrite: null,
    failOpen: null,
    failRead: null,
    failDelete: null,
    /** Called before each bucket read is answered, to act in the middle of a load. */
    onBucketRead: null,
    holdWrite: false,
    held: [],
    release() { for (const resolve of state.held.splice(0)) resolve(); },
    ids: {
      value: null,
      get: () => state.ids.value,
      create: () => (state.ids.value = `${name}-${++made}`),
      clear: () => { state.ids.value = null; },
    },
    databases: {
      async persist() { state.persists++; },
      delete: async (id) => (state.failDelete ? { ok: false, failure: state.failDelete } : real.delete(id)),
      async open(id) {
        if (state.failOpen) return { ok: false, failure: state.failOpen };
        const opened = await real.open(id);
        if (!opened.ok) return opened;
        const database = opened.value;
        return {
          ok: true,
          value: {
            readManifest: async () => (state.failRead === 'manifest' ? { ok: false, failure: 'other' } : database.readManifest()),
            readBucket: async (bucket) => {
              state.reads.push(bucket);
              if (state.onBucketRead) await state.onBucketRead(bucket);
              return state.failRead === 'bucket' ? { ok: false, failure: 'other' } : database.readBucket(bucket);
            },
            async write(change) {
              state.writes.push({ buckets: change.buckets.map((record) => record.bucket), replaceAll: change.replaceAll, manifest: change.manifest });
              if (state.holdWrite) await new Promise((resolve) => state.held.push(resolve));
              return state.failWrite ? { ok: false, failure: state.failWrite } : database.write(change);
            },
            close: () => database.close(),
          },
        };
      },
    },
    /** The saved records of the current id, read past the wrapper. */
    async saved() {
      const database = (await real.open(state.ids.value)).value;
      const manifest = (await database.readManifest()).value;
      const buckets = [];
      for (let i = 0; i < (manifest?.bucketCount ?? 0); i++) buckets.push((await database.readBucket(i)).value);
      database.close();
      return { manifest, buckets: buckets.filter(Boolean) };
    },
    /** Changes what is saved, as damage or an older plugin would leave it. */
    async tamper(change) {
      const database = (await real.open(state.ids.value)).value;
      const manifest = (await database.readManifest()).value;
      const records = [];
      for (let i = 0; i < manifest.bucketCount; i++) {
        const record = (await database.readBucket(i)).value;
        if (record) records.push(record);
      }
      const next = change(structuredClone(manifest), records);
      await database.write({ buckets: next.records, replaceAll: true, manifest: next.manifest });
      database.close();
    },
  };
  return state;
}

function setup({
  files = {},
  unread = [],
  excludeRules = '',
  indexedProperties = [],
  returnableProperties = [],
  ready = true,
  device = disk(),
  entry = DEFAULT_MODEL,
  storeOptions = {},
  keywords = recordingSink(),
} = {}) {
  const data = {};
  if (excludeRules) data.excludeRules = parseRuleLines(excludeRules).lines;
  if (indexedProperties.length > 0) data.indexedProperties = indexedProperties;
  if (returnableProperties.length > 0) data.returnableProperties = returnableProperties;
  const settings = storeWith(Object.keys(data).length > 0 ? data : null);
  const vault = fakeVaultNotes(
    Object.keys(files).map((path) => (unread.includes(path) ? { path, unread: true } : { path, ...noteContent(path, files[path]) })),
  );
  const scopeLog = recordingLog();
  const scope = new IndexScope({
    settings: { get: () => settings.get('indexScope'), subscribe: (listener) => settings.subscribe('indexScope', listener) },
    vault,
    excluded: fakeExcludedFiles(),
    log: scopeLog.log,
    now: () => 0,
  });
  const reader = fakeNoteReader(files);
  const embedder = fakeEmbedder();
  const timers = fakeTimers();
  const { log, entries } = recordingLog();
  const listeners = new Set();
  const model = {
    ready,
    checks: 0,
    isReady: async () => { model.checks++; return model.ready; },
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    change(next) { model.ready = next; for (const listener of [...listeners]) listener(next); },
    listenerCount: () => listeners.size,
  };
  const clock = { ms: 0, step: 100, time: '2026-12-07T11:42:00.000Z' };
  const now = () => (clock.ms += clock.step);
  const date = () => new Date(clock.time);
  const sha256 = new NobleSha256Factory();
  const memory = new MemorySectionStore(entry.id, entry.dimensions);
  const store = new PersistentSectionStore({
    memory,
    databases: device.databases,
    ids: device.ids,
    sha256,
    entry,
    properties: () => sortedNames(scope.properties().indexed),
    now,
    date,
    log,
    ...storeOptions,
  });
  const index = new VaultIndex({ reader, vault, scope, model, entry, embedder, store, sha256, timers, now, date, log, keywords });
  const statuses = [];
  index.subscribe((status) => statuses.push(status));
  const exclude = (text) => settings.update('indexScope', (value) => { value.excludeRules = parseRuleLines(text).lines; });
  const indexProperties = (names) => settings.update('indexScope', (value) => { value.indexedProperties = names; });
  const lines = (level) => entries.filter((e) => e.level === level).map((e) => e.message);
  const line = (message, level) => entries.find((e) => e.message === message && (!level || e.level === level));
  const all = (message) => entries.filter((e) => e.message === message);
  /** Everything the store holds, comparable across restarts. */
  const contents = () => {
    const held = {};
    for (const path of store.paths().sort()) {
      held[path] = { stamp: store.stampOf(path), sections: store.sectionsOf(path), vectors: Array.from(store.vectorsOf(path)) };
    }
    return held;
  };
  return {
    index, reader, vault, scope, embedder, store, memory, timers, model, entries, statuses, device, clock,
    exclude, indexProperties, lines, line, all, contents, files, keywords, scopeEntries: scopeLog.entries,
  };
}

/** `count` one-section notes under `folder`. */
const notes = (count, folder = 'N') =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`${folder}/${String(i).padStart(2, '0')}.md`, `Satz ${folder} ${i}.`]));
/** A note with `count` sections, so with `count` texts to embed. */
const sectioned = (count) => Array.from({ length: count }, (_, i) => `# H${i}\n\nText ${i}.`).join('\n\n');

module.exports = { setup, disk, notes, sectioned, settle, fakeEmbedder };
