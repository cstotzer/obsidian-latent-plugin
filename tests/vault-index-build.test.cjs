// The build, the scope reaction, the status and the log points (vault-index spec; section-index
// design D8 to D11): a real IndexScope over fake ports, a fake reader and a fake embedder.
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { loadSource } = require('./helpers/load-source.cjs');
const { fixtureText } = require('./helpers/note-cache.cjs');
const { setup, disk, notes, sectioned, settle } = require('./helpers/index-setup.cjs');

const { METADATA_WAIT_MS, BATCH_SIZE } = loadSource('core/vault-index/vault-index.ts');
const { CHUNKER_VERSION } = loadSource('core/vault-index/parts.ts');
const { statusText } = loadSource('core/vault-index/status-message.ts');
const { DEFAULT_MODEL } = loadSource('core/embedding/catalog.ts');
const { redactValue } = loadSource('core/diagnostics/redact.ts');

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

// --- scope before read -------------------------------------------------------------------------

test('an excluded folder is never read, and a note not decided yet is skipped and counted', async () => {
  const { index, reader, store } = setup({
    files: { 'a.md': 'a', 'Privat/geheim.md': 'x', 'neu.md': 'y' },
    unread: ['neu.md'],
    excludeRules: 'folder: Privat\ntag: #hr',
  });
  assert.deepEqual(await index.build(), { outcome: 'finished' });
  assert.deepEqual(reader.reads, ['a.md']);
  assert.deepEqual(store.paths(), ['a.md']);
  assert.equal(index.status().lastRun.skipped.pending, 1);
});

// --- the build ---------------------------------------------------------------------------------

test('nothing is read or embedded before a build', () => {
  const { reader, embedder, model } = setup({ files: notes(3) });
  assert.deepEqual([reader.reads, embedder.loads, embedder.batches.length, model.checks], [[], 0, 0, 0]);
});

test('a second build joins the running one', async () => {
  const { index, embedder } = setup({ files: notes(3) });
  const first = index.build();
  assert.equal(index.isBuilding(), true);
  assert.equal(index.build(), first);
  await first;
  assert.equal(embedder.loads, 1);
  assert.equal(index.isBuilding(), false);
});

test('without the model a build is refused: nothing read, nothing loaded, status unchanged', async () => {
  const { index, reader, embedder, statuses, line } = setup({ files: notes(3), ready: false });
  assert.deepEqual(await index.build(), { outcome: 'refused', reason: 'model-missing' });
  assert.deepEqual([reader.reads, embedder.loads], [[], 0]);
  assert.deepEqual(statuses.map((status) => [status.state, status.modelMissing]), [['idle', true]]);
  assert.deepEqual(line('Index build refused'), { level: 'info', message: 'Index build refused', details: [{ reason: 'model-missing' }] });
});

test('a build waits for resolved before it reads, with no progress while it waits', async () => {
  const { index, reader, statuses } = setup({ files: notes(2) });
  reader.ready = false;
  const build = index.build();
  await settle();
  assert.deepEqual(reader.reads, []);
  assert.equal(statuses.at(-1).state, 'indexing');
  assert.equal(statuses.at(-1).progress, undefined);
  assert.equal(statusText(statuses.at(-1)), "Waiting for Obsidian's metadata.");
  reader.resolve();
  await build;
  assert.equal(reader.reads.length, 2);
  assert.equal(reader.listenerCount(), 0);
});

test('without resolved the build goes on after 30 s and skips the note without metadata', async () => {
  const { index, reader, timers, line } = setup({ files: notes(2) });
  reader.ready = false;
  reader.noMetadata.add('N/01.md');
  const build = index.build();
  await settle();
  timers.advance(METADATA_WAIT_MS - 1);
  await settle();
  assert.deepEqual(reader.reads, []);
  timers.advance(1);
  await build;
  assert.equal(index.status().lastRun.skipped.noMetadata, 1);
  assert.equal(index.status().counts.notes, 1);
  assert.equal(typeof line("Waiting for Obsidian's metadata").details[0].ms, 'number');
});

test('the status goes from not built to ready, with progress from 0 of 40 to 40 of 40', async () => {
  const { index, statuses } = setup({ files: notes(40) });
  assert.equal(index.status().state, 'idle');
  await index.build();
  const progress = statuses.filter((status) => status.progress).map((status) => status.progress.done);
  assert.equal(statuses[0].progress, undefined);
  assert.deepEqual(progress, Array.from({ length: 41 }, (_, i) => i));
  const last = statuses.at(-1);
  assert.equal(last.state, 'ready');
  assert.deepEqual(last.counts, { notes: 40, sections: 40 });
  assert.equal(last.notIndexed, 0);
  assert.equal(last.updatedAt, '2026-12-07T11:42:00.000Z');
  assert.equal(last.bytes, 40 * 1536);
  assert.match(statusText(last), /^Ready: 40 notes, 40 sections, 61 KB in memory\. Updated .+\.$/);
});

test('batches hold 16 texts; a frontmatter-only note is stored with no sections', async () => {
  const { index, embedder, store } = setup({ files: { ...notes(20), 'leer.md': '---\nstatus: x\n---\n' } });
  await index.build();
  assert.deepEqual(embedder.batches.map((batch) => batch.length), [BATCH_SIZE, 4]);
  assert.equal(store.hasNote('leer.md'), true);
  assert.deepEqual(index.status().counts, { notes: 21, sections: 20 });
  assert.equal(index.status().notIndexed, 0);
});

test('the embedded text holds the metadata and only the indexed properties', async () => {
  const { index, embedder, store, indexProperties } = setup({
    files: { 'F/Lakehouse.md': '---\nsummary: Kurz\nowner: Anna\n---\n\n## Vorteile\n\nText.' },
  });
  await indexProperties(['summary']);
  await index.build();
  assert.deepEqual(embedder.batches, [['Title: Lakehouse\nSection: Vorteile\nsummary: Kurz\n\nText.']]);
  const [section] = store.sectionsOf('F/Lakehouse.md');
  assert.deepEqual(section.headings, [{ text: 'Vorteile', ordinal: 1 }]);
  assert.deepEqual([section.part, section.lines], [null, [7, 7]]);
  assert.match(section.hash, /^[0-9a-f]{64}$/);
});

test('a text of 512 tokens counts as cut', async () => {
  const { index, embedder, line } = setup({ files: { 'a.md': fixtureText('de-en.md') } });
  embedder.tokens = (text) => (text.includes('def transform_0') ? 512 : 511);
  await index.build();
  assert.equal(index.status().lastRun.cut, 1);
  assert.deepEqual(line('Text cut at the token limit'), {
    level: 'debug',
    message: 'Text cut at the token limit',
    details: [{ path: 'a.md', part: null, inputLength: 512 }],
  });
  // What a sink writes: no detail name may look like a secret to the core redaction.
  assert.deepEqual(redactValue(line('Text cut at the token limit').details[0]), { path: 'a.md', part: null, inputLength: 512 });
});

test('rebuilding drops notes that are gone or excluded without a scope event', async () => {
  const { index, vault, store } = setup({ files: notes(3) });
  await index.build();
  vault.notes.splice(0, 1);
  await index.build();
  assert.deepEqual(store.paths(), ['N/01.md', 'N/02.md']);
});

// --- cancel ------------------------------------------------------------------------------------

test('cancel keeps completed notes, drops a note with parts in two batches, and leaves ready', async () => {
  const { index, embedder, store, line } = setup({ files: { 'a.md': sectioned(10), 'b.md': sectioned(10), 'c.md': 'c' } });
  embedder.hold = true;
  const build = index.build();
  await settle();
  index.cancel();
  embedder.release();
  assert.deepEqual(await build, { outcome: 'cancelled' });
  assert.deepEqual(store.paths(), ['a.md']);
  assert.equal(embedder.batches.length, 1);
  const status = index.status();
  assert.equal(status.state, 'ready');
  assert.deepEqual([status.lastRun.outcome, status.lastRun.by], ['cancelled', 'user']);
  assert.match(statusText(status), /^Cancelled after 1 of 3 notes\. In the index: 1 note, 10 sections, 15 KB in memory\./);
  assert.deepEqual(line('Index build cancelled').details, [{ by: 'user', done: 1, total: 3 }]);
});

test('cancel before any note was stored leaves idle', async () => {
  const { index, embedder } = setup({ files: { 'a.md': sectioned(20) } });
  embedder.hold = true;
  const build = index.build();
  await settle();
  index.cancel();
  embedder.release();
  await build;
  assert.equal(index.status().state, 'idle');
  assert.equal(index.status().lastRun.outcome, 'cancelled');
  assert.match(statusText(index.status()), /^Cancelled after 0 of 1 note\. 1 note in scope is not indexed\.$/);
});

test('cancel ends the metadata wait once the keyword index has read the vault', async () => {
  // Before that, a cancel lets the keyword read finish first (design D12, tests/vault-index-keywords.test.cjs).
  const { index, reader, timers, keywords } = setup({ files: notes(2) });
  await index.reconcile('load', false);
  assert.equal(keywords.reconciles, 1);
  const before = reader.reads.length;
  reader.ready = false;
  const build = index.build();
  await settle();
  index.cancel();
  assert.deepEqual(await build, { outcome: 'cancelled' });
  assert.equal(timers.pendingCount, 0);
  assert.equal(reader.reads.length, before);
});

// --- failures ----------------------------------------------------------------------------------

test('an unreadable and a stale note are skipped and counted; progress still reaches the total', async () => {
  const { index, reader, store, statuses, entries } = setup({ files: notes(40) });
  reader.reject.add('N/03.md');
  reader.stale.add('N/04.md');
  reader.missing.add('N/05.md');
  await index.build();
  assert.equal(store.counts().notes, 37);
  assert.equal(index.status().lastRun.failed, 2);
  assert.equal(index.status().lastRun.skipped.missing, 1);
  assert.deepEqual(statuses.filter((status) => status.progress).at(-1).progress, { done: 40, total: 40 });
  assert.match(statusText(index.status()), /Last build: 1 skipped, 2 failed\./);
  const warns = entries.filter((entry) => entry.level === 'warn');
  assert.deepEqual(warns.map((entry) => [entry.message, entry.details]), [
    ['A note could not be indexed', [{ kind: 'read-failed' }]],
    ['A note could not be indexed', [{ kind: 'stale-metadata' }]],
  ]);
  assert.deepEqual(entries.filter((entry) => entry.message === 'Note not indexed').map((entry) => [entry.level, entry.details]), [
    ['debug', [{ path: 'N/03.md', kind: 'read-failed' }]],
    ['debug', [{ path: 'N/04.md', kind: 'stale-metadata' }]],
  ]);
});

test('a failed batch fails its notes and the build goes on', async () => {
  const { index, embedder, store, line } = setup({ files: notes(20) });
  embedder.failures = 1;
  assert.deepEqual(await index.build(), { outcome: 'finished' });
  assert.equal(store.counts().notes, 4);
  assert.equal(index.status().lastRun.failed, BATCH_SIZE);
  assert.deepEqual(line('An embedding batch failed'), {
    level: 'warn',
    message: 'An embedding batch failed',
    details: [{ texts: 16, notes: 16, kind: 'EmbeddingCrashed', inARow: 1 }],
  });
});

test('three failed batches in a row end the build with embedding-failed', async () => {
  const { index, embedder, line } = setup({ files: notes(80) });
  embedder.failures = 3;
  assert.deepEqual(await index.build(), { outcome: 'failed' });
  assert.equal(embedder.batches.length, 3);
  assert.equal(index.status().state, 'error');
  assert.equal(index.status().error.code, 'embedding-failed');
  assert.match(statusText(index.status()), /^Failed: The notes could not be embedded\./);
  const failed = line('Index build failed');
  assert.deepEqual([failed.level, failed.details[0]], ['error', { code: 'embedding-failed', reason: 'user' }]);
});

test('a model that cannot be loaded and an unexpected error end the build', async () => {
  const load = setup({ files: notes(2) });
  load.embedder.loadError = new Error('no memory');
  await load.index.build();
  assert.equal(load.index.status().error.code, 'model-load-failed');
  // The model is loaded at the first batch (index-sync design D11): the notes were read, nothing is stored.
  assert.deepEqual([load.embedder.batches, load.store.paths()], [[], []]);

  const broken = setup({ files: notes(2) });
  broken.store.putNote = () => { throw new Error('boom'); };
  await broken.index.build();
  assert.equal(broken.index.status().error.code, 'internal');
  assert.equal(broken.lines('error').includes('Index build failed'), true);
});

// --- scope changes -----------------------------------------------------------------------------

test('an exclude rule after a build removes its notes; removing the rule keeps them out', async () => {
  const { index, store, exclude, line } = setup({ files: { ...notes(2, 'Projekte'), 'a.md': 'a' } });
  await index.build();
  await exclude('folder: Projekte');
  assert.deepEqual(store.paths(), ['a.md']);
  assert.equal(index.status().counts.notes, 1);
  assert.deepEqual(line('Notes removed after a scope change'), {
    level: 'info',
    message: 'Notes removed after a scope change',
    details: [{ removed: 2, cause: 'rules' }],
  });
  await exclude('');
  assert.deepEqual(store.paths(), ['a.md']);
  assert.equal(index.status().notIndexed, 2);
  assert.match(statusText(index.status()), /2 notes in scope are not indexed\./);
});

test('a scope change during a build cancels it and removes what left scope', async () => {
  const { index, embedder, store, exclude } = setup({ files: { ...notes(16, 'Projekte'), ...notes(20, 'Z') } });
  const build = index.build();
  embedder.hold = false;
  const original = embedder.embed;
  embedder.embed = async (texts) => {
    if (embedder.batches.length === 1) embedder.hold = true;
    return original(texts);
  };
  await settle();
  assert.equal(store.counts().notes, 16);
  await exclude('folder: Projekte');
  assert.equal(store.counts().notes, 0);
  embedder.release();
  assert.deepEqual(await build, { outcome: 'cancelled' });
  assert.equal(index.status().lastRun.by, 'scope-change');
  assert.equal(store.paths().some((path) => path.startsWith('Projekte/')), false);
});

test('a scope change while a batch is embedded: the note is not stored, and not named', async () => {
  const { index, embedder, store, exclude, entries, line } = setup({ files: { 'Projekte/a.md': 'Geheim.' } });
  embedder.hold = true;
  embedder.tokens = () => 512;
  const build = index.build();
  await settle();
  await exclude('folder: Projekte');
  embedder.release();
  await build;
  assert.equal(store.hasNote('Projekte/a.md'), false);
  assert.equal(line('Index build cancelled').details[0].by, 'scope-change');
  assert.doesNotMatch(JSON.stringify(entries), /Projekte|Geheim/);
});

test('a note that leaves scope without an event is dropped before it is stored and counted', async () => {
  const { index, embedder, store, scope, line } = setup({ files: { 'a.md': 'a', 'b.md': 'b' } });
  const decide = scope.decide.bind(scope);
  let embedded = false;
  scope.decide = (path) => (embedded && path === 'b.md' ? { inScope: false, reason: 'excluded' } : decide(path));
  const original = embedder.embed;
  embedder.embed = async (texts) => { embedded = true; return original(texts); };
  await index.build();
  assert.deepEqual(store.paths(), ['a.md']);
  assert.equal(line('Index build finished').details[0].outOfScope, 1);
});

test('a change of the indexed properties cancels a build and removes nothing', async () => {
  const { index, reader, embedder, store, indexProperties, lines } = setup({ files: notes(20) });
  await index.build();
  for (const path of store.paths()) reader.files[path] += ' Neu.';
  embedder.hold = true;
  const build = index.build();
  await settle();
  await indexProperties(['status']);
  embedder.release();
  assert.deepEqual(await build, { outcome: 'cancelled' });
  assert.equal(store.counts().notes, 20);
  assert.equal(lines('info').includes('Notes removed after a scope change'), false);
});

test('notIndexed leaves out pending notes', async () => {
  const { index } = setup({ files: { 'a.md': 'a', 'neu.md': 'n' }, unread: ['neu.md'], excludeRules: 'tag: #hr' });
  index.refreshNotIndexed();
  assert.equal(index.status().notIndexed, 1);
});

test('dispose cancels the build, ends the scope subscription and writes nothing more', async () => {
  const { index, embedder, store, exclude, statuses, lines } = setup({ files: notes(20) });
  embedder.hold = true;
  const build = index.build();
  await settle();
  index.dispose();
  const seen = statuses.length;
  embedder.release();
  await build;
  await exclude('folder: N');
  assert.equal(store.counts().notes, 0);
  assert.equal(statuses.length, seen);
  assert.equal(lines('error').length, 0);
  assert.deepEqual(await index.build(), { outcome: 'cancelled' });
});

// --- log points ---------------------------------------------------------------------------------

test('the start and finish lines carry counts only', async () => {
  const { index, line } = setup({ files: { ...notes(2), 'Privat/x.md': 'x' }, excludeRules: 'folder: Privat' });
  await index.build();
  assert.deepEqual(line('Index build started'), {
    level: 'info',
    message: 'Index build started',
    details: [{ inScope: 2, model: DEFAULT_MODEL.id, dimensions: 384, reason: 'user', embed: true }],
  });
  const finished = line('Index build finished');
  assert.equal(finished.level, 'info');
  const { ms, sectionsPerSecond, ...counts } = finished.details[0];
  assert.ok(ms > 0 && sectionsPerSecond > 0);
  assert.deepEqual(counts, {
    notes: 2,
    sections: 2,
    unchanged: 0,
    reused: 0,
    bytes: 2 * 1536,
    skipped: { pending: 0, noMetadata: 0, missing: 0 },
    failed: 0,
    cut: 0,
    outOfScope: 1,
    removed: 0,
    moved: 0,
    reason: 'user',
    embed: true,
  });
  assert.deepEqual(line('Model loaded').level, 'debug');
});

test('at debug no line holds an excluded or pending path or any note text; failed paths are debug only', async () => {
  const body = fixtureText('de-en.md');
  const options = {
    files: { 'a.md': body, 'kaputt.md': body, 'Privat/geheim.md': body, 'ungelesen.md': body },
    unread: ['ungelesen.md'],
    excludeRules: 'folder: Privat\ntag: #hr',
    device: disk(),
  };
  const first = setup(options);
  first.reader.reject.add('kaputt.md');
  first.embedder.tokens = () => 512;
  await first.index.build();
  first.index.dispose();
  const restarted = setup(options);
  await restarted.index.load();
  restarted.device.failWrite = 'quota';
  await restarted.exclude('folder: Privat\nglob: a.md\ntag: #hr');
  await settle();
  restarted.device.failWrite = null;
  await restarted.index.deleteIndex();
  const entries = [...first.entries, ...restarted.entries, ...options.device.log.entries];
  for (const message of ['Index saved', 'Index loaded', 'The index could not be saved', 'Index deleted on this device']) {
    assert.ok(entries.some((e) => e.message === message), message);
  }
  // The scope's own line about a note that left scope names no note either.
  for (const e of [...restarted.entries]) assert.doesNotMatch(JSON.stringify(e), /a\.md|kaputt/);
  const raw = JSON.stringify(entries);
  assert.doesNotMatch(raw, /Privat|geheim|ungelesen/);
  for (const sentence of ['Offene Formate', 'transaction log', 'Zweite Notiz', 'def transform_', 'Lakehouse-Muster']) {
    assert.equal(raw.includes(sentence), false, sentence);
  }
  assert.doesNotMatch(JSON.stringify(entries.filter((entry) => entry.level !== 'debug')), /a\.md|kaputt/);
});

// --- the incremental build ----------------------------------------------------------------------

test('a second build reads and embeds nothing and counts every note as unchanged', async () => {
  const { index, reader, embedder } = setup({ files: notes(5) });
  await index.build();
  const updatedAt = index.status().updatedAt;
  reader.reads.length = 0;
  embedder.batches.length = 0;
  assert.deepEqual(await index.build(), { outcome: 'finished' });
  assert.deepEqual([reader.reads, embedder.batches], [[], []]);
  const run = index.status().lastRun;
  assert.deepEqual([run.unchanged, run.notes, run.sections, run.reused, run.done, run.total], [5, 0, 0, 0, 5, 5]);
  assert.equal(index.status().updatedAt, updatedAt);
  assert.match(statusText(index.status()), /Last build: 5 unchanged\./);
});

test('unchanged but excluded: a stored note that left scope is removed and not read', async () => {
  const device = disk();
  const files = { 'Privat/a.md': 'geheim', 'b.md': 'b' };
  await setup({ files, device }).index.build();
  const restarted = setup({ files, device, excludeRules: 'folder: Privat' });
  await restarted.index.build();
  assert.deepEqual(restarted.store.paths(), ['b.md']);
  assert.deepEqual(restarted.reader.reads, ['b.md']);
});

test('one edited section of five: one text embedded, four vectors reused', async () => {
  const files = { 'a.md': sectioned(5) };
  const { index, reader, embedder, store, line, entries } = setup({ files });
  await index.build();
  const before = Array.from(store.vectorsOf('a.md'));
  embedder.batches.length = 0;
  entries.length = 0;
  reader.files['a.md'] = reader.files['a.md'].replace('Text 2.', 'Text 2, neu geschrieben.');
  await index.build();
  assert.equal(embedder.texts().length, 1);
  assert.match(embedder.texts()[0], /neu geschrieben/);
  const run = index.status().lastRun;
  assert.deepEqual([run.notes, run.sections, run.reused], [1, 5, 4]);
  const after = Array.from(store.vectorsOf('a.md'));
  for (const row of [0, 1, 3, 4]) assert.deepEqual(after.slice(row * 384, (row + 1) * 384), before.slice(row * 384, (row + 1) * 384));
  assert.notDeepEqual(after.slice(2 * 384, 3 * 384), before.slice(2 * 384, 3 * 384));
  assert.deepEqual([line('Index build finished').details[0].reused, line('Index build finished').details[0].bytes], [4, 5 * 1536]);
  assert.match(statusText(index.status()), /Last build: 4 sections reused\./);
});

test('another chunker version: every note is read and only new texts are embedded', async () => {
  const device = disk();
  const files = notes(4);
  await setup({ files, device }).index.build();
  await device.tamper((manifest, records) => ({ manifest: { ...manifest, chunker: CHUNKER_VERSION - 1 }, records }));
  const restarted = setup({ files, device });
  await restarted.index.load();
  assert.deepEqual(restarted.line('The index will be re-split at the next build'), {
    level: 'info', message: 'The index will be re-split at the next build', details: [{ reason: 'chunker' }],
  });
  await restarted.index.build();
  assert.equal(restarted.reader.reads.length, 4);
  assert.equal(restarted.embedder.batches.length, 0);
  assert.equal(restarted.index.status().lastRun.reused, 4);
  assert.equal((await device.saved()).manifest.chunker, CHUNKER_VERSION);
});

test('a change of the indexed properties in the session re-splits; only notes with the property are embedded', async () => {
  const device = disk();
  const files = { 'a.md': '---\nsummary: Kurz\n---\n\nText a.', 'b.md': 'Text b.' };
  const { index, reader, embedder, indexProperties } = setup({ files, device });
  await index.build();
  await indexProperties(['Summary']);
  reader.reads.length = 0;
  embedder.batches.length = 0;
  await index.build();
  assert.deepEqual(reader.reads, ['a.md', 'b.md']);
  assert.equal(embedder.texts().length, 1);
  assert.match(embedder.texts()[0], /summary: Kurz/);
  assert.deepEqual((await device.saved()).manifest.properties, ['summary']);
});

test('a cancelled re-split keeps the old values, and is still pending after a restart', async () => {
  const device = disk();
  const files = notes(20);
  const { index, reader, store, indexProperties } = setup({ files, device });
  await index.build();
  await indexProperties(['status']);
  reader.reads.length = 0;
  const original = reader.read;
  reader.read = async (path) => {
    if (reader.reads.length === 4) index.cancel();
    return original(path);
  };
  assert.deepEqual(await index.build(), { outcome: 'cancelled' });
  assert.equal(reader.reads.length, 5);
  assert.deepEqual(store.builtWith.properties, []);
  index.dispose();
  const restarted = setup({ files, device, indexedProperties: ['status'] });
  await restarted.index.load();
  assert.deepEqual(restarted.line('The index will be re-split at the next build').details, [{ reason: 'properties' }]);
});

test('a note a finished re-split could not split again is read at the next build', async () => {
  const device = disk();
  const files = notes(3);
  const { index, reader, store, indexProperties } = setup({ files, device });
  await index.build();
  await indexProperties(['status']);
  reader.reject.add('N/01.md');
  await index.build();
  assert.deepEqual(store.builtWith.properties, ['status']);
  assert.equal(store.hasNote('N/01.md'), true);
  reader.reject.clear();
  reader.reads.length = 0;
  await index.build();
  assert.deepEqual(reader.reads, ['N/01.md']);
});

/** A first build into an empty store, cancelled after the first batch of 16 notes. */
async function cancelledFirstBuild() {
  const device = disk();
  const files = notes(20);
  const first = setup({ files, device });
  const original = first.embedder.embed;
  first.embedder.embed = async (texts) => {
    const result = await original(texts);
    first.index.cancel();
    return result;
  };
  assert.deepEqual(await first.index.build(), { outcome: 'cancelled' });
  first.embedder.embed = original;
  assert.equal(first.store.counts().notes, 16);
  return { device, files, first };
}

test('cancelled first build, then a restart: no re-split planned, stored notes are skipped', async () => {
  const { device, files } = await cancelledFirstBuild();
  const restarted = setup({ files, device });
  await restarted.index.load();
  assert.equal(restarted.line('The index will be re-split at the next build'), undefined);
  await restarted.index.build();
  // Every note is read once for the keyword index; only the four missing ones are embedded.
  assert.equal(new Set(restarted.reader.reads).size, 20);
  assert.equal(restarted.embedder.texts().length, 4);
  assert.equal(restarted.index.status().lastRun.unchanged, 16);
});

test('cancelled first build, then a build in the same session: stored notes are skipped, no re-split', async () => {
  const { first } = await cancelledFirstBuild();
  first.reader.reads.length = 0;
  await first.index.build();
  assert.equal(first.reader.reads.length, 4);
  assert.equal(first.index.status().lastRun.unchanged, 16);
});

test('cancelled first build, then another indexed property: the next build re-splits', async () => {
  const { first } = await cancelledFirstBuild();
  await first.indexProperties(['status']);
  first.reader.reads.length = 0;
  first.embedder.batches.length = 0;
  await first.index.build();
  assert.equal(first.reader.reads.length, 20);
  assert.equal(first.embedder.texts().length, 4);
  assert.equal(first.index.status().lastRun.unchanged, 0);
});

test('a build during the load waits for it and skips what the load brought back', async () => {
  const device = disk();
  const files = notes(3);
  await setup({ files, device }).index.build();
  const restarted = setup({ files, device });
  restarted.reader.ready = false;
  const load = restarted.index.load();
  const build = restarted.index.build();
  await settle();
  assert.equal(restarted.index.status().state, 'loading');
  assert.deepEqual([restarted.reader.reads, restarted.embedder.loads], [[], 0]);
  restarted.reader.ready = true;
  restarted.reader.resolve();
  await load;
  assert.deepEqual(await build, { outcome: 'finished' });
  assert.deepEqual([[...restarted.reader.reads].sort(), restarted.embedder.loads], [Object.keys(files), 0]);
  assert.equal(restarted.index.status().lastRun.unchanged, 3);
});

// --- the model loads only when something must be embedded (index-sync design D11) ------------------

test('an unchanged second build, a build where every part is reused and one with only removals never load the model', async () => {
  const { index, embedder, reader, vault, store } = setup({ files: notes(3) });
  await index.build();
  assert.equal(embedder.loads, 1);
  await index.build();
  assert.equal(embedder.loads, 1, 'nothing changed');
  reader.stamps.set('N/00.md', { mtime: 2000, size: 99 }); // read again, same text: every vector is reused
  await index.build();
  assert.equal(index.status().lastRun.reused, 1);
  assert.equal(embedder.loads, 1, 'all parts reused');
  vault.notes.splice(1, 1);
  await index.build();
  assert.deepEqual(store.paths(), ['N/00.md', 'N/02.md']);
  assert.equal(embedder.loads, 1, 'removals only');
});

test('a build with one changed section loads the model once', async () => {
  const { index, embedder, reader, files, entries } = setup({ files: notes(40) });
  await index.build();
  entries.length = 0;
  files['N/07.md'] = 'Ein neuer Satz.';
  await index.build();
  assert.equal(embedder.loads, 2);
  assert.equal(reader.reads.filter((path) => path === 'N/07.md').length, 2);
  assert.equal(entries.filter((e) => e.message === 'Model loaded').length, 1);
});

test('a model that cannot load still ends the build with model-load-failed', async () => {
  const { index, embedder } = setup({ files: notes(2) });
  embedder.loadError = new Error('no wasm');
  assert.deepEqual(await index.build(), { outcome: 'failed' });
  assert.equal(index.status().error.code, 'model-load-failed');
});

test('a note whose file is deleted while its batch is embedded is not stored', async () => {
  const { index, embedder, reader, store } = setup({ files: { 'a.md': 'a', 'b.md': 'b' } });
  embedder.hold = true;
  const build = index.build();
  await settle();
  reader.missing.add('a.md');
  embedder.release();
  await build;
  assert.deepEqual(store.paths(), ['b.md']);
  assert.equal(index.status().lastRun.skipped.missing, 1);
});
