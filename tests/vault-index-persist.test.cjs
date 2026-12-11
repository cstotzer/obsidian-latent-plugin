// Saving, deleting and what stays on the device (vault-index spec; index-store design D2, D3, D5,
// D8, D10; ADR 0006), with the real adapter on fake-indexeddb.
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { loadSource } = require('./helpers/load-source.cjs');
const { memoryAdapter } = require('./helpers/memory-adapter.cjs');
const { setup, disk, notes, sectioned, settle } = require('./helpers/index-setup.cjs');

const { SAVE_INTERVAL_MS } = loadSource('core/vault-index/vault-index.ts');
const { statusText } = loadSource('core/vault-index/status-message.ts');
const { FIRST_BUCKETS, BUCKET_LIMIT_BYTES, bucketOf } = loadSource('core/vault-index/persisted.ts');
const { CHUNKER_VERSION } = loadSource('core/vault-index/parts.ts');
const { ObsidianIndexId } = loadSource('adapters/obsidian/index-id.ts');

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

const section = (path, i = 0) => ({ path, headings: [], part: i, lines: [i, i], hash: `h${i}` });
const put = (store, path, count = 1, value = 0.5) =>
  store.putNote(path, Array.from({ length: count }, (_, i) => section(path, i)), new Float32Array(count * 384).fill(value), { mtime: 1, size: 2 });
const bucketsOf = (paths, count = FIRST_BUCKETS) => [...new Set(paths.map((path) => bucketOf(path, count)))].sort((a, b) => a - b);
const reloaded = async (device, options = {}) => {
  const run = setup({ device, ...options });
  const result = await run.store.load();
  return { ...run, result };
};

// --- the store ----------------------------------------------------------------------------------

test('the first save writes everything and creates the id; later saves write only what changed', async () => {
  const device = disk();
  const { store, line } = setup({ device });
  assert.deepEqual(await store.save(), { outcome: 'unchanged' });
  assert.equal(device.ids.get(), null);
  put(store, 'a.md');
  put(store, 'b.md');
  assert.equal((await store.save()).outcome, 'saved');
  assert.notEqual(device.ids.get(), null);
  assert.equal(device.persists, 1);
  assert.deepEqual([device.writes[0].replaceAll, [...device.writes[0].buckets].sort((a, b) => a - b)], [true, bucketsOf(['a.md', 'b.md'])]);
  put(store, 'b.md', 2);
  await store.save();
  assert.deepEqual([device.writes[1].replaceAll, device.writes[1].buckets], [false, bucketsOf(['b.md'])]);
  assert.deepEqual([device.writes[1].manifest.notes, device.writes[1].manifest.sections], [2, 3]);
  assert.deepEqual([device.writes[1].manifest.chunker, device.writes[1].manifest.properties], [CHUNKER_VERSION, []]);
  store.removeNote('a.md');
  await store.save();
  assert.equal(device.persists, 1);
  const again = await reloaded(device);
  assert.deepEqual(again.store.paths(), ['b.md']);
  const saved = line('Index saved');
  assert.equal(saved.level, 'debug');
  assert.deepEqual(Object.keys(saved.details[0]), ['buckets', 'bytes', 'ms', 'replaceAll']);
});

test('a put during a save is written by the next save, which is run once for all requests', async () => {
  const device = disk();
  const { store } = setup({ device });
  put(store, 'a.md');
  device.holdWrite = true;
  const first = store.save();
  await settle();
  put(store, 'b.md');
  const second = store.save();
  const third = store.save();
  assert.equal(second, third);
  assert.equal(device.writes.length, 1);
  device.holdWrite = false;
  device.release();
  await Promise.all([first, second]);
  assert.equal(device.writes.length, 2);
  assert.deepEqual(device.writes[1].buckets, bucketsOf(['b.md']));
});

test('a bucket past the limit doubles the count, rewrites all records and reloads equal', async () => {
  const device = disk();
  const first = setup({ device, storeOptions: { bucketLimitBytes: 4000 } });
  for (const path of Object.keys(notes(40))) put(first.store, path);
  await first.store.save();
  const count = device.writes[0].manifest.bucketCount;
  assert.ok(count > FIRST_BUCKETS);
  for (const path of Object.keys(notes(200, 'M'))) put(first.store, path);
  device.holdWrite = true;
  const doubling = first.store.save();
  await settle();
  put(first.store, 'spaet.md');
  device.holdWrite = false;
  device.release();
  await doubling;
  await first.store.save();
  assert.equal(device.writes[1].replaceAll, true);
  const again = await reloaded(device);
  assert.equal(again.result.outcome, 'loaded');
  assert.deepEqual(again.contents(), first.contents());
});

test('one note over the limit: the count stays 16, and the next save does not change it', async () => {
  const device = disk();
  const first = setup({ device });
  const rows = Math.ceil(BUCKET_LIMIT_BYTES / 1536) + 10;
  put(first.store, 'riesig.md', rows);
  await first.store.save();
  put(first.store, 'riesig.md', rows, 0.25);
  await first.store.save();
  assert.deepEqual(device.writes.map((w) => w.manifest.bucketCount), [16, 16]);
  assert.equal(device.writes[1].replaceAll, false);
  const again = await reloaded(device);
  assert.equal(again.result.outcome, 'loaded');
  assert.equal(again.store.counts().sections, rows);
});

test('the bucket count never passes the maximum', async () => {
  const device = disk();
  const { store } = setup({ device, storeOptions: { bucketLimitBytes: 10, maxBuckets: 64 } });
  for (const path of Object.keys(notes(200))) put(store, path);
  await store.save();
  assert.equal(device.writes[0].manifest.bucketCount, 64);
  assert.equal((await reloaded(device)).result.outcome, 'loaded');
});

test('two vaults on one device have two databases that do not see each other', async () => {
  const one = disk('vault-one');
  const two = disk('vault-two');
  const a = setup({ device: one });
  const b = setup({ device: two });
  put(a.store, 'a.md');
  put(b.store, 'b.md');
  await a.store.save();
  await b.store.save();
  assert.deepEqual((await indexedDB.databases()).map((d) => d.name).sort(), ['latent-index-vault-one-1', 'latent-index-vault-two-1']);
  assert.deepEqual((await reloaded(one)).store.paths(), ['a.md']);
  assert.deepEqual((await reloaded(two)).store.paths(), ['b.md']);
});

test('a failed write keeps the buckets dirty; a failed full write stays a full write', async () => {
  const device = disk();
  const { store } = setup({ device });
  put(store, 'a.md');
  device.failWrite = 'quota';
  assert.deepEqual(await store.save(), { outcome: 'failed', failure: 'quota' });
  assert.equal(store.unsaved, true);
  device.failWrite = null;
  await store.save();
  assert.equal(device.writes[1].replaceAll, true);
  assert.equal(store.unsaved, false);
  put(store, 'b.md');
  device.failWrite = 'aborted';
  await store.save();
  put(store, 'c.md');
  device.failWrite = null;
  await store.save();
  assert.deepEqual([...device.writes[3].buckets].sort((x, y) => x - y), bucketsOf(['b.md', 'c.md']));
  assert.equal(device.writes[3].replaceAll, false);
  assert.deepEqual((await reloaded(device)).store.paths().sort(), ['a.md', 'b.md', 'c.md']);
});

// --- saves in the build and the scope reaction --------------------------------------------------

/** A build whose every batch takes `ms` of the clock. */
function slowBuild(ms, files = notes(64), options = {}) {
  const run = setup({ files, device: disk(), ...options });
  run.clock.step = 0;
  const embed = run.embedder.embed;
  run.embedder.embed = async (texts) => {
    run.clock.ms += ms;
    await settle();
    return embed(texts);
  };
  return run;
}

test('during a long build a save starts at most every 5 s, and once at the end', async () => {
  const run = slowBuild(2000, notes(160));
  await run.index.build();
  // Ten batches of 2 s: saves at 6 s, 12 s, 18 s and the one at the end.
  assert.equal(SAVE_INTERVAL_MS, 5000);
  assert.equal(run.device.writes.length, 4);
  const saved = run.line('Index saved', 'info');
  assert.equal(saved.details[0].saves, 4);
  assert.deepEqual(Object.keys(saved.details[0]), ['saves', 'buckets', 'bytes', 'ms']);
});

test('cancel after 42 notes, then a restart: the loaded index holds those 42', async () => {
  const device = disk();
  const files = { ...notes(42), 'z.md': sectioned(20) };
  const first = setup({ files, device });
  const embed = first.embedder.embed;
  first.embedder.embed = async (texts) => {
    const result = await embed(texts);
    if (first.embedder.batches.length === 3) first.index.cancel();
    return result;
  };
  assert.deepEqual(await first.index.build(), { outcome: 'cancelled' });
  const again = setup({ files, device });
  await again.index.load();
  assert.equal(again.index.status().counts.notes, 42);
});

test('a note with parts in flight at a cancel keeps its saved version', async () => {
  const device = disk();
  const files = { 'a.md': sectioned(2) };
  const first = setup({ files, device });
  await first.index.build();
  first.reader.files['a.md'] = sectioned(30).replace(/Text/g, 'Neu');
  first.embedder.hold = true;
  const build = first.index.build();
  await settle();
  first.index.cancel();
  first.embedder.release();
  await build;
  const again = await reloaded(device);
  assert.equal(again.store.counts().sections, 2);
});

test('removed notes stay removed after a restart', async () => {
  const device = disk();
  const files = { ...notes(3, 'Projekte'), 'a.md': 'a' };
  const first = setup({ files, device });
  await first.index.build();
  device.writes.length = 0;
  await first.exclude('folder: Projekte');
  await settle();
  assert.equal(device.writes.length, 1);
  const again = await reloaded(device);
  assert.deepEqual(again.store.paths(), ['a.md']);
  assert.deepEqual((await device.saved()).buckets.flatMap((b) => b.notes.map((n) => n.path)), ['a.md']);
});

test('a write aborted midway: the reload gives the earlier complete index', async () => {
  const device = disk();
  const files = notes(3);
  const first = setup({ files, device });
  await first.index.build();
  const before = first.contents();
  first.reader.files['N/00.md'] = 'Ganz neu.';
  first.reader.files['N/01.md'] = 'Auch neu und länger.';
  device.failWrite = 'aborted';
  await first.index.build();
  const again = await reloaded(device);
  assert.equal(again.result.outcome, 'loaded');
  assert.deepEqual(again.contents(), before);
});

test('storage full: the build goes on, one warning, the rest at debug, and the next save writes all', async () => {
  const run = slowBuild(6000);
  run.device.failWrite = 'quota';
  assert.deepEqual(await run.index.build(), { outcome: 'finished' });
  assert.equal(run.index.status().counts.notes, 64);
  assert.equal(run.index.status().unsaved, true);
  assert.match(statusText(run.index.status()), /The latest changes are not saved on this device yet\./);
  const failed = run.all('The index could not be saved');
  assert.ok(failed.length > 2);
  assert.deepEqual(failed.map((e) => e.level), ['warn', ...Array(failed.length - 1).fill('debug')]);
  assert.deepEqual(Object.keys(failed[0].details[0]), ['failure', 'buckets']);
  assert.equal(failed[0].details[0].failure, 'quota');
  assert.equal(run.line('Index saved', 'info'), undefined);
  run.device.failWrite = null;
  await run.index.build();
  assert.equal(run.index.status().unsaved, false);
  assert.equal((await reloaded(run.device)).store.counts().notes, 64);
  // A failure after a success warns again.
  run.device.failWrite = 'quota';
  await run.exclude('glob: N/00.md');
  await settle();
  assert.equal(run.all('The index could not be saved').filter((e) => e.level === 'warn').length, 2);
  assert.equal(run.index.status().unsaved, true);
});

test('a refused build leaves the saved records unchanged', async () => {
  const device = disk();
  const files = notes(3);
  await setup({ files, device }).index.build();
  const before = await device.saved();
  const again = setup({ files, device, ready: false });
  await again.index.load();
  device.writes.length = 0;
  assert.deepEqual(await again.index.build(), { outcome: 'refused', reason: 'model-missing' });
  assert.equal(device.writes.length, 0);
  assert.deepEqual(await device.saved(), before);
});

test('a failed build saves what it completed', async () => {
  const run = setup({ files: notes(80), device: disk() });
  const embed = run.embedder.embed;
  run.embedder.embed = async (texts) => {
    if (run.embedder.batches.length === 1) run.embedder.failures = 3;
    return embed(texts);
  };
  assert.deepEqual(await run.index.build(), { outcome: 'failed' });
  assert.equal((await reloaded(run.device)).store.counts().notes, 16);
});

test('after dispose no save starts', async () => {
  const run = setup({ files: notes(20), device: disk() });
  run.embedder.hold = true;
  const build = run.index.build();
  await settle();
  run.index.dispose();
  run.embedder.release();
  await build;
  assert.deepEqual(await run.store.save(), { outcome: 'unchanged' });
  assert.equal(run.device.writes.length, 0);
});

// --- delete -------------------------------------------------------------------------------------

test('delete empties memory and the device; after a restart the index is still empty', async () => {
  const device = disk();
  const files = notes(3);
  const run = setup({ files, device });
  await run.index.build();
  await run.index.deleteIndex();
  const status = run.index.status();
  assert.deepEqual([status.state, status.counts, status.bytes, status.notIndexed], ['idle', { notes: 0, sections: 0 }, 0, 3]);
  assert.deepEqual([status.lastRun, status.updatedAt, status.error], [undefined, undefined, undefined]);
  assert.equal(run.store.builtWith, null);
  assert.equal(device.ids.get(), null);
  assert.deepEqual(await indexedDB.databases(), []);
  assert.deepEqual(run.line('Index deleted on this device'), { level: 'info', message: 'Index deleted on this device', details: [] });
  const again = setup({ files, device });
  await again.index.load();
  assert.deepEqual([again.index.status().state, again.store.counts().notes], ['idle', 0]);
  // A build after Delete is not a re-split run and makes a new index.
  await run.indexProperties(['status']);
  await run.index.build();
  assert.deepEqual(run.store.builtWith.properties, ['status']);
  assert.equal(run.index.status().lastRun.reused, 0);
  assert.equal((await reloaded(device)).store.counts().notes, 3);
});

test('delete during a build cancels it, skips its save and leaves nothing', async () => {
  const device = disk();
  const run = setup({ files: notes(40), device });
  run.embedder.hold = true;
  const build = run.index.build();
  await settle();
  const deleted = run.index.deleteIndex();
  run.embedder.release();
  assert.deepEqual(await build, { outcome: 'cancelled' });
  await deleted;
  assert.equal(device.writes.length, 0);
  assert.deepEqual([run.index.status().state, run.store.counts().notes, device.ids.get()], ['idle', 0, null]);
  assert.deepEqual(await indexedDB.databases(), []);
});

test('delete during the load waits for it; a build asked for after Delete runs after it', async () => {
  const device = disk();
  const files = notes(3);
  const first = setup({ files, device });
  await first.index.build();
  first.index.dispose();
  const run = setup({ files, device });
  run.reader.ready = false;
  const load = run.index.load();
  const early = run.index.build();
  const deleted = run.index.deleteIndex();
  await settle();
  assert.notEqual(device.ids.get(), null);
  run.reader.ready = true;
  run.reader.resolve();
  await load;
  assert.deepEqual(await early, { outcome: 'cancelled' });
  await deleted;
  assert.equal(device.ids.get(), null);
  assert.ok(run.line('Index deleted on this device'));
  const again = run.index.deleteIndex();
  const late = run.index.build();
  await again;
  assert.deepEqual(await late, { outcome: 'finished' });
  assert.equal(run.store.counts().notes, 3);
});

test('a delete that fails warns, and still clears memory and the id', async () => {
  const device = disk();
  const run = setup({ files: notes(2), device });
  await run.index.build();
  device.failDelete = 'blocked';
  await run.index.deleteIndex();
  assert.deepEqual([run.store.counts().notes, device.ids.get()], [0, null]);
  assert.deepEqual(run.line('The saved index could not be deleted'), {
    level: 'warn', message: 'The saved index could not be deleted', details: [{ failure: 'blocked' }],
  });
  assert.equal(run.line('Index deleted on this device'), undefined);
});

// --- ADR 0006 -----------------------------------------------------------------------------------

test('building, saving and deleting write nothing to the vault, the plugin folder or data.json', async () => {
  const adapter = memoryAdapter({ files: { '.obsidian/plugins/latent/data.json': '{}' } });
  const stored = new Map();
  const saved = [];
  const app = {
    vault: { adapter },
    saveData: async (data) => saved.push(data),
    loadLocalStorage: (key) => stored.get(key) ?? null,
    saveLocalStorage: (key, value) => (value === null ? stored.delete(key) : stored.set(key, value)),
  };
  const device = disk();
  device.ids = new ObsidianIndexId(app);
  const run = setup({ files: notes(3), device });
  await run.index.build();
  assert.deepEqual([...stored.keys()], ['latent-index-id']);
  await run.index.deleteIndex();
  assert.deepEqual([...stored.keys()], []);
  assert.deepEqual([adapter.calls, Object.keys(adapter.files), saved], [[], ['.obsidian/plugins/latent/data.json'], []]);
});

// --- moveNote (index-sync design D5) --------------------------------------------------------------

test('a move is saved as one write of both buckets, and a reload holds the note only under the new path', async () => {
  const device = disk();
  const { store } = setup({ device });
  const from = 'a.md';
  const to = ['b.md', 'c.md', 'd.md', 'e.md', 'f.md'].find((path) => bucketOf(path, FIRST_BUCKETS) !== bucketOf(from, FIRST_BUCKETS));
  put(store, from, 2, 0.25);
  await store.save();
  const before = Array.from(store.vectorsOf(from));
  assert.equal(store.moveNote(from, to, true), true);
  assert.equal(store.moveNote('missing.md', 'x.md', true), false);
  await store.save();
  assert.equal(device.writes.length, 2);
  assert.deepEqual([...device.writes[1].buckets].sort((a, b) => a - b), bucketsOf([from, to]));
  const again = await reloaded(device);
  assert.deepEqual(again.store.paths(), [to]);
  assert.deepEqual(Array.from(again.store.vectorsOf(to)), before);
  assert.deepEqual(again.store.stampOf(to), { mtime: 1, size: 2 });
  assert.deepEqual(again.store.sectionsOf(to).map((s) => s.path), [to, to]);
});

// --- a scope change keeps what is not decided yet (index-sync design D12) -------------------------

test('a scope change keeps a note not decided yet and saves the removal once', async () => {
  const device = disk();
  const run = setup({ files: { 'a.md': 'a', 'P/b.md': 'b', 'c.md': 'c' }, device });
  await run.index.build();
  run.vault.notes.find((note) => note.path === 'c.md').unread = true;
  run.reader.reads.length = 0;
  device.writes.length = 0;
  await run.exclude('folder: P\ntag: #hr');
  await settle();
  // `a.md` and `c.md` have no tag known: `a.md` is decided and in scope, `c.md` is not decided.
  assert.deepEqual(run.store.paths().sort(), ['a.md', 'c.md']);
  assert.deepEqual(run.index.undecided(), ['c.md']);
  assert.equal(device.writes.length, 1);
  assert.deepEqual(run.reader.reads, []);
});

test('a build keeps a note not decided yet', async () => {
  const run = setup({ files: { 'c.md': 'c' }, excludeRules: 'tag: #hr' });
  await run.index.build();
  run.vault.notes[0].unread = true;
  await run.index.build();
  assert.deepEqual(run.store.paths(), ['c.md']);
  assert.deepEqual(run.index.undecided(), ['c.md']);
  assert.equal(run.index.status().lastRun.skipped.pending, 1);
});

// --- the keyword index is never stored (vault-index: "The keyword index is never stored on the device") ---

const { loadSource: loadRetrieval } = require('./helpers/load-source.cjs');
const { recordingLog: keywordLog } = require('./helpers/recording-log.cjs');
const { KeywordIndex } = loadRetrieval('core/retrieval/keyword-index.ts');

const realKeywords = () => new KeywordIndex({ log: keywordLog().log, now: () => 0, indexedProperties: () => new Set() });
const found = (keywords, word) => keywords.search([word], { allow: () => true, candidates: 10 }).entries.map((hit) => hit.section.path);

test('nothing of the keyword index and no note text is saved', async () => {
  const { index, keywords, device } = setup({ files: { 'a.md': 'Zebrastreifen' }, keywords: realKeywords() });
  await index.build();
  assert.deepEqual(found(keywords, 'zebrastreifen'), ['a.md']);
  const saved = await device.saved();
  assert.doesNotMatch(JSON.stringify(saved), /zebrastreifen/i);
  assert.deepEqual(Object.keys(saved), ['manifest', 'buckets']);
});

test('Delete leaves the keyword index: the note is still found by keyword', async () => {
  const { index, keywords, store } = setup({ files: { 'a.md': 'Zebrastreifen' }, keywords: realKeywords() });
  await index.build();
  await index.deleteIndex();
  assert.deepEqual(store.paths(), []);
  assert.deepEqual(found(keywords, 'zebrastreifen'), ['a.md']);
  assert.equal(index.status().keywordNotIndexed, 0);
  assert.equal(index.status().notIndexed, 1);
});
