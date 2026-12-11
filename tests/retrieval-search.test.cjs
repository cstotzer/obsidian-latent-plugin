// The search service (retrieval spec; hybrid-search design D1, D6, D7, D8, D11, D12), over German and
// English notes, a real keyword index and vector store, and a fake embedder.
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { searchSetup } = require('./helpers/search-setup.cjs');
const { loadSource } = require('./helpers/load-source.cjs');

const { isSearchError } = loadSource('core/retrieval/errors.ts');
const { SearchService } = loadSource('core/retrieval/search.ts');
const { SearchScopes } = loadSource('core/retrieval/search-scopes.ts');

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

const TICKETS = 'Notes/Tickets.md';
const DE = 'Latent DE/Datenqualität.md';

const code = (expected) => (error) => {
  assert.equal(isSearchError(error) && error.code, expected, String(error));
  return true;
};
const many = (count, text = 'zebra') => Object.fromEntries(Array.from({ length: count }, (_, i) => [`N/${String(i).padStart(2, '0')}.md`, `${text} ${i}`]));
const warns = (run) => run.searchLog.filter((entry) => entry.level === 'warn');

// --- the rankings -----------------------------------------------------------------------------------

test('an exact code is found by keyword and ranks first in the default mode', async () => {
  const run = await searchSetup();
  const response = await run.search('DQ-4711');
  assert.equal(response.mode, 'hybrid');
  assert.equal(response.results[0].locator.path, TICKETS);
  assert.match(response.results[0].snippet, /DQ-4711/);
});

test('a paraphrase is found by meaning', async () => {
  const run = await searchSetup();
  const query = 'how do I verify that records are correct';
  assert.ok((await run.paths(query)).includes(DE));
  assert.ok((await run.paths(query, { mode: 'semantic' })).slice(0, 1).includes(DE));
  assert.ok(!(await run.paths(query, { mode: 'keyword' })).includes(DE));
});

test('a section found by both rankings ranks above one found by one', async () => {
  const run = await searchSetup({ files: { 'a.md': 'zebra crossing', 'b.md': 'crossing only' } });
  // The order of the fusion, not the cutoff: `crossing` alone carries too little of the query's weight.
  assert.deepEqual(await run.paths('zebra crossing', { relevance: 'all' }), ['a.md', 'b.md']);
});

test('keyword only never loads the model; semantic only says so', async () => {
  const run = await searchSetup();
  assert.equal((await run.search('lakehouse', { mode: 'keyword' })).mode, 'keyword');
  assert.deepEqual([run.embedder.loads, run.embedder.batches], [0, []]);
  assert.equal((await run.search('lakehouse', { mode: 'semantic' })).mode, 'semantic');
});

test('the model is loaded once, by the first search that needs it', async () => {
  const run = await searchSetup();
  assert.equal(run.embedder.loads, 0);
  await run.search('lakehouse');
  await run.search('warehouse');
  assert.equal(run.embedder.loads, 1);
  const lines = run.searchLog.filter((entry) => entry.message === 'Search');
  assert.deepEqual(lines.map((entry) => entry.details[0].modelLoaded), [true, false]);
});

// --- without the model ------------------------------------------------------------------------------

test('without the model: keyword results, semantic is not ready, nothing is loaded', async () => {
  const run = await searchSetup();
  run.model.change(false);
  const response = await run.search('DQ-4711');
  assert.equal(response.mode, 'keyword');
  assert.equal(response.results[0].locator.path, TICKETS);
  await assert.rejects(run.search('DQ-4711', { mode: 'semantic' }), code('not-ready'));
  assert.equal(run.embedder.loads, 0);
  assert.equal(run.service.keywordOnlyReason(), 'model-missing');
});

test('an index without vectors, or one still loading, answers by keyword', async () => {
  const empty = await searchSetup({ build: false });
  await empty.index.reconcile('load', false);
  assert.equal((await empty.search('DQ-4711')).mode, 'keyword');
  assert.equal(empty.service.keywordOnlyReason(), 'no-vectors');
  await assert.rejects(empty.search('DQ-4711', { mode: 'semantic' }), code('not-ready'));

  const run = await searchSetup();
  const loading = new SearchService({ ...run.deps, vaultIndex: { status: () => ({ ...run.index.status(), state: 'loading' }) } });
  loading.start();
  assert.equal((await loading.search('DQ-4711')).mode, 'keyword');
  assert.equal(run.embedder.loads, 0);
});

test('a model that cannot load is tried once; the default search answers by keyword', async () => {
  const run = await searchSetup();
  run.embedder.loadError = Object.assign(new Error('no memory for Gehalt'), { name: 'LoadError' });
  assert.equal((await run.search('lakehouse')).mode, 'keyword');
  assert.equal((await run.search('lakehouse')).mode, 'keyword');
  assert.equal(run.embedder.loads, 1);
  assert.deepEqual(warns(run).map((entry) => [entry.message, entry.details[0]]), [
    ['Search failed', { code: 'backend-failed', modeAsked: 'hybrid', kind: 'LoadError' }],
  ]);
  assert.equal(run.service.keywordOnlyReason(), 'model-failed');
  await assert.rejects(run.search('lakehouse', { mode: 'semantic' }), code('backend-failed'));
  assert.equal(run.embedder.loads, 1);
  run.service.modelChanged();
  run.embedder.loadError = null;
  assert.equal((await run.search('lakehouse')).mode, 'hybrid');
  assert.equal(run.embedder.loads, 2);
});

test('a query that cannot be embedded: keyword in the default mode, and tried again next time', async () => {
  const run = await searchSetup();
  const embed = run.embedder.embed;
  run.embedder.embed = async () => { throw Object.assign(new Error('crash'), { name: 'Crashed' }); };
  assert.equal((await run.search('lakehouse')).mode, 'keyword');
  await assert.rejects(run.search('lakehouse', { mode: 'semantic' }), code('backend-failed'));
  assert.deepEqual(warns(run).map((entry) => entry.details[0].modeAsked), ['hybrid', 'semantic']);
  run.embedder.embed = embed;
  assert.equal((await run.search('lakehouse')).mode, 'hybrid');
});

// --- hits -------------------------------------------------------------------------------------------

test('a section in three parts is one hit with the lines of the whole section', async () => {
  const paragraph = (word) => Array.from({ length: 130 }, () => word).join(' ');
  const files = { 'long.md': `# Lang\n\n${paragraph('zebra')}\n\n${paragraph('lakehouse')}\n\n${paragraph('zebra')}` };
  const run = await searchSetup({ files });
  assert.equal(run.store.sectionsOf('long.md').length, 3);
  const { results } = await run.search('zebra');
  assert.equal(results.length, 1);
  assert.deepEqual(results[0].locator, { path: 'long.md', headings: ['Lang'], lines: [2, 6] });
});

test('a hit carries path, headings, lines, title, snippet and score, and nothing else', async () => {
  const files = { 'Ordner/Zebra.md': '---\nsalary: 5\n---\nintro zebra\n\n# X\n\nzebra one\n\n# X\n\nzebra two' };
  const run = await searchSetup({ files });
  const { results, ...rest } = await run.search('zebra');
  // `cut` is core's name for what the API calls `cut` too; `band` becomes `match`.
  assert.deepEqual(Object.keys(rest).sort(), ['cut', 'mode', 'partial']);
  for (const hit of results) assert.deepEqual(Object.keys(hit).sort(), ['band', 'locator', 'score', 'snippet', 'title']);
  assert.equal(results[0].title, 'Zebra');
  const locators = results.map((hit) => hit.locator).sort((a, b) => a.lines[0] - b.lines[0]);
  assert.deepEqual(locators, [
    { path: 'Ordner/Zebra.md', headings: [], lines: [3, 3] },
    { path: 'Ordner/Zebra.md', headings: ['X'], lines: [7, 7] },
    { path: 'Ordner/Zebra.md', headings: ['X'], headingOrdinals: [2], lines: [11, 11] },
  ]);
  assert.doesNotMatch(JSON.stringify(results), /salary/);
});

test('at level note each note is one hit with only its path in the locator', async () => {
  const files = { 'a.md': '# A\n\nzebra\n\n# B\n\nzebra zebra\n\n# C\n\nzebra', 'b.md': 'zebra' };
  const run = await searchSetup({ files });
  const { results } = await run.search('zebra', { level: 'note' });
  assert.deepEqual(results.map((hit) => hit.locator).sort((a, b) => a.path.localeCompare(b.path)), [{ path: 'a.md' }, { path: 'b.md' }]);
  for (const hit of results) assert.deepEqual(Object.keys(hit).sort(), ['band', 'locator', 'score', 'snippet', 'title']);
  assert.match(results.find((hit) => hit.locator.path === 'a.md').snippet, /zebra/);
});

test('level note still fills the limit when a few notes hold most of the best sections', async () => {
  const big = Array.from({ length: 80 }, (_, i) => `# H${i}\n\nzebra zebra`).join('\n\n');
  const run = await searchSetup({ files: { 'big.md': big, ...many(5) } });
  assert.equal((await run.search('zebra', { level: 'note', limit: 6, mode: 'keyword' })).results.length, 6);
});

test('ten hits by default, scores between 0 and 1 that do not rise', async () => {
  const run = await searchSetup({ files: many(40) });
  const { results } = await run.search('zebra');
  assert.equal(results.length, 10);
  results.forEach((hit, i) => {
    assert.ok(hit.score > 0 && hit.score <= 1);
    if (i > 0) assert.ok(hit.score <= results[i - 1].score);
  });
});

// --- filters and scope ------------------------------------------------------------------------------

test('a filter acts before the limit', async () => {
  const files = many(30);
  for (const path of Object.keys(files).slice(20, 25)) files[path] = `---\ntags: [project]\n---\n${files[path]}`;
  const run = await searchSetup({ files });
  const tagged = Object.keys(files).slice(20, 25);
  for (const mode of ['hybrid', 'semantic', 'keyword']) {
    const hits = await run.paths('zebra', { limit: 3, mode, where: { tag: 'project' } });
    assert.equal(hits.length, 3, mode);
    assert.ok(hits.every((path) => tagged.includes(path)), mode);
  }
});

test('a rule saved after indexing: the note is not returned and not read', async () => {
  const run = await searchSetup({ files: { 'Privat/a.md': 'zebra', 'b.md': 'zebra' } });
  // The index has not removed the note yet.
  run.index.dispose();
  await run.exclude('folder: Privat');
  assert.ok(run.store.hasNote('Privat/a.md'));
  assert.deepEqual(await run.paths('zebra'), ['b.md']);
  assert.deepEqual(run.reader.reads, ['b.md']);
});

test('a stored note whose scope is undecided is not returned', async () => {
  const run = await searchSetup({ files: { 'a.md': 'zebra', 'b.md': 'zebra' }, excludeRules: 'tag: #hr' });
  run.vault.notes.find((note) => note.path === 'a.md').unread = true;
  assert.deepEqual(await run.paths('zebra'), ['b.md']);
  assert.deepEqual(run.reader.reads, ['b.md']);
});

test('a note that left scope while it was read is not returned', async () => {
  const run = await searchSetup({ files: { 'Privat/a.md': 'zebra' } });
  run.index.dispose();
  const read = run.reader.read;
  run.reader.read = async (path) => {
    const result = await read(path);
    await run.exclude('folder: Privat');
    return result;
  };
  assert.deepEqual(await run.paths('zebra'), []);
});

test('a note that is gone is left out and the next hit fills its place; one without metadata has no snippet', async () => {
  const run = await searchSetup({ files: many(5) });
  run.reader.missing.add('N/00.md');
  run.reader.noMetadata.add('N/01.md');
  run.reader.reject.add('N/02.md');
  const { results } = await run.search('zebra', { limit: 4 });
  assert.equal(results.length, 4);
  assert.ok(!results.some((hit) => hit.locator.path === 'N/00.md'));
  for (const path of ['N/01.md', 'N/02.md']) {
    const hit = results.find((candidate) => candidate.locator.path === path);
    assert.deepEqual([hit.snippet, hit.locator.lines], ['', [0, 0]]);
  }
});

// --- partial ----------------------------------------------------------------------------------------

test('a complete index answers partial: false', async () => {
  const run = await searchSetup();
  assert.equal((await run.search('lakehouse')).partial, false);
});

test('partial while the keyword index lacks notes, or has not counted yet', async () => {
  const run = await searchSetup({ build: false });
  assert.equal(run.index.status().keywordNotIndexed, null);
  assert.equal((await run.search('lakehouse')).partial, true);
  run.reader.noMetadata.add(TICKETS);
  await run.index.reconcile('load', false);
  assert.equal((await run.search('lakehouse', { mode: 'keyword' })).partial, true);
});

test('partial when the meaning ranking ran while notes are not in the saved index', async () => {
  const run = await searchSetup();
  run.reader.files['neu.md'] = 'lakehouse';
  run.vault.notes.push({ path: 'neu.md' });
  await run.index.reconcile('events', false);
  assert.equal((await run.search('lakehouse')).partial, true);
  assert.equal((await run.search('lakehouse', { mode: 'keyword' })).partial, false);
});

// --- not ready, stopping, failing -------------------------------------------------------------------

test('a search before start is not ready', async () => {
  const run = await searchSetup({ start: false });
  await assert.rejects(run.search('lakehouse'), code('not-ready'));
  run.service.start();
  assert.ok((await run.search('lakehouse')).results.length > 0);
});

test('an invalid request is refused before anything is read', async () => {
  const run = await searchSetup();
  await assert.rejects(run.search('zebra', { where: { property: 'salary', op: 'exists' } }), code('invalid-argument'));
  await assert.rejects(run.search('  '), code('invalid-argument'));
  assert.deepEqual([run.reader.reads, run.embedder.loads], [[], 0]);
});

test('a returnable property filters', async () => {
  const files = { 'a.md': '---\nstatus: done\n---\nzebra', 'b.md': '---\nstatus: open\n---\nzebra' };
  const run = await searchSetup({ files });
  const scope = { decide: (path) => run.scope.decide(path), isReturnable: (name) => name === 'status' };
  const service = new SearchService({ ...run.deps, scope });
  service.start();
  const { results } = await service.search('zebra', { where: { property: 'status', op: 'eq', value: 'done' } });
  assert.deepEqual(results.map((hit) => hit.locator.path), ['a.md']);
});

// --- search scopes (retrieval spec "A search or related call can name a search scope") --------------

const SCOPE_FILES = {
  'Wiki/a.md': '---\nowner: me\n---\nzebra',
  'Wiki/b.md': '---\nowner: you\n---\nzebra',
  'Other/c.md': '---\nowner: me\n---\nzebra',
  'Private/d.md': 'zebra SECRET-WORD',
};
const WIKI = { name: 'Wiki pages', where: { folder: 'Wiki' } };
const scoped = (scopes = [WIKI]) => searchSetup({ files: SCOPE_FILES, scopes, excludeRules: 'folder: Private', returnableProperties: ['owner'] });
const sorted = (paths) => [...paths].sort();

test('a scope returns only notes that match its filter, in every mode and at both levels', async () => {
  const run = await scoped();
  for (const mode of ['hybrid', 'semantic', 'keyword']) {
    for (const level of ['section', 'note']) {
      assert.deepEqual(sorted(await run.paths('zebra', { scope: 'Wiki pages', mode, level })), ['Wiki/a.md', 'Wiki/b.md'], `${mode} ${level}`);
    }
  }
  assert.deepEqual(sorted(await run.paths('zebra')), ['Other/c.md', 'Wiki/a.md', 'Wiki/b.md']);
});

test('the scope matches ignoring case and spaces, and acts before the limit', async () => {
  const run = await scoped();
  assert.deepEqual(sorted(await run.paths('zebra', { scope: '  WIKI Pages ' })), ['Wiki/a.md', 'Wiki/b.md']);
  assert.equal((await run.paths('zebra', { scope: 'wiki pages', limit: 1 })).length, 1);
});

test('a scope and a filter must both match', async () => {
  const run = await scoped();
  const mine = { property: 'owner', op: 'eq', value: 'me' };
  assert.deepEqual(await run.paths('zebra', { scope: 'Wiki pages', where: mine }), ['Wiki/a.md']);
  assert.deepEqual(await run.paths('zebra', { scope: 'Wiki pages', where: { folder: 'Other' } }), []);
  assert.deepEqual(sorted(await run.paths('zebra', { where: mine })), ['Other/c.md', 'Wiki/a.md']);
});

test('a scope and a filter, each at the limits, together still work', async () => {
  const deep = (levels, leaf) => (levels === 1 ? leaf : { not: deep(levels - 1, leaf) });
  // eight levels with seven `not` around the leaf: every note outside `Wiki`
  const run = await scoped([{ name: 'Deep', where: deep(8, { folder: 'Wiki' }) }, { name: 'Wiki pages', where: { folder: 'Wiki' } }]);
  const wide = { any: Array.from({ length: 63 }, () => ({ folder: 'Wiki' })) };
  assert.deepEqual(sorted(await run.paths('zebra', { scope: 'Deep' })), ['Other/c.md']);
  assert.deepEqual(await run.paths('zebra', { scope: 'Deep', where: wide }), []);
  assert.deepEqual(sorted(await run.paths('zebra', { scope: 'Wiki pages', where: deep(8, { folder: 'Wiki' }) })), []);
  assert.deepEqual(sorted(await run.paths('zebra', { scope: 'Wiki pages', where: wide })), ['Wiki/a.md', 'Wiki/b.md']);
});

test('an unknown scope, an unusable one, an empty one and a non-string one are refused before anything is read', async () => {
  const run = await scoped([
    WIKI,
    { name: 'Broken', filter: '{ folder: x }' },
    { name: 'Secret', filter: '{ "property": "salary", "op": "exists" }' },
  ]);
  for (const scope of ['Nowhere', 'Broken', 'secret', '', '   ', null, 7, {}]) {
    await assert.rejects(run.search('zebra', { scope }), (error) => {
      assert.equal(isSearchError(error) && error.code, 'invalid-argument', String(scope));
      assert.doesNotMatch(error.message, /Nowhere|Broken|Secret|salary|folder/i);
      return true;
    });
  }
  assert.deepEqual([run.reader.reads, run.embedder.loads], [[], 0]);
});

test('a scope is checked again on every call: a property taken off the returnable list makes it unusable', async () => {
  const run = await scoped([{ name: 'Mine', where: { property: 'owner', op: 'eq', value: 'me' } }]);
  assert.deepEqual(sorted(await run.paths('zebra', { scope: 'Mine' })), ['Other/c.md', 'Wiki/a.md']);
  run.scopeState.scopes[0].name = 'Renamed';
  await assert.rejects(run.search('zebra', { scope: 'Mine' }), code('invalid-argument'));
  assert.deepEqual(sorted(await run.paths('zebra', { scope: 'Renamed' })), ['Other/c.md', 'Wiki/a.md']);
  // The returnable list of the moment decides: the same scopes, over a list that no longer holds `owner`.
  const stricter = new SearchService({ ...run.deps, scopes: new SearchScopes({ settings: { get: () => ({ searchScopes: run.scopeState.scopes }), save: async () => {} }, scope: { isReturnable: () => false }, log: run.deps.log }) });
  stricter.start();
  await assert.rejects(stricter.search('zebra', { scope: 'Renamed' }), code('invalid-argument'));
});

test('a scope narrows inside the index scope and never widens it', async () => {
  const run = await scoped([{ name: 'Private notes', where: { folder: 'Private' } }]);
  for (const mode of ['hybrid', 'semantic', 'keyword']) {
    for (const level of ['section', 'note']) {
      assert.deepEqual(await run.paths('zebra SECRET-WORD', { scope: 'Private notes', mode, level }), [], `${mode} ${level}`);
    }
  }
  assert.ok(!run.reader.reads.includes('Private/d.md'));
});

test('a call without a scope is as before, and a scope applied is logged as a flag only', async () => {
  const run = await scoped();
  await run.search('zebra');
  await run.search('zebra', { scope: 'Wiki pages', where: { folder: 'Wiki' } });
  const [plain, withScope] = run.searchLog.map((entry) => entry.details[0]);
  assert.deepEqual([plain.scoped, plain.filters], [false, []]);
  assert.deepEqual([withScope.scoped, withScope.filters], [true, ['folder']]);
});

test('no log line holds a scope name or a filter, found or refused', async () => {
  const run = await scoped([
    { name: 'Hidden-Name-Anneliese', where: { folder: 'Wiki' } },
    { name: 'Broken-Name-Anneliese', filter: '{ "folder": "Wiki-SECRET" ' },
  ]);
  await run.search('zebra', { scope: 'hidden-name-anneliese' });
  await assert.rejects(run.search('zebra', { scope: 'Broken-Name-Anneliese' }), code('invalid-argument'));
  await assert.rejects(run.search('zebra', { scope: 'Unknown-Name-Anneliese' }), code('invalid-argument'));
  await assert.rejects(run.search('zebra', { scope: 'hidden-name-anneliese', mode: 'x' }), code('invalid-argument'));
  assert.ok(run.searchLog.length >= 4);
  const logged = JSON.stringify([run.searchLog, run.scopeLogEntries, run.entries.filter((entry) => entry.level !== 'debug')]);
  assert.doesNotMatch(logged, /Anneliese|Wiki|SECRET/i);
});

test('a search stopped while the query is embedded ends aborted', async () => {
  const run = await searchSetup();
  const controller = new AbortController();
  const embed = run.embedder.embed;
  run.embedder.embed = async (texts) => {
    controller.abort();
    return embed(texts);
  };
  await assert.rejects(run.search('lakehouse', { signal: controller.signal }), code('aborted'));
  await assert.rejects(run.search('lakehouse', { signal: controller.signal, mode: 'keyword' }), code('aborted'));
  assert.deepEqual(run.reader.reads, []);
  assert.deepEqual(warns(run), []);
  assert.equal(run.searchLog.filter((entry) => entry.message === 'Search refused').length, 2);
});

test('a search stopped between two snippet reads ends aborted', async () => {
  const run = await searchSetup({ files: many(3) });
  const controller = new AbortController();
  const read = run.reader.read;
  run.reader.read = async (path) => {
    controller.abort();
    return read(path);
  };
  await assert.rejects(run.search('zebra', { signal: controller.signal }), code('aborted'));
  assert.equal(run.reader.reads.length, 1);
});

test('an unexpected error is internal, logged with its kind only', async () => {
  const run = await searchSetup();
  const service = new SearchService({ ...run.deps, vaultIndex: { status: () => { throw new TypeError('secret detail'); } } });
  service.start();
  await assert.rejects(service.search('lakehouse'), code('internal'));
  assert.deepEqual(warns(run).map((entry) => entry.details), [[{ code: 'internal', modeAsked: 'hybrid', kind: 'TypeError' }]]);
});

// --- the log ----------------------------------------------------------------------------------------

test('one debug line per search, with modes, counts and times', async () => {
  const run = await searchSetup();
  await run.search('lakehouse', { where: { folder: 'Notes' }, limit: 5 });
  assert.equal(run.searchLog.length, 1);
  const [{ level, message, details }] = run.searchLog;
  assert.deepEqual([level, message], ['debug', 'Search']);
  const { ms, keywordHits, vectorHits, fused, returned, ...rest } = details[0];
  assert.deepEqual(rest, {
    modeAsked: 'hybrid',
    mode: 'hybrid',
    level: 'section',
    limit: 5,
    filters: ['folder'],
    scoped: false,
    terms: 1,
    ignoredTerms: 0,
    dropped: 0,
    unread: 0,
    partial: false,
    modelLoaded: true,
    relevance: 'normal',
    belowFloor: 2,
    belowDrop: 0,
    keywordUnderMatched: 0,
    absentTerms: 0,
    stopWords: 0,
    cut: 2,
    bands: { strong: 3, weak: 0, keyword: 0 },
    topSimilarity: 1,
  });
  assert.ok(keywordHits > 0 && vectorHits > 0 && fused >= returned && returned > 0);
  assert.deepEqual(Object.keys(ms), ['keyword', 'embed', 'vector', 'fuse', 'snippets', 'total']);
});

test('no log line holds the query, a filter value, a snippet or a path, found or failed', async () => {
  const files = { 'Privat/Gehalt.md': '# Runde\n\nGehaltsverhandlung mit Anneliese' };
  const run = await searchSetup({ files });
  await run.search('Gehaltsverhandlung Anneliese', { where: { folder: 'Privat' } });
  run.embedder.embed = async () => { throw new Error('Gehaltsverhandlung Anneliese'); };
  await run.search('Gehaltsverhandlung Anneliese', { where: { folder: 'Privat' } });
  await assert.rejects(run.search('Gehaltsverhandlung Anneliese', { where: { folder: 'Privat' }, mode: 'semantic' }), code('backend-failed'));
  await assert.rejects(run.search('Gehaltsverhandlung', { where: { property: 'Anneliese', op: 'exists' } }), code('invalid-argument'));
  await assert.rejects(run.search('Anneliese', { mode: 'Gehaltsverhandlung' }), code('invalid-argument'));
  assert.ok(run.searchLog.length >= 5);
  const logged = JSON.stringify([run.searchLog, run.entries.filter((entry) => entry.level !== 'debug')]);
  assert.doesNotMatch(logged, /Gehalt|Anneliese|Privat|Runde/i);
});

// The API promises a reason with every not-ready (public-api).
test('a not-ready search says why', async () => {
  const why = (reason) => ({ code: 'not-ready', reason });
  const early = await searchSetup({ start: false });
  assert.equal(early.service.isStarted(), false);
  await assert.rejects(early.search('lakehouse'), why('starting'));
  early.service.start();
  assert.equal(early.service.isStarted(), true);

  const run = await searchSetup();
  run.model.change(false);
  await assert.rejects(run.search('DQ-4711', { mode: 'semantic' }), why('model-missing'));

  const empty = await searchSetup({ build: false });
  await empty.index.reconcile('load', false);
  await assert.rejects(empty.search('DQ-4711', { mode: 'semantic' }), why('no-vectors'));

  const full = await searchSetup();
  const loading = new SearchService({ ...full.deps, vaultIndex: { status: () => ({ ...full.index.status(), state: 'loading' }) } });
  loading.start();
  await assert.rejects(loading.search('DQ-4711', { mode: 'semantic' }), why('loading'));
});

// --- the relevance cutoff (search-cutoff design Q1, Q3, Q4, Q9) -------------------------------------

/** A vector at cosine `similarity` to `at(1)`, the query's. */
const at = (similarity) => {
  const vector = new Float32Array(384);
  vector[0] = similarity;
  vector[1] = Math.sqrt(1 - similarity * similarity);
  return vector;
};
/** `simNNN` in a text puts it at 0.NNN to the query; a section without one is far away; anything else is the query. */
const bySimilarity = (text) => {
  const marked = /sim(\d{3})/.exec(text);
  if (marked) return at(Number(marked[1]) / 1000);
  return /filler/.test(text) ? at(0) : at(1);
};
const cutoffSetup = (files, options) => searchSetup({ files, vectorFor: bySimilarity, ...options });
const AUSTRALIA = 'what is the capital of Australia';
const CHATTER = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`N/${String(i).padStart(2, '0')}.md`, `filler what is the of ${i} sim7${String(i).padStart(2, '0')}`]));

test('an off-topic query answers with nothing, as a complete answer', async () => {
  const run = await cutoffSetup(CHATTER);
  const response = await run.search(AUSTRALIA);
  assert.deepEqual([response.results, response.partial, response.mode], [[], false, 'hybrid']);
  assert.ok(response.cut > 0);
});

test('an answerable query keeps its first hit', async () => {
  const run = await cutoffSetup({ ...CHATTER, 'cdc.md': 'change data capture reads the log sim930' });
  const normal = await run.paths('what is change data capture');
  run.cutoffState.level = 'off';
  const off = await run.paths('what is change data capture');
  assert.equal(off[0], 'cdc.md');
  assert.deepEqual(normal, ['cdc.md']);
});

test('three survivors and a limit of ten are three hits', async () => {
  const run = await cutoffSetup({ ...CHATTER, 'a.md': 'sim900', 'b.md': 'sim880', 'c.md': 'sim860' });
  const { results } = await run.search('zorg', { limit: 10, mode: 'semantic' });
  assert.deepEqual(results.map((hit) => hit.locator.path), ['a.md', 'b.md', 'c.md']);
  assert.deepEqual(results.map((hit) => hit.band), ['strong', 'strong', 'strong']);
});

test('just below the floor: a keyword match brings the section, a semantic search never does', async () => {
  const run = await cutoffSetup({ 'a.md': 'zorg sim790', 'b.md': 'sim790' });
  const { results } = await run.search('zorg');
  assert.deepEqual(results.map((hit) => [hit.locator.path, hit.band]), [['a.md', 'weak']]);
  assert.deepEqual((await run.search('zorg', { mode: 'semantic' })).results, []);
});

test('at level note the weak band is confirmed by the note, and cut counts notes', async () => {
  const run = await cutoffSetup({ 'a.md': '# X\n\nsim790\n\n# Y\n\nzorg filler', 'b.md': 'filler' });
  const response = await run.search('zorg', { level: 'note' });
  assert.deepEqual(response.results.map((hit) => [hit.locator.path, hit.band]), [['a.md', 'weak']]);
  assert.equal(response.cut, 1);
});

test('by keywords alone: no hit for a stop word, and the rarer words decide', async () => {
  const files = { 'a.md': 'what is the of', 'b.md': 'the capital of France', 'c.md': 'australia is the capital', 'd.md': 'kafka', 'e.md': 'partition' };
  const run = await cutoffSetup(files);
  run.model.change(false);
  const response = await run.search(AUSTRALIA);
  assert.equal(response.mode, 'keyword');
  assert.deepEqual(response.results.map((hit) => [hit.locator.path, hit.band]), [['c.md', 'keyword']]);
  assert.match(response.results[0].snippet, /capital/);
  assert.deepEqual((await run.search('capital kafka partition', { mode: 'keyword' })).results, []);
});

test('off: the same hits as without a cutoff, stop words counted, no band and no cut', async () => {
  const run = await cutoffSetup(CHATTER, { resultCutoff: 'off' });
  const response = await run.search(AUSTRALIA);
  assert.equal(response.results.length, 10);
  assert.ok(!('cut' in response));
  assert.ok(response.results.every((hit) => !('band' in hit)));
});

test('an excluded best note sets neither the drop nor the cut count', async () => {
  const files = { 'Privat/best.md': 'sim990', 'a.md': 'sim850', 'b.md': 'sim840' };
  const run = await cutoffSetup(files, { excludeRules: 'folder: Privat' });
  const response = await run.search('zorg', { mode: 'semantic' });
  assert.deepEqual(response.results.map((hit) => hit.locator.path), ['a.md', 'b.md']);
  assert.equal(response.cut, 0);
});

test('the debug line holds the counts, bands and the rounded best similarity, and nothing of the query', async () => {
  // The filler sections make the held words rare enough beside the one no section holds.
  const files = { 'Ordner/a.md': 'Anneliese kostet sim868', 'b.md': 'filler Anneliese sim100', 'c.md': 'kostet Anneliese sim200', ...numbered('f', 20, 'filler') };
  const run = await cutoffSetup(files);
  await run.search('Was kostet die Gehaltsverhandlung mit Anneliese?');
  const line = run.searchLog.find((entry) => entry.message === 'Search');
  const details = line.details[0];
  assert.deepEqual(
    [details.relevance, details.belowFloor, details.belowDrop, details.keywordUnderMatched, details.cut, details.topSimilarity],
    ['normal', 22, 0, 1, 21, 0.87],
  );
  assert.equal(details.stopWords, 3);
  assert.deepEqual(details.bands, { strong: 1, weak: 0, keyword: 1 });
  assert.doesNotMatch(JSON.stringify(run.searchLog), /Gehaltsverhandlung|Anneliese|kostet|Ordner|\.md|"was"|"die"|"mit"/);
});

test('the debug line at off, and without a meaning ranking', async () => {
  const run = await cutoffSetup({ 'a.md': 'zorg sim900' }, { resultCutoff: 'off' });
  await run.search('zorg');
  await run.search('zorg', { mode: 'keyword' });
  const [hybrid, keyword] = run.searchLog.filter((entry) => entry.message === 'Search').map((entry) => entry.details[0]);
  assert.deepEqual([hybrid.relevance, hybrid.cut, hybrid.stopWords, hybrid.topSimilarity], ['off', 0, 0, 0.9]);
  assert.deepEqual(hybrid.bands, { strong: 0, weak: 0, keyword: 0 });
  assert.equal(keyword.topSimilarity, null);
});

// --- a call names its own level (search-cutoff-api design Q3) ---------------------------------------

const searchLines = (run) => run.searchLog.filter((entry) => entry.message === 'Search').map((entry) => entry.details[0]);

test('`all` over a setting of normal returns the hits of off: same order, no band, no cut', async () => {
  const files = CHATTER;
  const off = await cutoffSetup(files, { resultCutoff: 'off' });
  const expected = await off.search(AUSTRALIA);
  const run = await cutoffSetup(files);
  const response = await run.search(AUSTRALIA, { relevance: 'all' });
  assert.equal(response.results.length, 10);
  assert.deepEqual(response.results.map((hit) => hit.locator.path), expected.results.map((hit) => hit.locator.path));
  assert.ok(response.results.every((hit) => !('band' in hit)));
  assert.ok(!('cut' in response));
  assert.equal(searchLines(run)[0].relevance, 'off');
});

test('`strict` over off returns the hits of the setting at strict', async () => {
  const files = { ...CHATTER, 'a.md': 'zorg sim900', 'b.md': 'zorg sim840', 'c.md': 'sim810' };
  const strict = await cutoffSetup(files, { resultCutoff: 'strict' });
  const expected = await strict.search('zorg', { limit: 100 });
  const run = await cutoffSetup(files, { resultCutoff: 'off' });
  const response = await run.search('zorg', { limit: 100, relevance: 'strict' });
  assert.deepEqual(response, expected);
  assert.equal(searchLines(run)[0].relevance, 'strict');
});

test('a level of one call does not change the next', async () => {
  const run = await cutoffSetup(CHATTER);
  await run.search('zorg', { relevance: 'loose' });
  await run.search('zorg');
  assert.deepEqual(searchLines(run).map((line) => line.relevance), ['loose', 'normal']);
});

// --- the keyword half by weight (search-cutoff-term-weight) -----------------------------------------

const numbered = (prefix, count, text) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`${prefix}${String(i).padStart(2, '0')}.md`, `${text} ${i}`]));
/** `airflow` in two sections, `used` in twenty others. */
const AIRFLOW = { 'a1.md': 'airflow schedules pipelines sim820', 'a2.md': 'airflow has DAGs sim820', ...numbered('u', 20, 'tool used here sim790') };
const AIRFLOW_NOTES = ['a1.md', 'a2.md'];
const QUESTION = 'what is airflow used for';
const pathsOf = async (run, query, options) => (await run.paths(query, { limit: 100, ...options })).sort();

test('a question by keywords alone returns the sections with the rare word, none with only the common one', async () => {
  const run = await cutoffSetup(AIRFLOW);
  assert.deepEqual(await pathsOf(run, QUESTION, { mode: 'keyword' }), AIRFLOW_NOTES);
  run.model.change(false);
  const response = await run.search(QUESTION, { limit: 100 });
  assert.equal(response.mode, 'keyword');
  assert.deepEqual(response.results.map((hit) => hit.locator.path).sort(), AIRFLOW_NOTES);
  assert.equal(response.cut, 20);
});

test('the common word alone confirms no section just below the floor', async () => {
  const run = await cutoffSetup(AIRFLOW);
  const response = await run.search(QUESTION, { limit: 100 });
  assert.equal(response.mode, 'hybrid');
  assert.deepEqual(response.results.map((hit) => hit.locator.path).sort(), AIRFLOW_NOTES);
});

test('one word returns its sections, rare or common', async () => {
  const run = await cutoffSetup(AIRFLOW);
  assert.deepEqual(await pathsOf(run, 'airflow', { mode: 'keyword' }), AIRFLOW_NOTES);
  assert.equal((await pathsOf(run, 'used', { mode: 'keyword' })).length, 20);
});

test('a word no section contains weighs as a word in one section: by keywords alone nothing passes', async () => {
  const files = { ...numbered('a', 10, 'airflow'), ...numbered('o', 90, 'other') };
  const run = await cutoffSetup(files);
  assert.deepEqual(await pathsOf(run, 'airflow xyzzy', { mode: 'keyword' }), []);
  run.model.change(false);
  const response = await run.search('airflow xyzzy', { limit: 100 });
  assert.equal(response.mode, 'keyword');
  assert.deepEqual(response.results, []);
  assert.deepEqual(searchLines(run).map((line) => line.absentTerms), [1, 1]);
});

test('two words of nearly equal rarity need either', async () => {
  const files = { ...numbered('s', 3, 'spark'), ...numbered('t', 4, 'streaming'), ...numbered('o', 15, 'other') };
  const run = await cutoffSetup(files);
  assert.equal((await pathsOf(run, 'spark streaming', { mode: 'keyword' })).length, 7);
});

test('a long word with a typo weighs by what it reaches', async () => {
  const files = { 'a.md': 'Lakehouse', ...numbered('u', 20, 'used') };
  const run = await cutoffSetup(files);
  assert.deepEqual(await pathsOf(run, 'Lakehuose used', { mode: 'keyword' }), ['a.md']);
});

test('a short word with a typo counts for no section and weighs as an absent word', async () => {
  const files = { 'a.md': 'Woche risotto', 'b.md': 'risotto', 'c.md': 'Woche', ...numbered('o', 97, 'other') };
  const run = await cutoffSetup(files);
  assert.deepEqual(await pathsOf(run, 'koche risotto', { mode: 'keyword' }), ['a.md', 'b.md']);
  assert.equal(searchLines(run)[0].absentTerms, 1);
});

test('at level note the common word alone does not pass either', async () => {
  const run = await cutoffSetup(AIRFLOW);
  assert.deepEqual(await pathsOf(run, QUESTION, { level: 'note', mode: 'keyword' }), AIRFLOW_NOTES);
});

test('a filter that leaves no section with one of the words: nothing passes by keywords alone, `all` returns the rest', async () => {
  const kept = numbered('Notes/p', 10, 'platform');
  const run = await cutoffSetup({ ...kept, 'Other/q.md': 'platform pipeline' });
  const options = { limit: 100, mode: 'keyword', where: { folder: 'Notes' } };
  const response = await run.search('platform pipeline', options);
  assert.deepEqual(response.results, []);
  assert.equal(response.cut, 10);
  const all = await run.search('platform pipeline', { ...options, relevance: 'all' });
  assert.deepEqual(all.results.map((hit) => hit.locator.path).sort(), Object.keys(kept));
});

test('`all` keeps the sections with only the common word', async () => {
  const off = await cutoffSetup(AIRFLOW, { resultCutoff: 'off' });
  const expected = await off.search(QUESTION, { limit: 100, mode: 'keyword' });
  const run = await cutoffSetup(AIRFLOW);
  const response = await run.search(QUESTION, { limit: 100, mode: 'keyword', relevance: 'all' });
  assert.deepEqual(response, expected);
  assert.equal(response.results.length, 22);
});

test('the debug line of a weighted cut holds counts only', async () => {
  const run = await cutoffSetup(AIRFLOW);
  await run.search('what is airflow used for xyzzy', { mode: 'keyword' });
  const [line] = searchLines(run);
  assert.deepEqual([line.terms, line.absentTerms, line.keywordUnderMatched, line.cut], [3, 1, 20, 20]);
  assert.ok(!Object.keys(line).some((key) => /weight|total$/i.test(key) && key !== 'ms'));
  assert.doesNotMatch(JSON.stringify([run.searchLog, run.keywordEntries]), /\b(airflow|used|xyzzy)\b|\.md/i);
});
