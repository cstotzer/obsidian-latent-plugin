// The build, the scope reaction, the status and the log points (vault-index spec; section-index
// design D8 to D11): a real IndexScope over fake ports, a fake reader and a fake embedder.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { storeWith } = require('./helpers/settings-store.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { fakeVaultNotes } = require('./helpers/fake-vault-notes.cjs');
const { fakeExcludedFiles } = require('./helpers/fake-excluded-files.cjs');
const { fakeNoteReader } = require('./helpers/fake-note-reader.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');
const { noteContent, fixtureText } = require('./helpers/note-cache.cjs');

const { VaultIndex, METADATA_WAIT_MS, BATCH_SIZE } = loadSource('core/vault-index/vault-index.ts');
const { MemorySectionStore } = loadSource('core/vault-index/store.ts');
const { statusText } = loadSource('core/vault-index/status-message.ts');
const { IndexScope } = loadSource('core/index-scope/scope.ts');
const { parseRuleLines } = loadSource('core/index-scope/rules.ts');
const { DEFAULT_MODEL } = loadSource('core/embedding/catalog.ts');
const { redactValue } = loadSource('core/diagnostics/redact.ts');
const { NobleSha256Factory } = loadSource('adapters/embedding/sha256.ts');

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };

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

function setup({ files = {}, unread = [], excludeRules = '', ready = true } = {}) {
  const settings = storeWith(excludeRules ? { excludeRules: parseRuleLines(excludeRules).lines } : null);
  const vault = fakeVaultNotes(
    Object.keys(files).map((path) => (unread.includes(path) ? { path, unread: true } : { path, ...noteContent(path, files[path]) })),
  );
  const scope = new IndexScope({
    settings: { get: () => settings.get('indexScope'), subscribe: (listener) => settings.subscribe('indexScope', listener) },
    vault,
    excluded: fakeExcludedFiles(),
    log: recordingLog().log,
    now: () => 0,
  });
  const reader = fakeNoteReader(files);
  const embedder = fakeEmbedder();
  const store = new MemorySectionStore(DEFAULT_MODEL.id, DEFAULT_MODEL.dimensions);
  const timers = fakeTimers();
  const { log, entries } = recordingLog();
  const model = { ready, checks: 0, isReady: async () => { model.checks++; return model.ready; } };
  let clock = 0;
  const index = new VaultIndex({
    reader,
    vault,
    scope,
    model,
    entry: DEFAULT_MODEL,
    embedder,
    store,
    sha256: new NobleSha256Factory(),
    timers,
    now: () => (clock += 100),
    date: () => new Date('2026-12-07T11:42:00Z'),
    log,
  });
  const statuses = [];
  index.subscribe((status) => statuses.push(status));
  const exclude = (text) => settings.update('indexScope', (value) => { value.excludeRules = parseRuleLines(text).lines; });
  const indexProperties = (names) => settings.update('indexScope', (value) => { value.indexedProperties = names; });
  const lines = (level) => entries.filter((entry) => entry.level === level).map((entry) => entry.message);
  const line = (message) => entries.find((entry) => entry.message === message);
  return { index, reader, vault, scope, embedder, store, timers, model, entries, statuses, exclude, indexProperties, lines, line };
}

/** `count` one-section notes under `folder`. */
const notes = (count, folder = 'N') =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`${folder}/${String(i).padStart(2, '0')}.md`, `Satz ${folder} ${i}.`]));
/** A note with `count` sections, so with `count` texts to embed. */
const sectioned = (count) => Array.from({ length: count }, (_, i) => `# H${i}\n\nText ${i}.`).join('\n\n');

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
  assert.deepEqual([reader.reads, embedder.loads, statuses], [[], 0, []]);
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
  assert.match(statusText(last), /^Ready: 40 notes, 40 sections\. Updated .+\.$/);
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
  assert.match(statusText(status), /^Cancelled after 1 of 3 notes\. In the index: 1 note, 10 sections\./);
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

test('cancel ends the metadata wait', async () => {
  const { index, reader, timers } = setup({ files: notes(2) });
  reader.ready = false;
  const build = index.build();
  await settle();
  index.cancel();
  assert.deepEqual(await build, { outcome: 'cancelled' });
  assert.equal(timers.pendingCount, 0);
  assert.deepEqual(reader.reads, []);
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
  assert.deepEqual([failed.level, failed.details[0]], ['error', { code: 'embedding-failed' }]);
});

test('a model that cannot be loaded and an unexpected error end the build', async () => {
  const load = setup({ files: notes(2) });
  load.embedder.loadError = new Error('no memory');
  await load.index.build();
  assert.equal(load.index.status().error.code, 'model-load-failed');
  assert.deepEqual(load.reader.reads, []);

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
  const { index, embedder, store, indexProperties, lines } = setup({ files: notes(20) });
  await index.build();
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
    details: [{ inScope: 2, model: DEFAULT_MODEL.id, dimensions: 384 }],
  });
  const finished = line('Index build finished');
  assert.equal(finished.level, 'info');
  const { ms, sectionsPerSecond, ...counts } = finished.details[0];
  assert.ok(ms > 0 && sectionsPerSecond > 0);
  assert.deepEqual(counts, {
    notes: 2,
    sections: 2,
    skipped: { pending: 0, noMetadata: 0, missing: 0 },
    failed: 0,
    cut: 0,
    outOfScope: 1,
  });
  assert.deepEqual(line('Model loaded').level, 'debug');
});

test('at debug no line holds an excluded or pending path or any note text; failed paths are debug only', async () => {
  const body = fixtureText('de-en.md');
  const { index, reader, embedder, entries } = setup({
    files: { 'a.md': body, 'kaputt.md': body, 'Privat/geheim.md': body, 'ungelesen.md': body },
    unread: ['ungelesen.md'],
    excludeRules: 'folder: Privat\ntag: #hr',
  });
  reader.reject.add('kaputt.md');
  embedder.tokens = () => 512;
  await index.build();
  const raw = JSON.stringify(entries);
  assert.doesNotMatch(raw, /Privat|geheim|ungelesen/);
  for (const sentence of ['Offene Formate', 'transaction log', 'Zweite Notiz', 'def transform_', 'Lakehouse-Muster']) {
    assert.equal(raw.includes(sentence), false, sentence);
  }
  assert.doesNotMatch(JSON.stringify(entries.filter((entry) => entry.level !== 'debug')), /a\.md|kaputt/);
});
