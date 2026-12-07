// Loading the saved index (vault-index spec: survives a restart, discard, corrupt, out of scope at
// load, model missing; index-store design D6, D9, D10), over fake-indexeddb.
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { loadSource } = require('./helpers/load-source.cjs');
const { setup, disk, notes, sectioned, settle } = require('./helpers/index-setup.cjs');

const { METADATA_WAIT_MS } = loadSource('core/vault-index/vault-index.ts');
const { statusText } = loadSource('core/vault-index/status-message.ts');
const { DEFAULT_MODEL } = loadSource('core/embedding/catalog.ts');

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

/** Builds once and gives the device back for a restart. */
async function built(files = notes(3)) {
  const device = disk();
  const first = setup({ files, device });
  await first.index.build();
  // A restart: the old connection is closed.
  first.index.dispose();
  return { device, files, first };
}

test('restart after a build: the same notes, sections, stamps and bit-exact vectors, nothing read', async () => {
  const { device, files, first } = await built({ ...notes(30), 'lang.md': sectioned(7) });
  const restarted = setup({ files, device });
  restarted.clock.time = '2026-12-08T09:00:00.000Z';
  await restarted.index.load();
  assert.deepEqual(restarted.contents(), first.contents());
  const vectors = (run) => { const seen = []; run.store.forEach((section, vector) => seen.push([section.hash, ...new Uint8Array(vector.slice().buffer)])); return seen.sort(); };
  assert.deepEqual(vectors(restarted), vectors(first));
  assert.deepEqual([restarted.reader.reads, restarted.embedder.loads], [[], 0]);
  const status = restarted.index.status();
  assert.deepEqual([status.state, status.counts, status.notIndexed], ['ready', { notes: 31, sections: 37 }, 0]);
  assert.equal(status.updatedAt, '2026-12-07T11:42:00.000Z', 'the saved builtAt, not the load time');
  assert.deepEqual(restarted.statuses.map((s) => s.state), ['loading', 'ready']);
  const loaded = restarted.line('Index loaded');
  const { ms, ...details } = loaded.details[0];
  assert.equal(loaded.level, 'info');
  assert.equal(typeof ms, 'number');
  assert.deepEqual(details, { notes: 31, sections: 37, bytes: 37 * 1536, removed: 0 });
});

test('without an id nothing is opened and nothing is listed; the load runs once', async () => {
  const run = setup({ files: notes(2) });
  let listed = 0;
  const paths = run.vault.markdownPaths;
  run.vault.markdownPaths = () => { listed++; return paths(); };
  await run.index.load();
  await run.index.load();
  assert.equal(run.index.status().state, 'idle');
  assert.deepEqual([run.device.persists, run.model.checks, listed], [0, 0, 0]);
  assert.deepEqual(run.statuses.map((s) => s.state), ['loading', 'idle']);
});

test('879 sections load as ready with 1.4 MB in memory; buckets are read one at a time', async () => {
  const files = Object.fromEntries(Array.from({ length: 293 }, (_, i) => [`n/${i}.md`, sectioned(3)]));
  const { device } = await built(files);
  const { manifest } = await device.saved();
  device.reads.length = 0;
  const restarted = setup({ files, device });
  let open = 0;
  let most = 0;
  const opener = device.databases.open;
  device.databases.open = async (id) => {
    const result = await opener(id);
    const read = result.value.readBucket;
    result.value.readBucket = async (bucket) => {
      most = Math.max(most, ++open);
      const record = await read(bucket);
      open--;
      return record;
    };
    return result;
  };
  const load = restarted.index.load();
  assert.equal(restarted.index.status().state, 'loading');
  assert.equal(statusText(restarted.index.status()), 'Loading the index saved on this device.');
  await load;
  assert.deepEqual(device.reads, manifest.buckets.flatMap((entry, bucket) => (entry.notes > 0 ? [bucket] : [])));
  assert.equal(most, 1);
  assert.equal(restarted.index.status().bytes, 879 * 1536);
  assert.match(statusText(restarted.index.status()), /^Ready: 293 notes, 879 sections, 1[.,]4 MB in memory\./);
});

test('a note without sections, alone in its bucket, survives a reload', async () => {
  const files = { 'leer.md': '---\nstatus: x\n---\n' };
  const { device } = await built(files);
  device.reads.length = 0;
  const restarted = setup({ files, device });
  await restarted.index.load();
  assert.equal(device.reads.length, 1);
  assert.deepEqual(restarted.index.status().counts, { notes: 1, sections: 0 });
  assert.equal(restarted.index.status().state, 'ready');
  assert.equal(restarted.line('The saved index was corrupt'), undefined);
});

for (const [label, change, reason] of [
  ['revision', (m) => ({ ...m, model: { ...m.model, revision: 'older' } }), 'model'],
  ['dtype', (m) => ({ ...m, model: { ...m.model, dtype: 'fp32' } }), 'model'],
  ['dimensions', (m) => ({ ...m, model: { ...m.model, dimensions: 768 } }), 'model'],
  ['format', (m) => ({ ...m, format: 2 }), 'format'],
]) {
  test(`another ${label} discards the saved index; the next build embeds every note`, async () => {
    const { device, files } = await built();
    await device.tamper((manifest, records) => ({ manifest: change(manifest), records }));
    const restarted = setup({ files, device });
    await restarted.index.load();
    assert.equal(device.ids.get(), null);
    assert.deepEqual((await indexedDB.databases()).map((d) => d.name), []);
    assert.deepEqual([restarted.index.status().state, restarted.store.counts().notes], ['idle', 0]);
    assert.deepEqual(restarted.line('Saved index discarded'), { level: 'info', message: 'Saved index discarded', details: [{ reason }] });
    await restarted.index.build();
    assert.equal(restarted.embedder.texts().length, 3);
  });
}

const used = (records) => records[0];
for (const [kind, damage] of [
  ['missing-bucket', (manifest, records) => ({ manifest, records: records.slice(1) })],
  ['rows', (manifest, records) => ({ manifest: { ...manifest, buckets: manifest.buckets.map((e, i) => (i === used(records).bucket ? { ...e, rows: e.rows + 1 } : e)) }, records })],
  ['checksum', (manifest, records) => { new Float32Array(used(records).vectors)[5] = 0.5; return { manifest, records }; }],
  ['vectors', (manifest, records) => ({ manifest, records: [{ ...used(records), vectors: used(records).vectors.slice(4) }, ...records.slice(1)] })],
  ['counts', (manifest, records) => ({ manifest: { ...manifest, sections: manifest.sections + 1 }, records })],
]) {
  test(`a corrupt saved index (${kind}) is deleted with one warning`, async () => {
    const { device, files } = await built();
    await device.tamper(damage);
    const restarted = setup({ files, device });
    await restarted.index.load();
    assert.deepEqual([restarted.index.status().state, restarted.store.counts()], ['idle', { notes: 0, sections: 0 }]);
    assert.equal(device.ids.get(), null);
    assert.deepEqual((await indexedDB.databases()).map((d) => d.name), []);
    assert.deepEqual(restarted.entries.filter((e) => e.level === 'warn'), [
      { level: 'warn', message: 'The saved index was corrupt', details: [{ kind }] },
    ]);
  });
}

for (const [label, break_] of [
  ['open', (device) => { device.failOpen = 'unavailable'; }],
  ['manifest read', (device) => { device.failRead = 'manifest'; }],
  ['bucket read', (device) => { device.failRead = 'bucket'; }],
]) {
  test(`a failed ${label} gives load-failed; a build still runs and replaces what was there`, async () => {
    const { device } = await built(notes(10, 'alt'));
    const id = device.ids.get();
    break_(device);
    const files = notes(2, 'neu');
    const restarted = setup({ files, device });
    await restarted.index.load();
    const status = restarted.index.status();
    assert.deepEqual([status.state, status.error.code, status.counts.notes], ['error', 'load-failed', 0]);
    assert.equal(statusText(status), 'Failed: The index saved on this device could not be read. Build the index to make a new one.');
    assert.deepEqual(restarted.line('The saved index could not be loaded').level, 'error');
    assert.equal(device.ids.get(), id, 'the database is kept');
    device.failOpen = null;
    device.failRead = null;
    device.writes.length = 0;
    await restarted.index.build();
    assert.equal(device.writes[0].replaceAll, true);
    const again = setup({ files, device });
    await again.index.load();
    assert.deepEqual(again.store.paths().sort(), Object.keys(files));
    assert.equal(again.line('The saved index was corrupt'), undefined);
  });
}

test('excluded and gone notes are removed after the metadata wait, and from the device; an undecided one is kept', async () => {
  const { device } = await built({ 'Projekte/p.md': 'p', 'weg.md': 'w', 'neu.md': 'n', 'bleibt.md': 'b' });
  const files = { 'Projekte/p.md': 'p', 'neu.md': 'n', 'bleibt.md': 'b' };
  const restarted = setup({ files, device, unread: ['neu.md'], excludeRules: 'folder: Projekte\ntag: #hr' });
  restarted.reader.ready = false;
  device.writes.length = 0;
  const load = restarted.index.load();
  await settle();
  assert.equal(restarted.store.counts().notes, 4, 'nothing is decided before the metadata is there');
  restarted.timers.advance(METADATA_WAIT_MS);
  await load;
  assert.deepEqual(restarted.store.paths().sort(), ['bleibt.md', 'neu.md']);
  assert.equal(restarted.line('Index loaded').details[0].removed, 2);
  assert.equal(device.writes.length, 1);
  assert.deepEqual((await device.saved()).buckets.flatMap((b) => b.notes.map((n) => n.path)).sort(), ['bleibt.md', 'neu.md']);
  assert.deepEqual(restarted.reader.reads, []);
  assert.doesNotMatch(JSON.stringify(restarted.entries), /Projekte|weg\.md|neu\.md/);
});

test('a scope change during the load saves nothing before every note is loaded', async () => {
  const files = { ...notes(20, 'Projekte'), ...notes(20, 'Z') };
  const { device } = await built(files);
  device.writes.length = 0;
  const restarted = setup({ files, device });
  restarted.reader.ready = false;
  // The rule changes after some buckets are in memory and before the others: a save then would
  // write the half-loaded store as the whole index.
  device.onBucketRead = async () => {
    if (device.reads.length !== 3) return;
    await restarted.exclude('folder: Projekte');
    await settle();
  };
  const load = restarted.index.load();
  await settle();
  await settle();
  assert.ok(device.reads.length > 3, 'the load went on after the rule changed');
  assert.ok(restarted.store.counts().notes > 0);
  assert.equal(device.writes.length, 0);
  restarted.reader.ready = true;
  restarted.reader.resolve();
  await load;
  const again = setup({ files, device, excludeRules: 'folder: Projekte' });
  await again.index.load();
  assert.equal(again.store.counts().notes, 20);
  assert.equal(again.line('The saved index was corrupt'), undefined);
});

test('model removed after a build: loaded, flagged; a downloads event clears and sets the flag', async () => {
  const { device, files } = await built();
  const restarted = setup({ files, device, ready: false });
  await restarted.index.load();
  assert.deepEqual([restarted.index.status().state, restarted.index.status().counts.notes, restarted.index.status().modelMissing], ['ready', 3, true]);
  assert.match(statusText(restarted.index.status()), /Semantic search is not available on this device until the embedding model is downloaded or imported\. Keyword search works\./);
  device.writes.length = 0;
  restarted.model.change(true);
  assert.equal(restarted.index.status().modelMissing, false);
  const events = restarted.statuses.length;
  restarted.model.change(true);
  assert.equal(restarted.statuses.length, events, 'no event without a change');
  restarted.model.change(false);
  assert.equal(restarted.index.status().modelMissing, true);
  assert.equal(device.writes.length, 0, 'the saved index is untouched');
});

test('unload during the load ends the wait, removes nothing and logs no error', async () => {
  const { device, files } = await built();
  const restarted = setup({ files, device, excludeRules: 'folder: N' });
  restarted.reader.ready = false;
  device.writes.length = 0;
  const load = restarted.index.load();
  await settle();
  restarted.index.dispose();
  await load;
  assert.deepEqual([restarted.timers.pendingCount, restarted.model.listenerCount(), device.writes.length], [0, 0, 0]);
  assert.deepEqual(restarted.lines('error'), []);
});

test('the model fingerprint of the running entry is what is saved', async () => {
  const { device } = await built();
  const { id, revision, dtype, dimensions, pooling, normalize } = DEFAULT_MODEL;
  assert.deepEqual((await device.saved()).manifest.model, { id, revision, dtype, dimensions, pooling, normalize });
});

// --- undecided notes are kept (index-sync design D12) ----------------------------------------------

/** An index saved with `a.md` and `b.md`, loaded again while Obsidian has no metadata for them. */
async function loadedUndecided() {
  const files = { 'a.md': 'a', 'b.md': 'b' };
  const { device } = await built(files);
  const again = setup({ files, device, excludeRules: 'tag: #hr', unread: ['a.md', 'b.md'] });
  again.reader.ready = false;
  const load = again.index.load();
  await settle();
  again.timers.advance(METADATA_WAIT_MS);
  await load;
  return again;
}

const decided = (run, path, tags = []) => {
  const note = run.vault.notes.find((candidate) => candidate.path === path);
  delete note.unread;
  note.tags = tags;
};

test('metadata late at load: the note is kept and not read by the changes, then stays when in scope', async () => {
  const run = await loadedUndecided();
  assert.deepEqual(run.store.paths().sort(), ['a.md', 'b.md']);
  assert.deepEqual(run.index.undecided().sort(), ['a.md', 'b.md']);
  decided(run, 'a.md');
  const applied = await run.index.applyChanges({ paths: ['a.md'], renames: new Map() });
  // The keyword index lacks it: it has to be read.
  assert.deepEqual(applied, { reads: ['a.md'], removed: 0, moved: 0 });
  assert.equal(run.store.hasNote('a.md'), true);
  assert.deepEqual([run.reader.reads, run.embedder.loads], [[], 0]);
  assert.deepEqual(run.index.undecided(), ['b.md']);
});

test('late metadata that excludes removes the note and saves', async () => {
  const run = await loadedUndecided();
  decided(run, 'b.md', ['#hr']);
  run.device.writes.length = 0;
  await run.index.applyChanges({ paths: ['b.md'], renames: new Map() });
  assert.deepEqual(run.store.paths(), ['a.md']);
  assert.equal(run.device.writes.length, 1);
});
