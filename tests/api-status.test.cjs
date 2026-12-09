// The API's status (public-api design D5): the table of states, `semantic`, the counts of the keyword
// index and the API's own error codes. Nothing else of core's status gets through.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { assertPlain } = require('./helpers/plain-data.cjs');
const { setup, disk, notes } = require('./helpers/index-setup.cjs');
const { searchSetup } = require('./helpers/search-setup.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');

const { mapStatus } = loadSource('api/status.ts');
const { SearchService } = loadSource('core/retrieval/search.ts');
const { KeywordIndex } = loadSource('core/retrieval/keyword-index.ts');
const { createLatentV1 } = loadSource('api/latent-v1.ts');
const { createLatentError } = loadSource('../packages/obsidian-latent/src/errors.ts');

const core = (change = {}) => ({
  state: 'ready',
  counts: { notes: 7, sections: 20 },
  notIndexed: 1,
  keywordNotIndexed: 0,
  bytes: 4096,
  modelMissing: false,
  unsaved: true,
  paused: true,
  deviceOff: true,
  lastRun: { outcome: 'finished' },
  running: { kind: 'sync', reason: 'events', notice: false },
  ...change,
});
const status = ({ started = true, keywordOnly = null, counts = { notes: 3, sections: 9 }, keywordsBuilt = true, ...change } = {}) =>
  mapStatus({ started, status: core(change), counts, keywordOnly, keywordsBuilt });

test('before Latent started: starting, no meaning search', () => {
  const answer = status({ started: false, state: 'idle', counts: { notes: 0, sections: 0 } });
  assert.deepStrictEqual(answer, { state: 'starting', counts: { notes: 0, sections: 0 }, semantic: false });
});

test('while the saved index loads: starting', () => {
  assert.equal(status({ state: 'loading', keywordOnly: 'loading' }).state, 'starting');
});

test('indexing, with progress once it is known', () => {
  assert.equal('progress' in status({ state: 'indexing' }), false);
  const answer = status({ state: 'indexing', progress: { done: 50, total: 200 } });
  assert.equal(answer.state, 'indexing');
  assert.deepStrictEqual(answer.progress, { done: 50, total: 200 });
});

test('idle and ready are ready', () => {
  assert.equal(status({ state: 'idle' }).state, 'ready');
  assert.equal(status({ state: 'ready' }).state, 'ready');
});

test('an error carries the API code and its fixed message', () => {
  const codes = { 'model-load-failed': 'backend-failed', 'embedding-failed': 'backend-failed', 'load-failed': 'internal', internal: 'internal' };
  for (const [held, code] of Object.entries(codes)) {
    const answer = status({ state: 'error', error: { code: held, message: 'something of core' } });
    assert.equal(answer.state, 'error', held);
    assert.deepStrictEqual(answer.error, { code, message: createLatentError(code).message }, held);
  }
});

test('an error left standing while a run goes on is not reported with it', () => {
  assert.equal('error' in status({ state: 'indexing', error: { code: 'internal', message: 'x' } }), false);
});

test('counts come from the keyword index, updatedAt from core, internals stay out', () => {
  const answer = status({ updatedAt: '2026-12-08T10:00:00.000Z' });
  assert.deepStrictEqual(answer, {
    state: 'ready',
    counts: { notes: 3, sections: 9 },
    updatedAt: '2026-12-08T10:00:00.000Z',
    semantic: true,
  });
  assertPlain(answer);
});

/** `semantic` follows core's own answer about whether a search would rank by meaning. */
function reasonOf({ model, sections, deviceOff }) {
  const service = new SearchService({
    vaultIndex: { status: () => core({ state: 'ready', deviceOff }) },
    store: { counts: () => ({ notes: sections, sections }) },
    queryEmbedder: { unavailable: () => (model ? null : 'model-missing') },
  });
  return service.keywordOnlyReason();
}

test('a phone without the model, device off: not semantic', () => {
  assert.equal(status({ keywordOnly: reasonOf({ model: false, sections: 0, deviceOff: true }) }).semantic, false);
});

test('device off with vectors kept and the model there: semantic', () => {
  assert.equal(status({ keywordOnly: reasonOf({ model: true, sections: 12, deviceOff: true }) }).semantic, true);
});

// --- after a load (api-conformance design D5) --------------------------------------------------------

const unread = { keywordsBuilt: false, paused: false, counts: { notes: 0, sections: 0 } };

test('before the keyword index has read the vault: starting, not ready', () => {
  assert.equal(status({ state: 'idle', ...unread }).state, 'starting');
  assert.equal(status({ state: 'ready', ...unread }).state, 'starting');
});

test('paused before the first read: ready, as a pause may last', () => {
  assert.equal(status({ state: 'ready', ...unread, paused: true }).state, 'ready');
});

test('a run and an error are said as they are', () => {
  assert.equal(status({ state: 'indexing', ...unread }).state, 'indexing');
  assert.equal(status({ state: 'error', ...unread }).state, 'error');
});

test('a reload never says ready with nothing to find', async () => {
  const files = notes(3);
  const device = disk();
  await setup({ files, device }).index.build();

  const keywords = new KeywordIndex({ log: recordingLog().log, now: () => 0, indexedProperties: () => new Set() });
  const run = setup({ files, device, keywords });
  const timers = fakeTimers();
  const { v1 } = createLatentV1({
    search: { search: null, isStarted: () => true, keywordOnlyReason: () => null },
    related: null,
    sections: null,
    vaultIndex: run.index,
    keywords,
    scope: run.scope,
    linkText: null,
    timers,
    now: () => 0,
    log: recordingLog().log,
  });
  const heard = [];
  v1.onStatusChange((next) => {
    heard.push(next);
  });
  const seen = [];
  run.index.subscribe(() => seen.push(v1.status()));

  await run.index.load();
  assert.equal(v1.status().state, 'starting', 'loaded, the keyword index not read yet');
  await run.index.reconcile('load');
  timers.advance(5_000);

  for (const next of [...heard, ...seen]) {
    assert.ok(next.state !== 'ready' || next.counts.notes > 0, JSON.stringify(next));
  }
  const last = heard.at(-1);
  assert.equal(last.state, 'ready');
  assert.deepEqual(last.counts, keywords.stats());
  assert.equal(last.counts.notes, 3);
});

test('a cancel of the first run after a load: ready with the keyword index counts, and keyword search finds a note', async () => {
  const files = { 'Tiere/Zebrafink.md': 'Der Zebrafink singt.', 'Tiere/Amsel.md': 'Die Amsel pfeift.', 'Tiere/Star.md': 'Der Star spottet.' };
  const device = disk();
  await setup({ files, device }).index.build();

  const run = await searchSetup({ files, device, build: false });
  const timers = fakeTimers();
  const { v1 } = createLatentV1({
    search: run.service,
    related: null,
    sections: null,
    vaultIndex: run.index,
    keywords: run.keywords,
    scope: run.scope,
    linkText: { linkText: (path) => path.replace(/\.md$/, '') },
    timers,
    now: () => 0,
    log: recordingLog().log,
  });
  const heard = [];
  v1.onStatusChange((next) => {
    heard.push(next);
  });
  const seen = [];
  run.index.subscribe(() => seen.push(v1.status()));

  await run.index.load();
  assert.equal(v1.status().state, 'starting');
  // The user cancels while the first run reads notes.
  const read = run.reader.read;
  let cancelled = false;
  run.reader.read = (path) => {
    if (!cancelled) {
      cancelled = true;
      run.index.cancel();
    }
    return read(path);
  };
  const result = await run.index.reconcile('load');
  assert.equal(result.outcome, 'cancelled');
  timers.advance(5_000);

  for (const next of [...heard, ...seen]) {
    assert.ok(next.state !== 'ready' || next.counts.notes > 0, JSON.stringify(next));
  }
  const last = v1.status();
  assert.equal(last.state, 'ready');
  assert.deepEqual(last.counts, run.keywords.stats());
  assert.equal(last.counts.notes, 3);
  assert.equal(heard.at(-1).state, 'ready');
  const found = await v1.search('Zebrafink', { mode: 'keyword' });
  assert.ok(found.results.some((hit) => hit.locator.path === 'Tiere/Zebrafink.md'));
});
