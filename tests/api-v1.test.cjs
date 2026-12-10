// The v1 object (public-api design D2, D3, D9): calls reach core untouched, answers are mapped,
// every call is logged without content, and a disposed object answers `unloaded`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { apiSetup, PRIVATE } = require('./helpers/api-setup.cjs');
const { assertPlain } = require('./helpers/plain-data.cjs');
const { loadSource } = require('./helpers/load-source.cjs');

const { SearchError, notReady } = loadSource('core/retrieval/errors.ts');
const { isLatentError } = loadSource('../packages/obsidian-latent/src/errors.ts');

const hit = {
  locator: { path: 'Privat/Geheimnis.md', headings: ['Vertraulich'], lines: [1, 2] },
  title: 'Geheimnis',
  snippet: 'streng-vertraulich',
  score: 0.7,
};
const response = { results: [hit], partial: false, mode: 'hybrid' };
const section = { locator: hit.locator, text: 'streng-vertraulich', stale: false };

const lines = (entries) => entries.map((entry) => [entry.level, entry.message, entry.details[0]]);
const noContent = (entries) => {
  const text = JSON.stringify(entries);
  for (const word of PRIVATE) assert.ok(!text.includes(word), `${word} in the log`);
};

test('apiVersion and supports', () => {
  const { v1 } = apiSetup();
  assert.equal(v1.apiVersion, '1.0.0');
  for (const feature of ['search', 'related', 'read-section', 'events', 'link', 'settle', 'scopes', 'links', 'find-note', 'outline', 'relevance']) assert.equal(v1.supports(feature), true, feature);
  for (const feature of ['heading-search', 'x', '', undefined, 5]) assert.equal(v1.supports(feature), false, String(feature));
});

test('search passes its arguments to core untouched and maps the answer', async () => {
  const run = apiSetup({ search: async () => response });
  const signal = { aborted: false }; // a signal from another realm is only read, never checked
  const options = { limit: 5, level: 'section', mode: 'hybrid', where: { tag: 'x' }, signal, extra: 1 };
  const answer = await run.v1.search('Geheimwort', options);
  assert.equal(run.calls.search[0][0], 'Geheimwort');
  assert.equal(run.calls.search[0][1], options);
  assert.deepStrictEqual(answer.results[0], { ...hit, link: 'Geheimnis#Vertraulich' });
  assertPlain(answer);
});

test('related and readSection do the same', async () => {
  const run = apiSetup({ related: async () => response, readSection: async () => section });
  const target = { path: 'Privat/Geheimnis.md' };
  const related = await run.v1.related(target);
  assert.equal(run.calls.related[0][0], target);
  assert.equal(run.calls.related[0][1], undefined);
  assert.equal(related.results[0].link, 'Geheimnis#Vertraulich');
  const read = await run.v1.readSection(hit.locator, { maxChars: 10 });
  assert.equal(run.calls.readSection[0][0], hit.locator);
  assert.deepEqual(run.calls.readSection[0][1], { maxChars: 10 });
  assert.deepStrictEqual(read, { locator: hit.locator, link: 'Geheimnis#Vertraulich', text: 'streng-vertraulich', stale: false });
});

test('each call writes one debug line with its name, time and count, and no content', async () => {
  const run = apiSetup({ search: async () => response, related: async () => response, readSection: async () => section });
  await run.v1.search('Geheimwort');
  await run.v1.related({ text: 'Geheimwort' });
  await run.v1.readSection(hit.locator);
  assert.deepEqual(lines(run.entries), [
    ['debug', 'API call', { call: 'search', ms: 5, results: 1 }],
    ['debug', 'API call', { call: 'related', ms: 5, results: 1 }],
    ['debug', 'API call', { call: 'readSection', ms: 5, results: 1 }],
  ]);
  noContent(run.entries);
});

test('a refusal is a debug line, not a warning', async () => {
  const run = apiSetup({
    search: async () => { throw new SearchError('invalid-argument'); },
    related: async () => { throw notReady('model-missing'); },
    readSection: async () => { throw new SearchError('excluded'); },
  });
  await assert.rejects(run.v1.search('Geheimwort', { limit: 500 }), (error) => isLatentError(error) && error.code === 'invalid-argument');
  await assert.rejects(run.v1.related({ text: 'Geheimwort' }), { name: 'LatentError', code: 'not-ready', reason: 'model-missing' });
  await assert.rejects(run.v1.readSection(hit.locator), { name: 'LatentError', code: 'excluded' });
  assert.deepEqual(lines(run.entries), [
    ['debug', 'API call', { call: 'search', ms: 5, code: 'invalid-argument' }],
    ['debug', 'API call', { call: 'related', ms: 5, code: 'not-ready', reason: 'model-missing' }],
    ['debug', 'API call', { call: 'readSection', ms: 5, code: 'excluded' }],
  ]);
  noContent(run.entries);
});

test('internal and backend-failed are warned about, without the original error', async () => {
  const run = apiSetup({
    search: async () => { throw new TypeError('Privat/Geheimnis.md Geheimwort'); },
    related: async () => { throw new SearchError('backend-failed'); },
  });
  await assert.rejects(run.v1.search('Geheimwort'), { name: 'LatentError', code: 'internal' });
  await assert.rejects(run.v1.related({ text: 'Geheimwort' }), { name: 'LatentError', code: 'backend-failed' });
  assert.deepEqual(lines(run.entries), [
    ['debug', 'API call', { call: 'search', ms: 5, code: 'internal' }],
    ['warn', 'API call failed', { call: 'search', code: 'internal', ms: 5 }],
    ['debug', 'API call', { call: 'related', ms: 5, code: 'backend-failed' }],
    ['warn', 'API call failed', { call: 'related', code: 'backend-failed', ms: 5 }],
  ]);
  noContent(run.entries);
});

test('a link that cannot be made is internal too', async () => {
  const run = apiSetup({ search: async () => response, linkText: () => { throw new Error('Privat/Geheimnis.md'); } });
  await assert.rejects(run.v1.search('Geheimwort'), { code: 'internal' });
  noContent(run.entries);
});

test('status maps what core holds now', () => {
  const run = apiSetup({ state: 'indexing', progress: { done: 1, total: 4 }, stats: { notes: 2, sections: 6 } });
  assert.deepStrictEqual(run.v1.status(), { state: 'indexing', progress: { done: 1, total: 4 }, counts: { notes: 2, sections: 6 }, semantic: true });
  assert.deepEqual(run.entries, [], 'status calls are not logged');
});

test('a disposed object: calls reject unloaded without reaching core, status is starting', async () => {
  const run = apiSetup({ search: async () => response });
  run.dispose();
  const unloaded = { name: 'LatentError', code: 'not-ready', reason: 'unloaded' };
  await assert.rejects(run.v1.search('Geheimwort'), unloaded);
  await assert.rejects(run.v1.related({ path: 'a.md' }), unloaded);
  await assert.rejects(run.v1.readSection({ path: 'a.md' }), unloaded);
  await assert.rejects(run.v1.settle(['a.md']), unloaded);
  await assert.rejects(run.v1.scopes(), unloaded);
  await assert.rejects(run.v1.links('a.md'), unloaded);
  await assert.rejects(run.v1.findNote('a'), unloaded);
  assert.deepEqual(
    [run.calls.search.length, run.calls.related.length, run.calls.readSection.length, run.calls.settle.length, run.calls.scopes.length, run.calls.links.length, run.calls.findNote.length],
    [0, 0, 0, 0, 0, 0, 0],
  );
  assert.deepStrictEqual(run.v1.status(), { state: 'starting', counts: { notes: 0, sections: 0 }, semantic: false });
});

test('a call in flight when Latent unloads returns nothing', async () => {
  let release;
  const run = apiSetup({ search: () => new Promise((resolve) => { release = () => resolve(response); }) });
  const call = run.v1.search('Geheimwort');
  run.dispose();
  release();
  await assert.rejects(call, { code: 'not-ready', reason: 'unloaded' });
});

// --- settle (index-settle design Q1; public-api spec "A caller can wait until named notes are indexed") ----

test('settle is a feature and the version stays 1.0.0', () => {
  const { v1 } = apiSetup();
  assert.equal(v1.supports('settle'), true);
  assert.equal(v1.apiVersion, '1.0.0');
});

test('settle passes its arguments to core untouched and maps the answer to a new plain object', async () => {
  const core = { settled: false, pending: ['Notes/b.md'], notes: 2, timedOut: true };
  const run = apiSetup({ settle: async () => core });
  const paths = ['Notes/a.md', 'Notes/b.md'];
  const options = { timeoutMs: 500, extra: 1 };
  const answer = await run.v1.settle(paths, options);
  assert.equal(run.calls.settle[0][0], paths);
  assert.equal(run.calls.settle[0][1], options);
  assert.deepStrictEqual(answer, { settled: false, pending: ['Notes/b.md'] });
  assertPlain(answer);
  answer.pending.push('Notes/x.md');
  answer.settled = true;
  assert.deepEqual(core.pending, ['Notes/b.md'], 'a changed result does not change core');
  assert.equal(core.settled, false);
});

test('settle writes one debug line with counts and times, and no path', async () => {
  const run = apiSetup({ settle: async () => ({ settled: false, pending: ['Privat/Geheimnis.md'], notes: 2, timedOut: true }) });
  await run.v1.settle(['Privat/Geheimnis.md', 'Privat/Vertraulich.md']);
  assert.deepEqual(lines(run.entries), [['debug', 'API call', { call: 'settle', ms: 5, notes: 2, pending: 1, timedOut: true }]]);
  noContent(run.entries);
});

test('settle: a refusal is a debug line, an unloaded call rejects, codes are kept', async () => {
  const run = apiSetup({ settle: async () => { throw new SearchError('invalid-argument'); } });
  await assert.rejects(run.v1.settle(['Privat/Geheimnis.md']), { name: 'LatentError', code: 'invalid-argument' });
  const aborted = apiSetup({ settle: async () => { throw new SearchError('aborted'); } });
  await assert.rejects(aborted.v1.settle([]), { name: 'LatentError', code: 'aborted' });
  assert.deepEqual(lines(run.entries), [['debug', 'API call', { call: 'settle', ms: 5, code: 'invalid-argument' }]]);
  noContent(run.entries);
  const broken = apiSetup({ settle: async () => { throw new TypeError('Privat/Geheimnis.md'); } });
  await assert.rejects(broken.v1.settle(['a.md']), { code: 'internal' });
  assert.equal(lines(broken.entries)[1][0], 'warn');
  noContent(broken.entries);
});

test('a settle in flight when Latent unloads rejects unloaded', async () => {
  let release;
  const run = apiSetup({ settle: () => new Promise((resolve) => { release = () => resolve({ settled: true, pending: [], notes: 1, timedOut: false }); }) });
  const call = run.v1.settle(['a.md']);
  run.dispose();
  release();
  await assert.rejects(call, { code: 'not-ready', reason: 'unloaded' });
});

// --- search scopes (search-scopes design Q1, Q6; public-api spec "A caller can list the search scopes") ----

test('scopes is a feature and the version stays 1.0.0', () => {
  const { v1 } = apiSetup();
  assert.equal(v1.supports('scopes'), true);
  assert.equal(v1.apiVersion, '1.0.0');
});

test('scopes lists name and usable in core\'s order, as new plain objects with those two keys only', async () => {
  const core = [{ name: 'Wiki pages', usable: true }, { name: 'Broken', usable: false }, { name: 'Done', usable: true, filter: 'SECRET' }];
  const run = apiSetup({ scopes: () => core });
  const answer = await run.v1.scopes();
  assert.deepStrictEqual(answer, [
    { name: 'Wiki pages', usable: true },
    { name: 'Broken', usable: false },
    { name: 'Done', usable: true },
  ]);
  assertPlain(answer);
  assert.equal(run.calls.scopes.length, 1);
  answer[0].name = 'changed';
  answer.push({ name: 'x', usable: true });
  assert.equal(core[0].name, 'Wiki pages', 'a changed answer does not change core');
  assert.equal(core.length, 3);
  assert.deepStrictEqual(await run.v1.scopes(), [
    { name: 'Wiki pages', usable: true },
    { name: 'Broken', usable: false },
    { name: 'Done', usable: true },
  ]);
});

test('no scopes: an empty list', async () => {
  assert.deepStrictEqual(await apiSetup().v1.scopes(), []);
});

test('scopes writes one debug line with the count and the time, and no name', async () => {
  const run = apiSetup({ scopes: () => [{ name: 'Geheimwort-Scope', usable: true }, { name: 'Privat/', usable: false }] });
  await run.v1.scopes();
  assert.deepEqual(lines(run.entries), [['debug', 'API call', { call: 'scopes', ms: 5, scopes: 2 }]]);
  noContent(run.entries);
  assert.equal(JSON.stringify(run.entries).includes('Scope'), false);
});

test('search and related with a scope reach core untouched and keep their codes', async () => {
  const run = apiSetup({
    search: async (query, options) => { if (options.scope === 'nowhere') throw new SearchError('invalid-argument', 'No search scope has this name.'); return response; },
    related: async () => { throw new SearchError('invalid-argument', 'This search scope cannot be used; its filter or name needs fixing in Latent\'s settings.'); },
  });
  const options = { scope: 'Wiki pages', where: { tag: 'x' } };
  await run.v1.search('Geheimwort', options);
  assert.equal(run.calls.search[0][1], options);
  await assert.rejects(run.v1.search('Geheimwort', { scope: 'nowhere' }), (error) => isLatentError(error) && error.code === 'invalid-argument' && !error.message.includes('nowhere'));
  await assert.rejects(run.v1.related({ path: 'a.md' }, { scope: 'Broken' }), { name: 'LatentError', code: 'invalid-argument' });
  assert.deepEqual(lines(run.entries).map((line) => line[2]), [
    { call: 'search', ms: 5, results: 1 },
    { call: 'search', ms: 5, code: 'invalid-argument' },
    { call: 'related', ms: 5, code: 'invalid-argument' },
  ]);
  noContent(run.entries);
});

test('a scopes call in flight when Latent unloads rejects unloaded', async () => {
  const run = apiSetup({ scopes: () => [{ name: 'A', usable: true }] });
  const call = run.v1.scopes();
  run.dispose();
  await assert.rejects(call, { code: 'not-ready', reason: 'unloaded' });
});

// --- links (public-api spec, "Links answer through the API as in core"; link-graph design Q6) ---------

const neighbour = (path, mentions, over = {}) => ({ path, title: path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, ''), mentions, degree: 3, hub: false, ...over });
const coreLinks = () => ({
  outgoing: [neighbour('Notes/Pipeline.md', 2, { score: 0.5, chunkId: 'SECRET-chunk' })],
  backlinks: [neighbour('Projects/Plan.md', 1)],
  totals: { outgoing: 1, backlinks: 1, unresolved: 1, internal: 7 },
  unresolved: [{ text: 'Missing page', mentions: 1, source: 'SECRET' }],
  partial: false,
  vector: [1, 2, 3],
});

test('links is a feature and the version stays 1.0.0', () => {
  const { v1 } = apiSetup();
  assert.equal(v1.supports('links'), true);
  assert.equal(v1.supports('heading-search'), false);
  assert.equal(v1.apiVersion, '1.0.0');
});

test('links passes its arguments to core untouched and maps the answer to a new plain object, field by field', async () => {
  const core = coreLinks();
  const run = apiSetup({ links: async () => core });
  const options = { direction: 'out', limit: 5, query: 'x', where: { tag: 'x' }, scope: 'wiki', extra: 1 };
  const answer = await run.v1.links('Notes/Lakehouse.md', options);
  assert.equal(run.calls.links[0][0], 'Notes/Lakehouse.md');
  assert.equal(run.calls.links[0][1], options);
  assert.deepStrictEqual(answer, {
    outgoing: [{ path: 'Notes/Pipeline.md', title: 'Pipeline', link: 'Pipeline', mentions: 2, degree: 3, hub: false, score: 0.5 }],
    backlinks: [{ path: 'Projects/Plan.md', title: 'Plan', link: 'Plan', mentions: 1, degree: 3, hub: false }],
    totals: { outgoing: 1, backlinks: 1, unresolved: 1 },
    unresolved: [{ text: 'Missing page', mentions: 1 }],
    partial: false,
  });
  assertPlain(answer);
  assert.equal('mode' in answer, false);
  assert.equal('score' in answer.backlinks[0], false);
  assert.doesNotMatch(JSON.stringify(answer), /SECRET|vector|internal/);
});

test('links: a mode is mapped when core has one', async () => {
  const run = apiSetup({ links: async () => ({ ...coreLinks(), mode: 'keyword' }) });
  assert.equal((await run.v1.links('a.md', { query: 'x' })).mode, 'keyword');
});

test('links: the link of a hit is the one a search hit of the note carries', async () => {
  const seen = [];
  const run = apiSetup({ links: async () => coreLinks(), linkText: (path, headings) => { seen.push([path, headings]); return `[${path}]`; } });
  const answer = await run.v1.links('a.md');
  assert.deepEqual(answer.outgoing.map((hit) => hit.link), ['[Notes/Pipeline.md]']);
  assert.deepEqual(seen.map(([, headings]) => headings), [undefined, undefined]);
});

test('links: a changed answer changes nothing of core or of the next answer', async () => {
  const core = coreLinks();
  const run = apiSetup({ links: async () => core });
  const first = await run.v1.links('a.md');
  first.outgoing.length = 0;
  first.backlinks[0].path = 'changed';
  first.totals.outgoing = 99;
  first.unresolved.push({ text: 'x', mentions: 1 });
  assert.equal(core.outgoing.length, 1);
  assert.equal(core.backlinks[0].path, 'Projects/Plan.md');
  const second = await run.v1.links('a.md');
  assert.equal(second.outgoing.length, 1);
  assert.equal(second.backlinks[0].path, 'Projects/Plan.md');
  assert.equal(second.totals.outgoing, 1);
  assert.equal(second.unresolved.length, 1);
});

test('links: codes are kept; an unloaded object rejects unloaded without reaching core', async () => {
  for (const [error, code] of [
    [new SearchError('excluded'), 'excluded'],
    [new SearchError('not-found'), 'not-found'],
    [new SearchError('invalid-argument'), 'invalid-argument'],
    [new SearchError('aborted'), 'aborted'],
  ]) {
    const run = apiSetup({ links: async () => { throw error; } });
    await assert.rejects(run.v1.links('Privat/Geheimnis.md'), (thrown) => isLatentError(thrown) && thrown.code === code);
  }
  const unloaded = apiSetup();
  unloaded.dispose();
  await assert.rejects(unloaded.v1.links('a.md'), { name: 'LatentError', code: 'not-ready', reason: 'unloaded' });
  assert.equal(unloaded.calls.links.length, 0);
  await assert.rejects(apiSetup({ links: async () => { throw notReady('starting'); } }).v1.links('a.md'), { code: 'not-ready', reason: 'starting' });
});

test('links writes one debug line with the counts and the time, no path, link text or query', async () => {
  const core = coreLinks();
  core.outgoing[0].path = 'Privat/Geheimnis.md';
  core.unresolved[0].text = 'Geheimwort';
  const run = apiSetup({ links: async () => core });
  await run.v1.links('Privat/Geheimnis.md', { query: 'Geheimwort' });
  assert.deepEqual(lines(run.entries), [['debug', 'API call', { call: 'links', ms: 5, outgoing: 1, backlinks: 1, unresolved: 1 }]]);
  noContent(run.entries);
});

test('links: a refusal is a debug line with its code; a failure is warned about', async () => {
  const run = apiSetup({
    links: async (path) => { throw path === 'x.md' ? new SearchError('excluded') : new TypeError('Privat/Geheimnis.md Geheimwort'); },
  });
  await assert.rejects(run.v1.links('x.md'), { code: 'excluded' });
  await assert.rejects(run.v1.links('y.md'), { code: 'internal' });
  assert.deepEqual(lines(run.entries), [
    ['debug', 'API call', { call: 'links', ms: 5, code: 'excluded' }],
    ['debug', 'API call', { call: 'links', ms: 5, code: 'internal' }],
    ['warn', 'API call failed', { call: 'links', code: 'internal', ms: 5 }],
  ]);
  noContent(run.entries);
});

test('a links call in flight when Latent unloads rejects unloaded', async () => {
  const run = apiSetup({ links: async () => coreLinks() });
  const call = run.v1.links('a.md');
  run.dispose();
  await assert.rejects(call, { code: 'not-ready', reason: 'unloaded' });
});

// --- find note and the outline (public-api spec; find-note-and-outline design Q4 to Q7) ---------------

const coreMatch = (path, matchedOn, over = {}) => ({ path, title: path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, ''), matchedOn, score: -1, chunkId: 'SECRET-chunk', ...over });

test('find-note and outline are features, heading-search is not, and the version stays 1.0.0', () => {
  const { v1 } = apiSetup();
  assert.equal(v1.supports('find-note'), true);
  assert.equal(v1.supports('outline'), true);
  assert.equal(v1.supports('heading-search'), false);
  assert.equal(v1.apiVersion, '1.0.0');
});

test('findNote passes its arguments to core untouched and maps each hit field by field, alias only on an alias hit', async () => {
  const core = { results: [coreMatch('Projects/Plan.md', 'alias', { alias: 'Q3 roadmap' }), coreMatch('Notes/Lakehouse.md', 'title', { alias: 'ignored' }), coreMatch('Notes/Plain.md', 'path')], internal: 7 };
  const run = apiSetup({ findNote: async () => core });
  const options = { limit: 3 };
  const answer = await run.v1.findNote('q3', options);
  assert.equal(run.calls.findNote[0][0], 'q3');
  assert.equal(run.calls.findNote[0][1], options);
  assert.deepStrictEqual(answer, {
    results: [
      { path: 'Projects/Plan.md', title: 'Plan', link: 'Plan', matchedOn: 'alias', alias: 'Q3 roadmap' },
      { path: 'Notes/Lakehouse.md', title: 'Lakehouse', link: 'Lakehouse', matchedOn: 'title' },
      { path: 'Notes/Plain.md', title: 'Plain', link: 'Plain', matchedOn: 'path' },
    ],
  });
  assert.deepEqual(Object.keys(answer.results[0]), ['path', 'title', 'link', 'matchedOn', 'alias']);
  assert.deepEqual(Object.keys(answer.results[1]), ['path', 'title', 'link', 'matchedOn']);
  assertPlain(answer);
});

test('findNote: the link is the one a note-level hit of the note carries', async () => {
  const seen = [];
  const run = apiSetup({ findNote: async () => ({ results: [coreMatch('a/b.md', 'title')] }), linkText: (path, headings) => { seen.push([path, headings]); return `[${path}]`; } });
  assert.equal((await run.v1.findNote('b')).results[0].link, '[a/b.md]');
  assert.deepEqual(seen, [['a/b.md', undefined]]);
});

test('findNote: a changed answer changes nothing of core or of the next answer', async () => {
  const core = { results: [coreMatch('A.md', 'title')] };
  const run = apiSetup({ findNote: async () => core });
  const first = await run.v1.findNote('a');
  first.results[0].path = 'changed';
  first.results.push('x');
  assert.equal(core.results[0].path, 'A.md');
  assert.equal(core.results.length, 1);
  assert.equal((await run.v1.findNote('a')).results[0].path, 'A.md');
});

test('findNote: codes are kept; an unloaded object rejects unloaded without reaching core', async () => {
  for (const [error, code] of [
    [new SearchError('invalid-argument'), 'invalid-argument'],
    [new SearchError('aborted'), 'aborted'],
  ]) {
    const run = apiSetup({ findNote: async () => { throw error; } });
    await assert.rejects(run.v1.findNote('Geheimwort'), (thrown) => isLatentError(thrown) && thrown.code === code);
  }
  await assert.rejects(apiSetup({ findNote: async () => { throw notReady('starting'); } }).v1.findNote('a'), { code: 'not-ready', reason: 'starting' });
  const unloaded = apiSetup();
  unloaded.dispose();
  await assert.rejects(unloaded.v1.findNote('a'), { name: 'LatentError', code: 'not-ready', reason: 'unloaded' });
  assert.equal(unloaded.calls.findNote.length, 0);
});

test('findNote writes one debug line with the count and the time, no query, path, title or alias', async () => {
  const run = apiSetup({ findNote: async () => ({ results: [coreMatch('Privat/Geheimnis.md', 'alias', { alias: 'Geheimwort' })] }) });
  await run.v1.findNote('Geheimwort');
  assert.deepEqual(lines(run.entries), [['debug', 'API call', { call: 'findNote', ms: 5, results: 1 }]]);
  noContent(run.entries);
});

test('findNote: a refusal is a debug line with its code; a failure is warned about', async () => {
  const run = apiSetup({
    findNote: async (query) => { throw query === 'x' ? new SearchError('invalid-argument') : new TypeError('Privat/Geheimnis.md Geheimwort'); },
  });
  await assert.rejects(run.v1.findNote('x'), { code: 'invalid-argument' });
  await assert.rejects(run.v1.findNote('y'), { code: 'internal' });
  assert.deepEqual(lines(run.entries), [
    ['debug', 'API call', { call: 'findNote', ms: 5, code: 'invalid-argument' }],
    ['debug', 'API call', { call: 'findNote', ms: 5, code: 'internal' }],
    ['warn', 'API call failed', { call: 'findNote', code: 'internal', ms: 5 }],
  ]);
  noContent(run.entries);
});

test('a findNote call in flight when Latent unloads rejects unloaded', async () => {
  const run = apiSetup({ findNote: async () => ({ results: [] }) });
  const call = run.v1.findNote('a');
  run.dispose();
  await assert.rejects(call, { code: 'not-ready', reason: 'unloaded' });
});

test('readSection: the outline is mapped entry by entry, a read without it has exactly the old keys', async () => {
  const outline = [
    { level: 1, heading: 'Week 1', line: 0, locator: { path: 'p.md', headings: ['Week 1'], lines: [0, 2] }, extra: 1 },
    { level: 2, heading: 'Notes', line: 4, locator: { path: 'p.md', headings: ['Week 2', 'Notes'], headingOrdinals: [1, 2], lines: [14, 16] } },
  ];
  const withOutline = apiSetup({ readSection: async () => ({ locator: { path: 'p.md' }, text: 't', stale: false, outline }) });
  const options = { outline: true };
  const answer = await withOutline.v1.readSection({ path: 'p.md' }, options);
  assert.equal(withOutline.calls.readSection[0][1], options);
  assert.deepStrictEqual(answer.outline, [
    { level: 1, heading: 'Week 1', line: 0, locator: { path: 'p.md', headings: ['Week 1'], lines: [0, 2] } },
    { level: 2, heading: 'Notes', line: 4, locator: { path: 'p.md', headings: ['Week 2', 'Notes'], headingOrdinals: [1, 2], lines: [14, 16] } },
  ]);
  assertPlain(answer);
  answer.outline[0].locator.headings.push('changed');
  assert.deepEqual(outline[0].locator.headings, ['Week 1']);

  const plain = apiSetup({ readSection: async () => ({ locator: { path: 'p.md' }, text: 't', stale: false }) });
  assert.deepEqual(Object.keys(await plain.v1.readSection({ path: 'p.md' })), ['locator', 'link', 'text', 'stale']);
});

test('readSection with the outline: excluded is kept as a code, and the log line holds no heading', async () => {
  const run = apiSetup({ readSection: async () => { throw new SearchError('excluded'); } });
  await assert.rejects(run.v1.readSection({ path: 'Privat/Geheimnis.md' }, { outline: true }), { code: 'excluded' });
  assert.deepEqual(lines(run.entries), [['debug', 'API call', { call: 'readSection', ms: 5, code: 'excluded' }]]);
  noContent(run.entries);
});

// --- the relevance cutoff (public-api spec; search-cutoff-api design Q2, Q7) --------------------------

const { createLatentV1 } = loadSource('api/latent-v1.ts');
const { RelatedService } = loadSource('core/retrieval/related.ts');
const { searchSetup } = require('./helpers/search-setup.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');
const { IDBFactory } = require('fake-indexeddb');

/** A vector at cosine `similarity` to the query; `simNNN` puts a text at 0.NNN, `filler` far away. */
const bySimilarity = (text) => {
  const marked = /sim(\d{3})/.exec(text);
  const similarity = marked ? Number(marked[1]) / 1000 : /filler/.test(text) ? 0 : 1;
  const vector = new Float32Array(384);
  vector[0] = similarity;
  vector[1] = Math.sqrt(1 - similarity * similarity);
  return vector;
};

/** `api.v1` over the real search and related services, with fixed vectors and the default `normal`. */
async function realV1(files, options = {}) {
  globalThis.indexedDB = new IDBFactory();
  const run = await searchSetup({ files, vectorFor: bySimilarity, ...options });
  const related = new RelatedService({ ...run.deps, log: recordingLog().log });
  related.start();
  const { log, entries } = recordingLog();
  const { v1 } = createLatentV1({
    search: run.service,
    related,
    sections: {},
    settle: {},
    scopes: run.searchScopes,
    links: {},
    findNote: {},
    vaultIndex: run.index,
    keywords: run.keywords,
    scope: run.scope,
    linkText: { linkText: (path) => path },
    timers: fakeTimers(),
    now: run.deps.now,
    log,
  });
  return { v1, run, entries };
}

const AUSTRALIA = 'what is the capital of Australia';
const CHATTER = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`N/${String(i).padStart(2, '0')}.md`, `filler what is the of ${i} sim7${String(i).padStart(2, '0')}`]));
const pathsOf = (answer) => answer.results.map((entry) => entry.locator.path);

test('relevance is a feature and the version stays 1.0.0', () => {
  const { v1 } = apiSetup();
  assert.equal(v1.supports('relevance'), true);
  assert.equal(v1.apiVersion, '1.0.0');
});

test('an off-topic query is empty with `cut`, and `all` gives hits without `match` and no `cut`', async () => {
  const { v1 } = await realV1(CHATTER);
  const normal = await v1.search(AUSTRALIA);
  assert.deepEqual([normal.results, normal.partial], [[], false]);
  assert.ok(normal.cut > 0);
  const all = await v1.search(AUSTRALIA, { relevance: 'all' });
  assert.equal(all.results.length, 10);
  assert.ok(all.results.every((entry) => !('match' in entry)));
  assert.ok(!('cut' in all));
});

test('at normal every hit has a `match`, and no key names a similarity', async () => {
  const { v1 } = await realV1({ ...CHATTER, 'cdc.md': 'change data capture reads the log sim930' });
  for (const answer of [await v1.search('change data capture'), await v1.related({ text: 'change data capture' })]) {
    assert.ok(answer.results.length > 0);
    assert.equal(typeof answer.cut, 'number');
    for (const entry of answer.results) {
      assert.ok(['strong', 'weak', 'keyword'].includes(entry.match), entry.match);
      assert.deepEqual(Object.keys(entry).filter((key) => /similar|floor|threshold|band/i.test(key)), []);
    }
  }
});

test('hits by keywords alone have `match` keyword', async () => {
  const { v1 } = await realV1({ 'a.md': 'lakehouse notes' });
  const answer = await v1.search('lakehouse', { mode: 'keyword' });
  assert.deepEqual(answer.results.map((entry) => entry.match), ['keyword']);
});

test('nothing indexed is `cut` 0, and an excluded note is neither a hit nor counted', async () => {
  const empty = await realV1({});
  const nothing = await empty.v1.search('lakehouse', { mode: 'keyword' });
  assert.deepEqual([nothing.results, nothing.cut], [[], 0]);

  const hidden = await realV1({ 'Private/Lakehouse.md': 'lakehouse', 'a.md': 'filler' }, { excludeRules: 'folder: Private' });
  const answer = await hidden.v1.search('lakehouse', { mode: 'keyword', relevance: 'normal' });
  assert.deepEqual([answer.results, answer.cut], [[], 0]);
  assert.ok(!pathsOf(await hidden.v1.search('lakehouse', { relevance: 'all' })).includes('Private/Lakehouse.md'));
});

test('an unknown level rejects invalid-argument in search and related', async () => {
  const { v1, entries } = await realV1({ 'a.md': 'lakehouse' });
  await assert.rejects(v1.search('lakehouse', { relevance: 'loud' }), { code: 'invalid-argument' });
  await assert.rejects(v1.related({ text: 'lakehouse' }, { relevance: 'loud' }), { code: 'invalid-argument' });
  // Only the code: neither the level nor a query word is logged.
  const text = JSON.stringify(entries);
  assert.ok(!/loud|lakehouse/i.test(text), text);
  assert.deepEqual(entries.map((entry) => Object.keys(entry.details[0]).sort()), [['call', 'code', 'ms'], ['call', 'code', 'ms']]);
});

test('the debug line has the level asked and `cut`, and neither when there is none', async () => {
  const run = apiSetup({ search: async () => ({ results: [], partial: false, mode: 'hybrid', cut: 7 }), related: async () => response });
  await run.v1.search('Geheimwort', { relevance: 'strict' });
  await run.v1.related({ text: 'Geheimwort' }, { relevance: 'all' });
  assert.deepEqual(lines(run.entries), [
    ['debug', 'API call', { call: 'search', ms: 5, results: 0, relevance: 'strict', cut: 7 }],
    ['debug', 'API call', { call: 'related', ms: 5, results: 1, relevance: 'all' }],
  ]);
  noContent(run.entries);

  const off = await realV1({ 'a.md': 'lakehouse' }, { resultCutoff: 'off' });
  await off.v1.search('lakehouse');
  assert.deepEqual(Object.keys(off.entries[0].details[0]), ['call', 'ms', 'results']);
});
