// Related notes (retrieval spec, the related requirements; related-and-read design D1 to D5, D10),
// over German and English notes, a real vector store and a fake embedder that places a text by the
// concepts it speaks of and counts `load` and `embed`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { searchSetup } = require('./helpers/search-setup.cjs');
const { retrievalFiles } = require('./helpers/retrieval-fixtures.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { loadSource } = require('./helpers/load-source.cjs');

const { isSearchError } = loadSource('core/retrieval/errors.ts');
const { RelatedService } = loadSource('core/retrieval/related.ts');

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

const DE = 'Latent DE/Datenqualität.md';
const EN = 'Notes/Data quality.md';
const LAKE = 'Notes/Lakehouse.md';

const files = () => ({ ...retrievalFiles(), [EN]: 'We verify that records are correct before loading them.' });
const many = (count, text = 'zebra') =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`N/${String(i).padStart(2, '0')}.md`, `${text} ${i}`]));

async function relatedSetup({ files: notes = files(), start = true, deps: over = {}, ...options } = {}) {
  const run = await searchSetup({ files: notes, ...options });
  const { log, entries } = recordingLog();
  let ms = 0;
  const deps = { ...run.deps, now: () => (ms += 1), log, ...over };
  const service = new RelatedService(deps);
  if (start) service.start();
  const related = (target, relatedOptions) => service.related(target, relatedOptions);
  const paths = async (target, relatedOptions) => (await related(target, relatedOptions)).results.map((hit) => hit.locator.path);
  return { ...run, relatedService: service, relatedDeps: deps, related, hitPaths: paths, relatedLog: entries };
}

const fails = (expected, reason) => (error) => {
  assert.equal(isSearchError(error) && error.code, expected, String(error));
  if (reason !== undefined) assert.equal(error.reason, reason);
  return true;
};
const untouched = (run) => assert.deepEqual([run.embedder.loads, run.embedder.batches], [0, []]);
const status = (run, over) => ({ vaultIndex: { status: () => ({ ...run.index.status(), ...over }) } });

// --- targets and readiness --------------------------------------------------------------------------

test('before start: not ready, starting', async () => {
  const run = await relatedSetup({ start: false });
  await assert.rejects(run.related({ path: EN }), fails('not-ready', 'starting'));
  await assert.rejects(run.related({ text: 'x' }), fails('not-ready', 'starting'));
});

test('an invalid request is refused before the start is looked at', async () => {
  const run = await relatedSetup({ start: false });
  await assert.rejects(run.related({ path: EN, text: 'x' }), fails('invalid-argument'));
});

test('an excluded target is never used, also when it does not exist', async () => {
  const run = await relatedSetup({ files: { ...files(), 'Privat/a.md': 'zebra' } });
  await run.exclude('folder: Privat');
  await assert.rejects(run.related({ path: 'Privat/a.md' }), fails('excluded'));
  await assert.rejects(run.related({ path: 'Privat/neu.md' }), fails('excluded'));
  await assert.rejects(run.related({ locator: { path: 'Privat/a.md', headings: ['Nope'] } }), fails('excluded'));
  assert.deepEqual(run.reader.reads, []);
});

test('an undecided target is excluded', async () => {
  const run = await relatedSetup();
  await run.exclude('tag: hr');
  run.vault.notes.find((note) => note.path === EN).unread = true;
  await assert.rejects(run.related({ path: EN }), fails('excluded'));
});

test('a path that is not a note in the vault, and an unknown heading, are not found', async () => {
  const run = await relatedSetup();
  await assert.rejects(run.related({ path: 'Notes/data.txt' }), fails('not-found'));
  await assert.rejects(run.related({ path: 'Notes/Missing.md' }), fails('not-found'));
  await assert.rejects(run.related({ locator: { path: EN, headings: ['Does not exist'] } }), fails('not-found'));
});

test('the saved index still loading, or no vectors at all', async () => {
  const run = await relatedSetup();
  const loading = new RelatedService({ ...run.relatedDeps, ...status(run, { state: 'loading' }) });
  loading.start();
  await assert.rejects(loading.related({ path: EN }), fails('not-ready', 'loading'));
  await assert.rejects(loading.related({ text: 'x' }), fails('not-ready', 'loading'));

  const empty = await relatedSetup({ build: false });
  await assert.rejects(empty.related({ path: EN }), fails('not-ready', 'no-vectors'));
  await assert.rejects(empty.related({ text: 'x' }), fails('not-ready', 'no-vectors'));
  untouched(empty);
});

test('a note not stored, or stored with no sections, is not indexed yet and is not embedded', async () => {
  const run = await relatedSetup({ files: { ...files(), 'Empty.md': '' } });
  run.files['New.md'] = 'zebra';
  await assert.rejects(run.related({ path: 'New.md' }), fails('not-ready', 'source-not-indexed'));
  await assert.rejects(run.related({ path: 'Empty.md' }), fails('not-ready', 'source-not-indexed'));
  untouched(run);
});

test('a note or section target answers without the model, also with indexing off', async () => {
  const run = await relatedSetup();
  run.model.change(false);
  assert.ok((await run.hitPaths({ path: EN })).length > 0);
  assert.ok((await run.hitPaths({ locator: { path: EN, headings: [] } })).length > 0);
  const off = new RelatedService({ ...run.relatedDeps, ...status(run, { deviceOff: true, modelMissing: true }) });
  off.start();
  assert.ok((await off.related({ path: EN })).results.length > 0);
  untouched(run);
});

test('free text without the model is model-missing; a failing model is backend-failed', async () => {
  const run = await relatedSetup();
  run.model.change(false);
  await assert.rejects(run.related({ text: 'zebra' }), fails('not-ready', 'model-missing'));
  untouched(run);

  const broken = await relatedSetup();
  broken.embedder.loadError = new Error('no wasm');
  await assert.rejects(broken.related({ text: 'zebra' }), fails('backend-failed'));
  await assert.rejects(broken.related({ text: 'zebra' }), fails('backend-failed'));
  assert.equal(broken.embedder.loads, 1);
  assert.ok((await broken.hitPaths({ path: EN })).length > 0, 'a note target does not need the model');
});

test('text loads the model once over two calls, and once across a search and a related call', async () => {
  const run = await relatedSetup();
  await run.related({ text: 'zebra' });
  await run.related({ text: 'warehouse' });
  assert.equal(run.embedder.loads, 1);

  const both = await relatedSetup();
  await both.search('zebra');
  await both.related({ text: 'zebra' });
  assert.equal(both.embedder.loads, 1);
});

test('a related call can be stopped, also while the text is embedded', async () => {
  const run = await relatedSetup();
  const before = new AbortController();
  before.abort();
  await assert.rejects(run.related({ path: EN }, { signal: before.signal }), fails('aborted'));
  const during = new AbortController();
  const embed = run.embedder.embed;
  run.embedder.embed = async (texts) => {
    during.abort();
    return embed(texts);
  };
  await assert.rejects(run.related({ text: 'zebra' }, { signal: during.signal }), fails('aborted'));
});

// --- ranking and results ----------------------------------------------------------------------------

test('an unlinked German note is found for an English note, by meaning', async () => {
  const run = await relatedSetup();
  const response = await run.related({ path: EN });
  assert.equal(response.mode, 'semantic');
  assert.equal(response.partial, false);
  assert.equal(response.results[0].locator.path, DE);
});

test('free text is ranked against the sections', async () => {
  const run = await relatedSetup();
  assert.equal((await run.hitPaths({ text: 'How do we verify that records are correct?' }, { limit: 2 })).includes(DE), true);
});

test('a note target leaves out the whole note, a section target only that section', async () => {
  const note = '## Setup\n\nzebra setup\n\n## Operations\n\nzebra operations';
  const run = await relatedSetup({ files: { 'a.md': note, 'b.md': 'zebra' } });
  const all = await run.related({ path: 'a.md' }, { level: 'section' });
  assert.deepEqual(all.results.map((hit) => hit.locator.path), ['b.md']);
  const section = await run.related({ locator: { path: 'a.md', headings: ['Setup'] } }, { level: 'section' });
  assert.deepEqual(
    section.results.map((hit) => [hit.locator.path, hit.locator.headings?.join()]).sort(),
    [['a.md', 'Operations'], ['b.md', '']],
  );
  assert.ok((await run.hitPaths({ locator: { path: 'a.md', headings: ['Setup'] } })).includes('a.md'), 'at level note another section may stand for it');
});

test('a note with two subjects finds notes about either', async () => {
  const run = await relatedSetup({
    files: { 'both.md': '## One\n\nlakehouse\n\n## Two\n\nzebra', 'lake.md': 'warehouse', 'quality.md': 'fehler', 'other.md': 'nothing' },
  });
  const paths = await run.hitPaths({ path: 'both.md' });
  assert.deepEqual(paths.slice(0, 2).sort(), ['lake.md', 'quality.md']);
});

test('default level note and limit 10: one hit per note, no heading path, no lines', async () => {
  const run = await relatedSetup({ files: many(30, '## A\n\nzebra\n\n## B\n\nzebra') });
  const { results } = await run.related({ path: 'N/00.md' });
  assert.equal(results.length, 10);
  assert.equal(new Set(results.map((hit) => hit.locator.path)).size, 10);
  for (const hit of results) assert.deepEqual(Object.keys(hit.locator), ['path']);
});

test('the filter applies before ranking; a private property is refused', async () => {
  const notes = many(20);
  for (const i of [3, 7, 11, 19]) notes[`N/${String(i).padStart(2, '0')}.md`] = `---\ntags: [project]\n---\nzebra ${i}`;
  const run = await relatedSetup({ files: notes });
  const paths = await run.hitPaths({ path: 'N/00.md' }, { limit: 3, where: { tag: 'project' } });
  assert.equal(paths.length, 3);
  for (const path of paths) assert.match(path, /N\/(03|07|11|19)\.md/);
  await assert.rejects(run.related({ path: 'N/00.md' }, { where: { property: 'salary', op: 'exists' } }), fails('invalid-argument'));
});

// --- search scopes (retrieval spec "A search or related call can name a search scope") --------------

const SCOPE_NOTES = {
  'Wiki/a.md': '---\nowner: me\n---\nzebra one',
  'Wiki/b.md': '---\nowner: you\n---\nzebra two',
  'Other/c.md': '---\nowner: me\n---\nzebra three',
  'Private/d.md': 'zebra four',
};
const scopedRun = (scopes = [{ name: 'Wiki pages', where: { folder: 'Wiki' } }]) =>
  relatedSetup({ files: SCOPE_NOTES, scopes, excludeRules: 'folder: Private', returnableProperties: ['owner'] });

test('a scope returns only related notes that match its filter, for a note, a section and a text; the case does not matter', async () => {
  const run = await scopedRun();
  assert.deepEqual(await run.hitPaths({ path: 'Other/c.md' }, { scope: 'Wiki pages' }).then((paths) => paths.sort()), ['Wiki/a.md', 'Wiki/b.md']);
  assert.deepEqual(await run.hitPaths({ path: 'Wiki/a.md' }, { scope: ' wiki PAGES ' }), ['Wiki/b.md']);
  assert.deepEqual(await run.hitPaths({ text: 'zebra' }, { scope: 'wiki pages' }).then((paths) => paths.sort()), ['Wiki/a.md', 'Wiki/b.md']);
  assert.deepEqual(await run.hitPaths({ path: 'Other/c.md' }).then((paths) => paths.sort()), ['Wiki/a.md', 'Wiki/b.md']);
});

test('a scope and a filter must both match; a scope never loads the model for a note target', async () => {
  const run = await scopedRun();
  assert.deepEqual(
    await run.hitPaths({ path: 'Other/c.md' }, { scope: 'Wiki pages', where: { property: 'owner', op: 'eq', value: 'me' } }),
    ['Wiki/a.md'],
  );
  assert.deepEqual(await run.hitPaths({ path: 'Other/c.md' }, { scope: 'Wiki pages', where: { folder: 'Other' } }), []);
  assert.equal(run.embedder.loads, 0);
});

test('an unknown, unusable, empty or non-string scope is refused, and a scope over an excluded folder returns nothing', async () => {
  const run = await scopedRun([
    { name: 'Wiki pages', where: { folder: 'Wiki' } },
    { name: 'Private notes', where: { folder: 'Private' } },
    { name: 'Broken', filter: '{ nope' },
  ]);
  for (const scope of ['Nowhere', 'Broken', '', '  ', null, 3]) {
    await assert.rejects(run.related({ path: 'Other/c.md' }, { scope }), fails('invalid-argument'), String(scope));
  }
  assert.deepEqual(await run.hitPaths({ path: 'Other/c.md' }, { scope: 'Private notes' }), []);
  assert.ok(!run.reader.reads.includes('Private/d.md'));
  untouched(run);
});

test('the debug line says a scope applied and no line holds a scope name or a filter', async () => {
  const run = await scopedRun([
    { name: 'Hidden-Name-Anneliese', where: { folder: 'Wiki' } },
    { name: 'Broken-Name-Anneliese', filter: '{ "folder": "Wiki-SECRET" ' },
  ]);
  await run.related({ path: 'Other/c.md' }, { scope: 'hidden-name-anneliese' });
  await run.related({ path: 'Other/c.md' });
  await assert.rejects(run.related({ path: 'Other/c.md' }, { scope: 'Broken-Name-Anneliese' }), fails('invalid-argument'));
  await assert.rejects(run.related({ path: 'Other/c.md' }, { scope: 'Unknown-Name-Anneliese' }), fails('invalid-argument'));
  const [withScope, plain, refused] = run.relatedLog;
  assert.deepEqual([withScope.details[0].scoped, plain.details[0].scoped], [true, false]);
  assert.deepEqual(refused, { level: 'debug', message: 'Related refused', details: [{ code: 'invalid-argument', target: 'invalid' }] });
  assert.doesNotMatch(JSON.stringify([run.relatedLog, run.scopeLogEntries]), /Anneliese|Wiki|SECRET/i);
});

test('a long section is one hit; scores, snippet and keys are as in a search', async () => {
  const long = `## Long\n\n${Array.from({ length: 80 }, (_, i) => `zebra sentence number ${i} of the long section.`).join('\n\n')}`;
  // Off: the test needs a second, distant neighbour, which Normal would drop.
  const run = await relatedSetup({ files: { 'src.md': 'zebra', 'long.md': long, 'other.md': 'nothing at all' }, resultCutoff: 'off' });
  assert.ok(run.store.sectionsOf('long.md').length >= 3);
  const { results } = await run.related({ path: 'src.md' }, { level: 'section' });
  assert.deepEqual(results.map((hit) => hit.locator.path), ['long.md', 'other.md']);
  assert.equal(results[0].score, 1);
  assert.ok(results[1].score > 0 && results[1].score <= results[0].score);
  assert.match(results[0].snippet, /^zebra sentence number 0/);
  assert.deepEqual(Object.keys(results[0]).sort(), ['locator', 'score', 'snippet', 'title']);
  assert.deepEqual(Object.keys(results[0].locator).sort(), ['headings', 'lines', 'path']);
});

test('a hit excluded after indexing is neither returned nor read', async () => {
  const run = await relatedSetup({ files: { 'src.md': 'zebra', 'Privat/b.md': 'zebra', 'c.md': 'zebra' } });
  await run.exclude('folder: Privat');
  assert.deepEqual(await run.hitPaths({ path: 'src.md' }), ['c.md']);
  assert.ok(!run.reader.reads.includes('Privat/b.md'));
});

test('a stale source or notes missing from the index make the answer partial', async () => {
  const run = await relatedSetup();
  run.reader.stamps.set(EN, { mtime: 2000, size: 1 });
  assert.equal((await run.related({ path: EN })).partial, true);
  assert.equal((await run.related({ path: LAKE })).partial, false);
  for (const notIndexed of [5, null]) {
    const missing = new RelatedService({ ...run.relatedDeps, ...status(run, { notIndexed }) });
    missing.start();
    assert.equal((await missing.related({ path: LAKE })).partial, true);
    assert.equal((await missing.related({ text: 'zebra' })).partial, true);
  }
});

// --- logs -------------------------------------------------------------------------------------------

test('one debug line per call with counts and times', async () => {
  const run = await relatedSetup();
  await run.related({ path: EN }, { where: { folder: 'Latent DE' } });
  assert.equal(run.relatedLog.length, 1);
  const [{ level, message, details }] = run.relatedLog;
  assert.deepEqual([level, message], ['debug', 'Related']);
  const { ms, candidates, ...rest } = details[0];
  assert.deepEqual(rest, {
    target: 'path', level: 'note', limit: 10, filters: ['folder'], scoped: false, returned: 1, dropped: 0, unread: 0,
    partial: false, modelLoaded: false, textCut: false,
    relevance: 'normal', belowFloor: 0, belowDrop: 0, cut: 0, topSimilarity: 1,
  });
  assert.equal(candidates, 1);
  assert.deepEqual(Object.keys(ms), ['embed', 'vector', 'snippets', 'total']);
});

test('refusals log at debug with code, target kind and reason; failures at warn', async () => {
  const run = await relatedSetup();
  await assert.rejects(run.related({ path: 'Notes/Missing.md' }));
  await assert.rejects(run.related({ nonsense: true }));
  run.model.change(false);
  await assert.rejects(run.related({ text: 'zebra' }));
  assert.deepEqual(run.relatedLog, [
    { level: 'debug', message: 'Related refused', details: [{ code: 'not-found', target: 'path' }] },
    { level: 'debug', message: 'Related refused', details: [{ code: 'invalid-argument', target: 'invalid' }] },
    { level: 'debug', message: 'Related refused', details: [{ code: 'not-ready', target: 'text', reason: 'model-missing' }] },
  ]);

  const broken = await relatedSetup();
  broken.embedder.loadError = new TypeError('secret detail');
  await assert.rejects(broken.related({ text: 'zebra' }));
  assert.deepEqual(broken.relatedLog, [
    { level: 'warn', message: 'Related failed', details: [{ code: 'backend-failed', target: 'text', kind: 'TypeError' }] },
  ]);
  const internal = new RelatedService({ ...broken.relatedDeps, vaultIndex: { status: () => { throw new RangeError('secret'); } } });
  internal.start();
  await assert.rejects(internal.related({ path: EN }), fails('internal'));
  assert.deepEqual(broken.relatedLog.at(-1).details, [{ code: 'internal', target: 'path', kind: 'RangeError' }]);
});

test('no line holds a word of the text or a path', async () => {
  const run = await relatedSetup({ files: { 'Privat/Gehalt.md': 'zebra', 'a.md': 'zebra' } });
  await run.related({ text: 'Gehaltsverhandlung Anneliese zebra' });
  await run.related({ path: 'a.md' });
  await run.exclude('folder: Privat');
  await assert.rejects(run.related({ path: 'Privat/Gehalt.md' }));
  assert.doesNotMatch(JSON.stringify(run.relatedLog), /Gehalt|Anneliese|Privat|zebra|\.md/);
});

// --- the relevance cutoff (search-cutoff design Q5, Q9) ----------------------------------------------

/** A vector at cosine `similarity` to the note `source` (and to a free text). */
const at = (similarity) => {
  const vector = new Float32Array(384);
  vector[0] = similarity;
  vector[1] = Math.sqrt(1 - similarity * similarity);
  return vector;
};
const bySimilarity = (text) => {
  const marked = /sim(\d{3})/.exec(text);
  return at(marked ? Number(marked[1]) / 1000 : 1);
};
const cutoffSetup = (notes, options) => relatedSetup({ files: notes, vectorFor: bySimilarity, ...options });
const NEIGHBOURS = { 'source.md': 'source', 'close.md': 'sim950', 'distant.md': 'sim860' };
const FAR = { 'source.md': 'source', 'a.md': 'sim500', 'b.md': 'sim400' };

test('a note target returns only the close neighbour, and a section target the same way', async () => {
  const run = await cutoffSetup(NEIGHBOURS);
  const response = await run.related({ path: 'source.md' });
  assert.deepEqual(response.results.map((hit) => hit.locator.path), ['close.md']);
  assert.equal(response.cut, 1);
  assert.deepEqual(await run.hitPaths({ locator: { path: 'source.md', headings: [] } }), ['close.md']);
});

test('a note whose neighbours are all far still returns its best', async () => {
  const run = await cutoffSetup(FAR);
  assert.deepEqual(await run.hitPaths({ path: 'source.md' }), ['a.md']);
});

test('a free text below the floor returns nothing, as a complete answer', async () => {
  const run = await cutoffSetup({ 'a.md': 'sim790', 'b.md': 'sim700' });
  const response = await run.related({ text: 'Wie backe ich Sauerteigbrot?' });
  assert.deepEqual([response.results, response.partial], [[], false]);
  assert.equal(response.cut, 2);
});

test('a free text at the floor passes within the drop', async () => {
  const run = await cutoffSetup({ 'a.md': 'sim900', 'b.md': 'sim840', 'c.md': 'sim820' });
  assert.deepEqual(await run.hitPaths({ text: 'x' }), ['a.md', 'b.md']);
});

test('off: every candidate, no cut', async () => {
  const run = await cutoffSetup(NEIGHBOURS, { resultCutoff: 'off' });
  const response = await run.related({ path: 'source.md' });
  assert.deepEqual(response.results.map((hit) => hit.locator.path), ['close.md', 'distant.md']);
  assert.ok(!('cut' in response));
});

test('the debug line holds the cutoff counts and the rounded best similarity, no path and no text', async () => {
  const run = await cutoffSetup({ 'Ordner/source.md': 'Anneliese source', 'Ordner/b.md': 'sim868', 'c.md': 'sim500' });
  await run.related({ path: 'Ordner/source.md' });
  await run.related({ text: 'Gehaltsverhandlung' });
  const [note, text] = run.relatedLog.filter((entry) => entry.message === 'Related').map((entry) => entry.details[0]);
  assert.deepEqual([note.relevance, note.belowFloor, note.belowDrop, note.cut, note.topSimilarity], ['normal', 0, 1, 1, 0.87]);
  // The text is the query: it is the source note's own direction.
  assert.deepEqual([text.relevance, text.topSimilarity], ['normal', 1]);
  assert.ok(text.belowFloor > 0);
  assert.doesNotMatch(JSON.stringify(run.relatedLog), /Gehaltsverhandlung|Anneliese|Ordner|\.md/);
});

// --- a call names its own level (search-cutoff-api design Q3) ---------------------------------------

const relatedLines = (run) => run.relatedLog.filter((entry) => entry.message === 'Related').map((entry) => entry.details[0]);

test('`all` over a setting of normal returns every candidate, with no band and no cut', async () => {
  const run = await cutoffSetup(NEIGHBOURS);
  const response = await run.related({ path: 'source.md' }, { relevance: 'all' });
  assert.deepEqual(response.results.map((hit) => hit.locator.path), ['close.md', 'distant.md']);
  assert.ok(response.results.every((hit) => !('band' in hit)));
  assert.ok(!('cut' in response));
  assert.equal(relatedLines(run)[0].relevance, 'off');
});

test('`strict` over off returns the hits of the setting at strict, and does not change the next call', async () => {
  const notes = { 'a.md': 'sim900', 'b.md': 'sim840', 'c.md': 'sim810' };
  const strict = await cutoffSetup(notes, { resultCutoff: 'strict' });
  const expected = await strict.related({ text: 'x' });
  const run = await cutoffSetup(notes, { resultCutoff: 'off' });
  assert.deepEqual(await run.related({ text: 'x' }, { relevance: 'strict' }), expected);
  await run.related({ text: 'x' });
  assert.deepEqual(relatedLines(run).map((line) => line.relevance), ['strict', 'off']);
});
