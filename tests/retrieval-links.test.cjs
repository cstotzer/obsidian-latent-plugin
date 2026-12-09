// Links (retrieval spec, the links requirements; link-graph design Q1 to Q7), over a real index
// scope, the real link-graph adapter on a fake metadata cache, and a recording log. No index and no
// model are needed for the graph itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { searchSetup } = require('./helpers/search-setup.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { loadSource } = require('./helpers/load-source.cjs');

const { isSearchError } = loadSource('core/retrieval/errors.ts');
const { LinksService, orderNeighbours, HUB_DEGREE } = loadSource('core/retrieval/links.ts');
const { keywordOnlyReason } = loadSource('core/retrieval/search.ts');
const { ObsidianLinkGraph } = loadSource('adapters/obsidian/link-graph.ts');

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

const LAKE = 'Notes/Lakehouse.md';
const PIPE = 'Notes/Pipeline.md';
const PLAIN = 'Notes/Plain.md';
const PLAN = 'Projects/Plan.md';
const SECRET = 'Private/Secret.md';
const INDEX = 'Index.md';

const text = (name) => `# ${name}\n\nA note called ${name}.`;
const notes = (...paths) => Object.fromEntries(paths.map((path) => [path, text(path)]));
const many = (count, folder = 'Hub') => Array.from({ length: count }, (_, i) => `${folder}/${String(i).padStart(2, '0')}.md`);

/**
 * `links` is `{ source: { target: count } }` as Obsidian's `resolvedLinks`, `gaps` as its
 * `unresolvedLinks`. `maps` may be changed by a test: the graph reads it at each call.
 */
async function linksSetup({ files = {}, links = {}, gaps = {}, start = true, build = false, deps: over = {}, ...options } = {}) {
  const run = await searchSetup({ files, build, ...options });
  const maps = { resolved: links, unresolved: gaps };
  const graph = new ObsidianLinkGraph({
    metadataCache: {
      get resolvedLinks() {
        return maps.resolved;
      },
      get unresolvedLinks() {
        return maps.unresolved;
      },
    },
  });
  const { log, entries } = recordingLog();
  let ms = 0;
  const deps = { ...run.deps, graph, now: () => (ms += 1), log, ...over };
  const service = new LinksService(deps);
  if (start) service.start();
  const call = (path, linksOptions) => service.links(path, linksOptions);
  return { ...run, maps, graph, linksService: service, linksDeps: deps, links: call, linksLog: entries };
}

const fails = (expected, reason) => (error) => {
  assert.equal(isSearchError(error) && error.code, expected, String(error));
  if (reason !== undefined) assert.equal(error.reason, reason);
  return true;
};
const pathsOf = (hits) => hits.map((hit) => hit.path);
const shape = (hits) => hits.map((hit) => [hit.path, hit.mentions]);

/** The standard small vault: Lakehouse links Pipeline twice and Plain once; Plan links Lakehouse. */
const small = () => ({
  files: { ...notes(LAKE, PIPE, PLAIN, PLAN), 'Notes/diagram.png': 'png', 'Board.canvas': '{}' },
  links: { [LAKE]: { [PIPE]: 2, [PLAIN]: 1 }, [PLAN]: { [LAKE]: 1 } },
});

// --- neighbours -------------------------------------------------------------------------------------

test('outgoing links and backlinks, with how often each is written', async () => {
  const run = await linksSetup(small());
  const answer = await run.links(LAKE);
  assert.deepEqual(shape(answer.outgoing), [[PIPE, 2], [PLAIN, 1]]);
  assert.deepEqual(shape(answer.backlinks), [[PLAN, 1]]);
  assert.deepEqual(answer.totals, { outgoing: 2, backlinks: 1, unresolved: 0 });
  assert.deepEqual(answer.unresolved, []);
  assert.equal(answer.partial, false);
  assert.equal('mode' in answer, false);
  assert.deepEqual(answer.outgoing.map((hit) => hit.title), ['Pipeline', 'Plain']);
  assert.ok(answer.outgoing.every((hit) => !('score' in hit)));
});

test('a note linked both ways is one hit in each direction', async () => {
  const run = await linksSetup({
    files: notes(LAKE, PIPE),
    links: { [LAKE]: { [PIPE]: 1 }, [PIPE]: { [LAKE]: 3 } },
  });
  const answer = await run.links(LAKE);
  assert.deepEqual(shape(answer.outgoing), [[PIPE, 1]]);
  assert.deepEqual(shape(answer.backlinks), [[PIPE, 3]]);
  assert.deepEqual(answer.totals, { outgoing: 1, backlinks: 1, unresolved: 0 });
});

test('an attachment, a canvas and a self-link are no neighbours; an embed counts as a link', async () => {
  const run = await linksSetup({
    files: { ...notes(LAKE, PIPE), 'Notes/diagram.png': 'png', 'Board.canvas': '{}' },
    links: { [LAKE]: { 'Notes/diagram.png': 1, 'Board.canvas': 1, [LAKE]: 1, [PIPE]: 2 }, 'Board.canvas': { [LAKE]: 1 } },
    gaps: { [LAKE]: { 'gone.png': 1 } },
  });
  const answer = await run.links(LAKE);
  assert.deepEqual(shape(answer.outgoing), [[PIPE, 2]]);
  assert.deepEqual(answer.backlinks, []);
  assert.deepEqual(answer.totals, { outgoing: 1, backlinks: 0, unresolved: 1 });
  // A resolved attachment is not unresolved; a missing one is.
  assert.deepEqual(answer.unresolved, [{ text: 'gone.png', mentions: 1 }]);
});

test('a note that links itself never has itself as a backlink', async () => {
  const run = await linksSetup({ files: notes(LAKE, PIPE), links: { [LAKE]: { [LAKE]: 4, [PIPE]: 1 }, [PIPE]: { [LAKE]: 1 } } });
  const answer = await run.links(LAKE);
  assert.deepEqual(pathsOf(answer.backlinks), [PIPE]);
  assert.deepEqual(pathsOf(answer.outgoing), [PIPE]);
});

// --- direction, limit, totals -----------------------------------------------------------------------

test('more backlinks than the limit: 20 by default, the total of all, nothing outgoing', async () => {
  const sources = many(35, 'Src');
  const run = await linksSetup({
    files: notes(LAKE, ...sources),
    links: Object.fromEntries(sources.map((path) => [path, { [LAKE]: 1 }])),
  });
  const answer = await run.links(LAKE, { direction: 'in' });
  assert.equal(answer.backlinks.length, 20);
  assert.deepEqual(answer.totals, { outgoing: 0, backlinks: 35, unresolved: 0 });
  assert.deepEqual(answer.outgoing, []);
});

test('a direction that was not asked answers [] and 0; the limit applies per direction', async () => {
  const run = await linksSetup(small());
  const out = await run.links(LAKE, { direction: 'out', limit: 1 });
  assert.deepEqual(shape(out.outgoing), [[PIPE, 2]]);
  assert.deepEqual(out.totals, { outgoing: 2, backlinks: 0, unresolved: 0 });
  assert.deepEqual(out.backlinks, []);
  const both = await run.links(LAKE, { limit: 1 });
  assert.equal(both.outgoing.length, 1);
  assert.equal(both.backlinks.length, 1);
  assert.deepEqual(both.totals, { outgoing: 2, backlinks: 1, unresolved: 0 });
});

test('a note without links answers empty lists and totals of 0', async () => {
  const run = await linksSetup({ files: notes(LAKE) });
  const answer = await run.links(LAKE);
  assert.deepEqual(answer, { outgoing: [], backlinks: [], totals: { outgoing: 0, backlinks: 0, unresolved: 0 }, unresolved: [], partial: false });
});

// --- unresolved -------------------------------------------------------------------------------------

test('unresolved texts: by how often, then by text, cut at the limit; the total is of all', async () => {
  const run = await linksSetup({
    files: notes(LAKE),
    gaps: { [LAKE]: { 'Other gap': 1, 'Missing page': 2, 'A gap': 1, 'Third': 1 } },
  });
  const all = await run.links(LAKE);
  assert.deepEqual(all.unresolved, [
    { text: 'Missing page', mentions: 2 },
    { text: 'A gap', mentions: 1 },
    { text: 'Other gap', mentions: 1 },
    { text: 'Third', mentions: 1 },
  ]);
  assert.equal(all.totals.unresolved, 4);
  const cut = await run.links(LAKE, { limit: 2 });
  assert.deepEqual(cut.unresolved.map((link) => link.text), ['Missing page', 'A gap']);
  assert.equal(cut.totals.unresolved, 4);
});

test('with direction in there are no unresolved texts; with out there are', async () => {
  const run = await linksSetup({ files: notes(LAKE), gaps: { [LAKE]: { Gap: 1 } } });
  assert.deepEqual((await run.links(LAKE, { direction: 'in' })).unresolved, []);
  assert.equal((await run.links(LAKE, { direction: 'in' })).totals.unresolved, 0);
  assert.equal((await run.links(LAKE, { direction: 'out' })).unresolved.length, 1);
});

test('where and a search scope do not narrow the unresolved texts', async () => {
  const run = await linksSetup({ files: notes(LAKE), gaps: { [LAKE]: { Gap: 1 } } });
  assert.equal((await run.links(LAKE, { where: { folder: 'Nowhere' } })).unresolved.length, 1);
});

// --- order, degree, hubs ----------------------------------------------------------------------------

test('without a query: most mentions first, ties by path', async () => {
  const run = await linksSetup({
    files: notes(LAKE, 'Notes/B.md', 'Notes/A.md', 'Notes/C.md'),
    links: { [LAKE]: { 'Notes/B.md': 2, 'Notes/A.md': 2, 'Notes/C.md': 5 } },
  });
  assert.deepEqual(pathsOf((await run.links(LAKE)).outgoing), ['Notes/C.md', 'Notes/A.md', 'Notes/B.md']);
});

test('degree counts the distinct in-scope notes a neighbour is linked with, itself left out', async () => {
  const run = await linksSetup({
    files: notes(LAKE, PIPE, PLAIN, PLAN),
    // Pipeline: links Plain and Plan, is linked by Plain (both ways: one neighbour) and itself.
    links: { [LAKE]: { [PIPE]: 1 }, [PIPE]: { [PLAIN]: 1, [PLAN]: 1, [PIPE]: 1 }, [PLAIN]: { [PIPE]: 1 } },
  });
  const [pipe] = (await run.links(LAKE)).outgoing;
  assert.equal(pipe.path, PIPE);
  // Lakehouse, Plain, Plan.
  assert.deepEqual([pipe.degree, pipe.hub], [3, false]);
});

test('a hub is a note with 30 or more neighbours: 29 is not, 30 is', async () => {
  assert.equal(HUB_DEGREE, 30);
  const linked = many(29);
  const run = await linksSetup({
    files: notes(LAKE, INDEX, ...linked),
    // Index is linked by Lakehouse and 28 more notes: 29 neighbours.
    links: { [LAKE]: { [INDEX]: 1 }, ...Object.fromEntries(linked.slice(0, 28).map((path) => [path, { [INDEX]: 1 }])) },
  });
  const [at29] = (await run.links(LAKE)).outgoing;
  assert.deepEqual([at29.degree, at29.hub], [29, false]);
  run.maps.resolved = { ...run.maps.resolved, [linked[28]]: { [INDEX]: 1 } };
  const [at30] = (await run.links(LAKE)).outgoing;
  assert.deepEqual([at30.degree, at30.hub], [30, true]);
});

test('hubs come last, in the same order among themselves', async () => {
  const sources = many(30);
  const links = { [LAKE]: { [INDEX]: 5, [PIPE]: 3, [PLAIN]: 1, 'Notes/Hub2.md': 9 } };
  for (const path of sources) links[path] = { [INDEX]: 1, 'Notes/Hub2.md': 1 };
  const run = await linksSetup({ files: notes(LAKE, INDEX, PIPE, PLAIN, 'Notes/Hub2.md', ...sources), links });
  const answer = await run.links(LAKE, { direction: 'out' });
  assert.deepEqual(pathsOf(answer.outgoing), [PIPE, PLAIN, 'Notes/Hub2.md', INDEX]);
  assert.deepEqual(answer.outgoing.map((hit) => hit.hub), [false, false, true, true]);
  assert.ok(answer.outgoing.every((hit) => Number.isInteger(hit.degree)));
  assert.equal(answer.outgoing[3].degree, 31);
});

test('degree does not count excluded notes, and does not move with where or scope', async () => {
  const hidden = many(12, 'Private');
  const shown = many(16, 'Open');
  const run = await linksSetup({
    files: { ...notes(LAKE, ...hidden, ...shown), [INDEX]: '---\ntags: [hub]\n---\n# Index' },
    // Index links 12 excluded and 16 open notes and the source links it: 17 in scope.
    links: { [LAKE]: { [INDEX]: 1 }, [INDEX]: Object.fromEntries([...hidden, ...shown].map((path) => [path, 1])) },
  });
  await run.exclude('folder: Private');
  const [index] = (await run.links(LAKE, { direction: 'out' })).outgoing;
  assert.deepEqual([index.degree, index.hub], [17, false]);
  const [narrowed] = (await run.links(LAKE, { direction: 'out', where: { tag: 'hub' } })).outgoing;
  assert.equal(narrowed.path, INDEX);
  assert.equal(narrowed.degree, 17, 'a filter on the neighbours leaves the degree alone');
});

// --- privacy ----------------------------------------------------------------------------------------

test('an excluded neighbour is in no hit, no total and no degree; so is an undecided one', async () => {
  const run = await linksSetup({
    files: notes(LAKE, PIPE, SECRET, 'Notes/Late.md', PLAN),
    links: {
      [LAKE]: { [SECRET]: 1, [PIPE]: 1, 'Notes/Late.md': 1 },
      [SECRET]: { [LAKE]: 1, [PIPE]: 1 },
      [PLAN]: { [PIPE]: 1 },
    },
  });
  await run.exclude('folder: Private');
  run.vault.notes.find((note) => note.path === 'Notes/Late.md').unread = true;
  // Pending only matters with a metadata rule: add one that no note matches.
  await run.exclude('folder: Private\ntag: nothing');
  const answer = await run.links(LAKE);
  assert.deepEqual(pathsOf(answer.outgoing), [PIPE]);
  assert.deepEqual(answer.backlinks, []);
  assert.deepEqual(answer.totals, { outgoing: 1, backlinks: 0, unresolved: 0 });
  // Pipeline is linked by Lakehouse and Plan; the excluded Secret is not counted.
  assert.equal(answer.outgoing[0].degree, 2);
  assert.doesNotMatch(JSON.stringify(answer), /Secret|Late|Private/);
});

test('an excluded source is refused, also when no note exists; nothing of it is read', async () => {
  const run = await linksSetup({ files: notes(LAKE, SECRET), links: { [SECRET]: { [LAKE]: 1 } }, gaps: { [SECRET]: { Gap: 1 } } });
  await run.exclude('folder: Private');
  await assert.rejects(run.links(SECRET), fails('excluded'));
  await assert.rejects(run.links('Private/Neu.md'), fails('excluded'));
  assert.deepEqual(run.reader.reads, []);
});

test('an undecided source is excluded', async () => {
  const run = await linksSetup({ files: notes(LAKE, PIPE) });
  await run.exclude('tag: hr');
  run.vault.notes.find((note) => note.path === PIPE).unread = true;
  await assert.rejects(run.links(PIPE), fails('excluded'));
  // A missing note that a tag rule leaves undecided is excluded, too.
  await assert.rejects(run.links('Notes/Nowhere.md'), fails('excluded'));
});

test('a path that is no Markdown note is not found, also under an excluded folder; so is a missing note the scope lets through', async () => {
  const run = await linksSetup({ files: { ...notes(LAKE), 'Notes/diagram.png': 'png' } });
  await assert.rejects(run.links('Notes/Nowhere.md'), fails('not-found'));
  await assert.rejects(run.links('Notes/diagram.png'), fails('not-found'));
  await run.exclude('folder: Private');
  await assert.rejects(run.links('Private/picture.png'), fails('not-found'));
  await assert.rejects(run.links('Private/Neu.md'), fails('excluded'));
});

test('a note excluded after it was collected is dropped before it is returned', async () => {
  const run = await linksSetup({ files: notes(LAKE, PIPE, PLAIN), links: { [LAKE]: { [PIPE]: 2, [PLAIN]: 1 } } });
  let seen = 0;
  const scope = {
    isReturnable: (name) => run.scope.isReturnable(name),
    // The first decision on a note is taken when the neighbours are collected, the second right before its hit is returned.
    decide: (path) => (path === PIPE && seen++ > 0 ? { inScope: false, reason: 'excluded' } : run.scope.decide(path)),
  };
  const service = new LinksService({ ...run.linksDeps, scope });
  service.start();
  const answer = await service.links(LAKE, { direction: 'out' });
  assert.deepEqual(pathsOf(answer.outgoing), [PLAIN]);
  assert.equal(answer.totals.outgoing, 2);
  assert.equal(run.linksLog.find((entry) => entry.message === 'Links').details[0].dropped, 1);
});

// --- where and scope --------------------------------------------------------------------------------

test('where narrows the neighbours and their totals', async () => {
  const run = await linksSetup({
    ...small(),
    links: { [LAKE]: { [PIPE]: 1 }, [PIPE]: { [LAKE]: 1 }, [PLAN]: { [LAKE]: 1 } },
  });
  const answer = await run.links(LAKE, { direction: 'in', where: { folder: 'Projects' } });
  assert.deepEqual(pathsOf(answer.backlinks), [PLAN]);
  assert.equal(answer.totals.backlinks, 1);
});

test('a search scope narrows, and only inside the index scope', async () => {
  const run = await linksSetup({
    ...small(),
    links: { [LAKE]: { [PIPE]: 1 }, [PLAN]: { [LAKE]: 1 } },
    scopes: [{ name: 'Projects', where: { folder: 'Projects' } }],
  });
  const answer = await run.links(LAKE, { scope: 'projects' });
  assert.deepEqual(pathsOf(answer.outgoing), []);
  assert.deepEqual(pathsOf(answer.backlinks), [PLAN]);
  assert.deepEqual(answer.totals, { outgoing: 0, backlinks: 1, unresolved: 0 });
  await run.exclude('folder: Projects');
  assert.deepEqual((await run.links(LAKE, { scope: 'projects' })).backlinks, []);
});

test('a neighbour whose metadata is not read yet is left out of a filtered answer', async () => {
  const run = await linksSetup({ ...small(), links: { [LAKE]: { [PIPE]: 1, [PLAIN]: 1 } } });
  run.vault.notes.find((note) => note.path === PIPE).unread = true;
  const answer = await run.links(LAKE, { where: { tag: 'anything' } });
  assert.deepEqual(answer.outgoing, []);
});

// --- readiness, errors, abort -----------------------------------------------------------------------

test('before start: not ready, starting; an invalid request is refused first', async () => {
  const run = await linksSetup({ ...small(), start: false });
  await assert.rejects(run.links(LAKE), fails('not-ready', 'starting'));
  await assert.rejects(run.links(LAKE, { direction: 'sideways' }), fails('invalid-argument'));
});

test('invalid arguments are refused', async () => {
  const run = await linksSetup(small());
  for (const [path, options] of [['', undefined], [LAKE, { limit: 0 }], [LAKE, { direction: 'x' }], [LAKE, { scope: 'nowhere' }], [LAKE, 'out']]) {
    await assert.rejects(run.links(path, options), fails('invalid-argument'));
  }
});

test('while Obsidian has not read every note, the answer is partial; it still answers', async () => {
  const run = await linksSetup(small());
  run.reader.ready = false;
  const answer = await run.links(LAKE);
  assert.equal(answer.partial, true);
  assert.equal(answer.outgoing.length, 2);
  run.reader.ready = true;
  assert.equal((await run.links(LAKE)).partial, false);
});

test('no index, no model: the graph answers while the index has nothing and the model is not loaded', async () => {
  const run = await linksSetup(small());
  assert.equal(run.store.counts().sections, 0);
  assert.equal((await run.links(LAKE)).outgoing.length, 2);
  assert.deepEqual([run.embedder.loads, run.embedder.batches], [0, []]);
});

test('a stopped call is aborted', async () => {
  const run = await linksSetup(small());
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(run.links(LAKE, { signal: controller.signal }), fails('aborted'));
  const late = new AbortController();
  const deps = { ...run.linksDeps, graph: { view: () => { late.abort(); return run.graph.view(); } } };
  const service = new LinksService(deps);
  service.start();
  await assert.rejects(service.links(LAKE, { signal: late.signal }), fails('aborted'));
});

test('an unexpected failure is internal with a fixed message', async () => {
  const run = await linksSetup(small());
  const deps = { ...run.linksDeps, graph: { view: () => { throw new Error('boom ' + LAKE); } } };
  const service = new LinksService(deps);
  service.start();
  await assert.rejects(service.links(LAKE), (error) => {
    assert.equal(error.code, 'internal');
    assert.doesNotMatch(error.message, /boom|Lakehouse/);
    return true;
  });
});

// --- logging ----------------------------------------------------------------------------------------

test('one debug line per call: counts, direction, kinds and times, no path or link text', async () => {
  const run = await linksSetup({ ...small(), gaps: { [LAKE]: { 'Missing page': 1 } } });
  await run.links(LAKE, { direction: 'both', where: { folder: 'Projects' }, limit: 5 });
  const lines = run.linksLog.filter((entry) => entry.message === 'Links');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].level, 'debug');
  const { ms, ...details } = lines[0].details[0];
  assert.deepEqual(details, {
    direction: 'both',
    limit: 5,
    queried: false,
    scoped: false,
    filters: ['folder'],
    mode: 'mentions',
    outgoing: 0,
    backlinks: 1,
    unresolved: 1,
    hubs: 0,
    totals: { outgoing: 0, backlinks: 1, unresolved: 1 },
    dropped: 0,
    partial: false,
    modelLoaded: false,
  });
  for (const stage of ['graph', 'filter', 'embed', 'rank', 'total']) assert.equal(typeof ms[stage], 'number', stage);
  assert.doesNotMatch(JSON.stringify(run.linksLog), /Lakehouse|Pipeline|Plan|Missing page|Projects/);
});

test('refusals are logged at debug with the code and nothing of the input', async () => {
  const run = await linksSetup({ files: notes(LAKE, SECRET) });
  await run.exclude('folder: Private');
  await assert.rejects(run.links(SECRET));
  await assert.rejects(run.links('Notes/Nowhere.md'));
  await assert.rejects(run.links(LAKE, { direction: 'sideways' }));
  assert.deepEqual(
    run.linksLog.map((entry) => [entry.level, entry.message, entry.details[0].code]),
    [['debug', 'Links refused', 'excluded'], ['debug', 'Links refused', 'not-found'], ['debug', 'Links refused', 'invalid-argument']],
  );
  assert.doesNotMatch(JSON.stringify(run.linksLog), /Secret|Private|Nowhere|sideways|Lakehouse/);
});

test('not started is a refusal with its reason; a failure is a warning with its kind, never its message', async () => {
  const early = await linksSetup({ ...small(), start: false });
  await assert.rejects(early.links(LAKE));
  assert.deepEqual(early.linksLog[0].details[0], { code: 'not-ready', reason: 'starting', direction: 'both' });

  const run = await linksSetup(small());
  const deps = { ...run.linksDeps, graph: { view: () => { throw new TypeError('secret Notes/Lakehouse.md'); } } };
  const service = new LinksService(deps);
  service.start();
  await assert.rejects(service.links(LAKE));
  assert.deepEqual(run.linksLog.map((entry) => [entry.level, entry.message]), [['warn', 'Links failed']]);
  assert.deepEqual(run.linksLog[0].details[0], { code: 'internal', kind: 'TypeError' });
  assert.doesNotMatch(JSON.stringify(run.linksLog), /secret|Lakehouse/);
});

test('a call that ends with a debug line logs at debug only', async () => {
  const run = await linksSetup(small());
  await run.links(LAKE);
  assert.deepEqual([...new Set(run.linksLog.map((entry) => entry.level))], ['debug']);
});

// --- a query orders the neighbours (link-graph design Q4) -------------------------------------------

const EMPTY = 'Notes/Empty.md';
/** Pipeline speaks of the zebra concept; Lakehouse of the warehouse concept; Plain of neither. */
const queryFiles = () => ({
  [LAKE]: 'Lakehouse overview.',
  [PIPE]: 'We verify that records are correct: the zebra pipeline.',
  [PLAIN]: 'Plain words only.',
  [PLAN]: 'The plan.',
  [EMPTY]: '',
});
const queried = (over = {}) => ({
  files: queryFiles(),
  links: { [LAKE]: { [PLAIN]: 3, [PIPE]: 1, [EMPTY]: 5 }, [PLAN]: { [LAKE]: 1 } },
  build: true,
  ...over,
});
const withoutIndex = (run) => ({ ...run.linksDeps, vaultIndex: { status: () => ({ ...run.index.status(), state: 'loading' }) } });

test('by keywords where the model is missing: matches first with a score, the rest by mentions without one', async () => {
  const run = await linksSetup(queried());
  run.model.change(false);
  const answer = await run.links(LAKE, { direction: 'out', query: 'zebra' });
  assert.equal(answer.mode, 'keyword');
  assert.deepEqual(pathsOf(answer.outgoing), [PIPE, EMPTY, PLAIN]);
  const [first, ...rest] = answer.outgoing;
  assert.ok(first.score > 0 && first.score <= 1);
  assert.ok(rest.every((hit) => !('score' in hit)));
  assert.deepEqual([run.embedder.loads, run.embedder.batches], [0, []]);
});

test('by keywords while the saved index is loading, and with no vectors in it', async () => {
  const run = await linksSetup(queried());
  const loading = new LinksService(withoutIndex(run));
  loading.start();
  assert.equal((await loading.links(LAKE, { query: 'zebra' })).mode, 'keyword');
  assert.deepEqual([run.embedder.loads, run.embedder.batches], [0, []]);

  const empty = await linksSetup(queried({ build: false }));
  assert.equal((await empty.links(LAKE, { query: 'zebra' })).mode, 'keyword');
  assert.equal(empty.embedder.loads, 0);
});

test('hybrid where the device embeds: the notes that have vectors are ranked, a note with none follows by mentions', async () => {
  const run = await linksSetup(queried());
  const plain = await run.links(LAKE, { direction: 'out' });
  assert.deepEqual(pathsOf(plain.outgoing), [EMPTY, PLAIN, PIPE]);
  const answer = await run.links(LAKE, { direction: 'out', query: 'zebra' });
  assert.equal(answer.mode, 'hybrid');
  // Pipeline is first in both rankings; Empty has no section and no vector, so no score.
  assert.deepEqual(pathsOf(answer.outgoing), [PIPE, PLAIN, EMPTY]);
  assert.ok(answer.outgoing.slice(0, 2).every((hit) => hit.score > 0 && hit.score <= 1));
  assert.equal(answer.outgoing[0].score, 1);
  assert.ok(answer.outgoing[0].score > answer.outgoing[1].score);
  assert.equal('score' in answer.outgoing[2], false);
});

test('a query only orders: the same neighbours, totals and degrees as without it', async () => {
  const run = await linksSetup(queried());
  for (const mode of ['hybrid', 'keyword']) {
    if (mode === 'keyword') run.model.change(false);
    const without = await run.links(LAKE);
    const asked = await run.links(LAKE, { query: 'zebra' });
    assert.equal(asked.mode, mode);
    const key = (answer) => [answer.outgoing, answer.backlinks].map((hits) => hits.map((hit) => [hit.path, hit.mentions, hit.degree, hit.hub]).sort());
    assert.deepEqual(key(asked), key(without));
    assert.deepEqual(asked.totals, without.totals);
    assert.deepEqual(asked.unresolved, without.unresolved);
  }
});

test('a match moves up: the note about the query comes before the one written about more often', async () => {
  const run = await linksSetup(queried());
  run.model.change(false);
  const without = await run.links(LAKE, { direction: 'out' });
  assert.equal(without.outgoing[0].path, EMPTY);
  assert.deepEqual(pathsOf((await run.links(LAKE, { direction: 'out', query: 'pipeline zebra' })).outgoing)[0], PIPE);
});

test('a matching hub still comes after the notes that are not hubs, and keeps its score', async () => {
  const sources = many(30);
  const files = { ...queryFiles(), [INDEX]: 'zebra zebra zebra zebra', ...notes(...sources) };
  const links = { [LAKE]: { [INDEX]: 9, [PLAIN]: 1, [PIPE]: 1 } };
  for (const path of sources) links[path] = { [INDEX]: 1 };
  const run = await linksSetup({ files, links, build: true });
  const answer = await run.links(LAKE, { direction: 'out', query: 'zebra' });
  assert.equal(answer.outgoing.at(-1).path, INDEX);
  assert.equal(answer.outgoing.at(-1).hub, true);
  assert.ok(answer.outgoing.at(-1).score > 0);
  assert.ok(answer.outgoing.slice(0, -1).every((hit) => !hit.hub));
});

test('the query is embedded once for both directions, and loads the model once', async () => {
  const run = await linksSetup(queried());
  await run.links(LAKE, { query: 'zebra' });
  assert.deepEqual([run.embedder.loads, run.embedder.batches.length], [1, 1]);
  await run.links(LAKE, { query: 'warehouse' });
  assert.equal(run.embedder.loads, 1);
});

test('without a query the model is never touched, even with a vector index', async () => {
  const run = await linksSetup(queried());
  await run.links(LAKE);
  assert.deepEqual([run.embedder.loads, run.embedder.batches], [0, []]);
});

test('where narrows what the query ranks: a note outside it is never added', async () => {
  const run = await linksSetup(queried({ links: { [LAKE]: { [PIPE]: 1, [PLAN]: 1 }, [PLAN]: { [LAKE]: 1 } } }));
  const answer = await run.links(LAKE, { direction: 'out', query: 'plan', where: { folder: 'Notes' } });
  assert.deepEqual(pathsOf(answer.outgoing), [PIPE]);
  assert.equal(answer.totals.outgoing, 1);
});

test('an excluded note never takes part in the ranking', async () => {
  const run = await linksSetup(queried({ files: { ...queryFiles(), [SECRET]: 'zebra zebra zebra' }, links: { [LAKE]: { [SECRET]: 4, [PIPE]: 1 } } }));
  await run.exclude('folder: Private');
  const answer = await run.links(LAKE, { direction: 'out', query: 'zebra' });
  assert.deepEqual(pathsOf(answer.outgoing), [PIPE]);
  assert.equal(answer.totals.outgoing, 1);
});

test('a model that fails to embed the query: keywords, one warning with the error kind', async () => {
  const run = await linksSetup(queried());
  run.embedder.embed = async () => {
    throw Object.assign(new Error('no memory for Lakehouse'), { name: 'EmbedCrash' });
  };
  const answer = await run.links(LAKE, { query: 'zebra' });
  assert.equal(answer.mode, 'keyword');
  assert.deepEqual(
    run.linksLog.filter((entry) => entry.level === 'warn').map((entry) => [entry.message, entry.details[0]]),
    [['Links failed', { code: 'backend-failed', kind: 'EmbedCrash' }]],
  );
  assert.doesNotMatch(JSON.stringify(run.linksLog), /no memory|Lakehouse/);
});

test('a stopped query is aborted, not turned into a keyword answer', async () => {
  const run = await linksSetup(queried());
  const controller = new AbortController();
  run.embedder.embed = async () => {
    controller.abort();
    throw new Error('stopped');
  };
  await assert.rejects(run.links(LAKE, { query: 'zebra', signal: controller.signal }), fails('aborted'));
});

test('the log line says what ran, that a query was given and whether the model was loaded; never the query', async () => {
  const run = await linksSetup(queried());
  await run.links(LAKE, { query: 'zebra' });
  await run.links(LAKE, { query: 'zebra' });
  run.model.change(false);
  await run.links(LAKE, { query: 'zebra' });
  const lines = run.linksLog.filter((entry) => entry.message === 'Links').map((entry) => entry.details[0]);
  assert.deepEqual(lines.map((line) => [line.queried, line.mode, line.modelLoaded]), [
    [true, 'hybrid', true],
    [true, 'hybrid', false],
    [true, 'keyword', false],
  ]);
  assert.doesNotMatch(JSON.stringify(run.linksLog), /zebra|Lakehouse|Pipeline/);
});

test('the keyword-only check is one function that search and links share', async () => {
  const run = await linksSetup(queried());
  const deps = { vaultIndex: run.index, queryEmbedder: run.queryEmbedder, store: run.store };
  assert.equal(keywordOnlyReason(deps), null);
  assert.equal(keywordOnlyReason(deps), run.service.keywordOnlyReason());
  run.model.change(false);
  assert.equal(keywordOnlyReason(deps), 'model-missing');
  assert.equal(run.service.keywordOnlyReason(), 'model-missing');
  assert.equal(keywordOnlyReason({ ...deps, vaultIndex: { status: () => ({ ...run.index.status(), state: 'loading' }) } }), 'model-missing');
});

// --- order of neighbours (pure) ---------------------------------------------------------------------

test('orderNeighbours: matches by score, then mentions, then path; hubs after all, split the same way', () => {
  const item = (path, mentions, hub, score) => ({ path, mentions, hub, ...(score === undefined ? {} : { score }) });
  const ordered = orderNeighbours([
    item('h-match.md', 1, true, 0.9),
    item('b.md', 3, false),
    item('a.md', 3, false),
    item('m2.md', 1, false, 0.5),
    item('m1.md', 1, false, 0.8),
    item('h-plain.md', 9, true),
    item('c.md', 1, false),
  ]);
  assert.deepEqual(pathsOf(ordered), ['m1.md', 'm2.md', 'a.md', 'b.md', 'c.md', 'h-match.md', 'h-plain.md']);
});

test('orderNeighbours does not change its input', () => {
  const input = [{ path: 'b.md', mentions: 1, hub: false }, { path: 'a.md', mentions: 2, hub: false }];
  const copy = structuredClone(input);
  orderNeighbours(input);
  assert.deepEqual(input, copy);
});
