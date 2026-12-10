// The option checks and filters of the fake (api-conformance design D2): core's limits and codes, and
// filters that never match what cannot be known.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { checkSearch, checkRelated, checkReadSection, checkSettle, checkLinks, checkFindNote, throwIfAborted, compileFilter, isUsableFilter } = loadSource(
  '../packages/obsidian-latent/src/testing/requests.ts',
);
const { isLatentError } = loadSource('../packages/obsidian-latent/src/errors.ts');

const MARK = 'Geheimwort';
const returnable = (name) => name.toLowerCase() === 'owner';
const { createLatentError } = loadSource('../packages/obsidian-latent/src/errors.ts');
const SCOPES = { wiki: { folder: 'Wiki' } };
const scopeFilter = (name) => {
  if (typeof name !== 'string' || SCOPES[name.trim().toLowerCase()] === undefined) throw createLatentError('invalid-argument');
  return SCOPES[name.trim().toLowerCase()];
};
const search = (query, options) => checkSearch(query, options, returnable, scopeFilter);
const related = (target, options) => checkRelated(target, options, returnable, scopeFilter);

const refused = (work, code = 'invalid-argument') =>
  assert.throws(work, (error) => {
    assert.ok(isLatentError(error), String(error));
    assert.equal(error.code, code);
    assert.ok(!error.message.includes(MARK), error.message);
    return true;
  });

test('the query: 1 to 1,000 characters after trimming', () => {
  assert.equal(search('  a  ').query, 'a');
  assert.equal(search(` ${'a'.repeat(1000)} `).query.length, 1000);
  for (const query of ['', '   ', MARK.repeat(101), 'a'.repeat(1001), undefined, 4]) refused(() => search(query));
});

test('search options: defaults, limits, levels and modes', () => {
  const { limit, level, mode } = search('a');
  assert.deepEqual({ limit, level, mode }, { limit: 10, level: 'section', mode: 'hybrid' });
  assert.equal(search('a', { limit: 1 }).limit, 1);
  assert.equal(search('a', { limit: 100, level: 'note', mode: 'keyword', later: true }).limit, 100);
  for (const options of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { level: MARK }, { mode: MARK }, MARK, []]) {
    refused(() => search('a', options));
  }
});

test('related targets: exactly one kind; a locator without headings stands for its note', () => {
  assert.deepEqual(related({ path: 'a.md' }).target, { kind: 'path', path: 'a.md' });
  assert.deepEqual(related({ locator: { path: 'a.md' } }).target, { kind: 'path', path: 'a.md' });
  assert.deepEqual(related({ locator: { path: 'a.md', headings: ['H'], headingOrdinals: [2] } }).target, {
    kind: 'section',
    path: 'a.md',
    headings: [{ text: 'H', ordinal: 2 }],
  });
  assert.equal(related({ text: ` ${'x'.repeat(10_000)} ` }).target.text.length, 10_000);
  assert.equal(related({ path: 'a.md' }).level, 'note');
  for (const target of [{}, { path: MARK, text: MARK }, { path: '' }, { text: '  ' }, { text: 'x'.repeat(10_001) }, { locator: {} }, MARK]) {
    refused(() => related(target));
  }
});

test('readSection: maxChars 1 to 100,000, and a well formed locator', () => {
  assert.equal(checkReadSection({ path: 'a.md' }).maxChars, 20_000);
  assert.equal(checkReadSection({ path: 'a.md' }).headings, null);
  assert.equal(checkReadSection({ path: 'a.md' }, { maxChars: 100_000 }).maxChars, 100_000);
  for (const maxChars of [0, 100_001, 2.5]) refused(() => checkReadSection({ path: 'a.md' }, { maxChars }));
  const bad = [
    {},
    { path: '' },
    { path: 'a.md', headings: MARK },
    { path: 'a.md', headings: ['a'], headingOrdinals: [0] },
    { path: 'a.md', headings: ['a'], headingOrdinals: [1, 1] },
    { path: 'a.md', lines: [3, 2] },
  ];
  for (const locator of bad) refused(() => checkReadSection(locator));
});

test('settle: 0 to 1,000 paths of 1 to 4,096 characters, timeoutMs 0 to 60,000', () => {
  assert.deepEqual(checkSettle(['a.md', 'a.md']), { paths: ['a.md', 'a.md'], timeoutMs: 10_000, signal: undefined });
  assert.deepEqual(checkSettle([]).paths, []);
  assert.equal(checkSettle(['a.md'], { timeoutMs: 0 }).timeoutMs, 0);
  assert.equal(checkSettle(['a.md'], { timeoutMs: 60_000, other: 1 }).timeoutMs, 60_000);
  assert.equal(checkSettle(Array.from({ length: 1000 }, (_, i) => `${i}.md`)).paths.length, 1000);
  refused(() => checkSettle(Array.from({ length: 1001 }, (_, i) => `${i}.md`)));
  refused(() => checkSettle(['a'.repeat(4097)]));
  assert.equal(checkSettle(['a'.repeat(4096)]).paths.length, 1);
  for (const bad of [undefined, null, 'a.md', {}, [''], [3], [MARK, 3]]) refused(() => checkSettle(bad));
  for (const timeoutMs of [-1, 60_001, NaN, Infinity, '5', null]) refused(() => checkSettle(['a.md'], { timeoutMs }));
  refused(() => checkSettle(['a.md'], 3));
});

test('an aborted signal', () => {
  const controller = new AbortController();
  throwIfAborted(controller.signal);
  throwIfAborted(undefined);
  controller.abort();
  refused(() => throwIfAborted(controller.signal), 'aborted');
});

test('filters of one known kind, at most 8 deep and 64 in all', () => {
  const where = (filter) => search('a', { where: filter });
  const nested = (depth) => (depth === 1 ? { tag: 'a' } : { not: nested(depth - 1) });
  where(nested(8));
  refused(() => where(nested(9)));
  where({ all: Array.from({ length: 63 }, () => ({ tag: 'a' })) });
  refused(() => where({ all: Array.from({ length: 64 }, () => ({ tag: 'a' })) }));
  const bad = [
    { nope: MARK },
    { tag: 'a', folder: 'b' },
    {},
    { tag: '#' },
    { folder: '/' },
    { all: MARK },
    { modified: {} },
    { modified: { after: MARK } },
    { modified: { after: '2026-02-30' } },
    { property: 'salary', op: 'exists' },
    { property: 'owner', op: MARK, value: 'x' },
    { property: 'owner', op: 'exists', value: 'x' },
    { property: 'owner', op: 'eq' },
    { property: 'owner', op: 'lt', value: true },
  ];
  for (const filter of bad) refused(() => where(filter));
  where({ property: 'Owner', op: 'exists' });
});

const facts = (over) => ({
  path: 'Notes/Sub/a.md',
  tags: ['Data/Lake'],
  properties: { Owner: 'Team A', n: 5, due: '2026-03-01', list: ['x', 'y'], empty: null },
  modified: Date.parse('2026-06-15T12:00:00Z'),
  ...over,
});
const matches = (filter, over) => compileFilter(filter)(facts(over));

test('folder, tag and the combinators', () => {
  assert.ok(matches({ folder: 'Notes' }));
  assert.ok(matches({ folder: '/Notes/Sub/' }));
  assert.ok(!matches({ folder: 'Note' }));
  assert.ok(matches({ tag: '#data' }));
  assert.ok(matches({ tag: 'data/lake' }));
  assert.ok(!matches({ tag: 'lake' }));
  assert.ok(matches({ all: [{ folder: 'Notes' }, { tag: 'data' }] }));
  assert.ok(!matches({ all: [{ folder: 'Notes' }, { tag: 'other' }] }));
  assert.ok(matches({ any: [{ tag: 'other' }, { tag: 'data' }] }));
  assert.ok(!matches({ any: [] }));
  assert.ok(matches({ not: { tag: 'other' } }));
});

test('the eight property operators', () => {
  const property = (name, op, value) => matches({ property: name, op, ...(value === undefined ? {} : { value }) });
  assert.ok(property('owner', 'exists'));
  assert.ok(!property('empty', 'exists'));
  assert.ok(property('owner', 'eq', 'team a'));
  assert.ok(property('owner', 'ne', 'team b'));
  assert.ok(!property('missing', 'ne', 'team b'));
  assert.ok(property('owner', 'contains', 'EAM'));
  assert.ok(property('list', 'contains', 'x'));
  assert.ok(property('n', 'lt', 6) && property('n', 'lte', 5) && property('n', 'gt', 4) && property('n', 'gte', 5));
  assert.ok(property('due', 'lt', '2026-04-01'));
  assert.ok(!property('owner', 'gt', 1));
});

test('modified by date or date-time; a note without a time matches nothing, also under not', () => {
  assert.ok(matches({ modified: { after: '2026-06-15', before: '2026-06-16T00:00:00Z' } }));
  assert.ok(!matches({ modified: { before: '2026-06-15' } }));
  const timeless = { modified: null };
  assert.ok(!matches({ modified: { after: '2000-01-01' } }, timeless));
  assert.ok(!matches({ not: { modified: { after: '2000-01-01' } } }, timeless));
  assert.ok(!matches({ not: { all: [{ modified: { after: '2000-01-01' } }] } }, timeless));
  assert.ok(matches({ any: [{ modified: { after: '2000-01-01' } }, { tag: 'data' }] }, timeless));
});

// --- search scopes (search-scopes design Q6) -----------------------------------------------------------

test('a scope alone is the filter, with a where it is their AND, on search and related', () => {
  assert.deepEqual(search('a', { scope: 'Wiki' }).where, { folder: 'Wiki' });
  assert.deepEqual(search('a', { scope: ' WIKI ', where: { tag: 'x' } }).where, { all: [{ folder: 'Wiki' }, { tag: 'x' }] });
  assert.deepEqual(related({ path: 'a.md' }, { scope: 'wiki' }).where, { folder: 'Wiki' });
  assert.deepEqual(related({ path: 'a.md' }, { scope: 'wiki', where: { tag: 'x' } }).where, { all: [{ folder: 'Wiki' }, { tag: 'x' }] });
  assert.equal(search('a', { scope: undefined }).where, undefined);
});

test('an unknown or malformed scope is refused, and the caller\'s where is still checked', () => {
  for (const scope of ['', '   ', null, 7, {}, 'Nowhere']) {
    refused(() => search('a', { scope }));
    refused(() => related({ path: 'a.md' }, { scope }));
  }
  refused(() => search('a', { scope: 'wiki', where: { property: 'salary', op: 'exists' } }));
});

test('isUsableFilter: the same checks as a caller\'s where, without throwing', () => {
  assert.equal(isUsableFilter({ folder: 'A' }, returnable), true);
  assert.equal(isUsableFilter({ property: 'owner', op: 'exists' }, returnable), true);
  for (const filter of [{ property: 'salary', op: 'exists' }, { tag: 'a', folder: 'b' }, null, 'text', [], {}]) {
    assert.equal(isUsableFilter(filter, returnable), false, JSON.stringify(filter));
  }
});

// --- links (link-graph design Q8): the checks of Latent's links call ------------------------------------

const links = (path, options) => checkLinks(path, options, returnable, scopeFilter);

test('links: defaults, directions, limits, query', () => {
  assert.deepEqual(links('a.md'), { path: 'a.md', query: null, direction: 'both', limit: 20, where: undefined, signal: undefined });
  for (const direction of ['out', 'in', 'both']) assert.equal(links('a.md', { direction }).direction, direction);
  for (const direction of ['sideways', '', null, 3]) refused(() => links('a.md', { direction }));
  for (const limit of [0, 101, 1.5, '5', null, NaN]) refused(() => links('a.md', { limit }));
  assert.equal(links('a.md', { limit: 100 }).limit, 100);
  assert.equal(links('a.md', { query: ' pear ' }).query, 'pear');
  for (const query of ['', '  ', 'a'.repeat(1001), 4, null]) refused(() => links('a.md', { query }));
  assert.equal(links('a.md', { query: 'a'.repeat(1000) }).query.length, 1000);
  for (const path of ['', undefined, null, 4]) refused(() => links(path));
  refused(() => links('a.md', 'out'));
});

test('links: where and scope are checked as for a search, and ANDed', () => {
  assert.deepEqual(links('a.md', { where: { tag: 'x' } }).where, { tag: 'x' });
  assert.deepEqual(links('a.md', { scope: 'wiki' }).where, { folder: 'Wiki' });
  assert.deepEqual(links('a.md', { scope: 'wiki', where: { tag: 'x' } }).where, { all: [{ folder: 'Wiki' }, { tag: 'x' }] });
  refused(() => links('a.md', { scope: 'nowhere' }));
  refused(() => links('a.md', { where: { property: 'salary', op: 'exists' } }));
  refused(() => links('a.md', { scope: 'wiki', where: { author: 'x' } }));
});

test('links: the signal is passed on and further keys are ignored', () => {
  const { signal } = new AbortController();
  assert.equal(links('a.md', { signal, level: 'section', mode: 'keyword' }).signal, signal);
});

test('findNote: defaults, a trimmed query, a limit of 1 to 50, the signal passed on, further keys ignored', () => {
  assert.deepEqual(checkFindNote('  q3  '), { query: 'q3', limit: 10, signal: undefined });
  assert.equal(checkFindNote('x', { limit: 1 }).limit, 1);
  assert.equal(checkFindNote('x', { limit: 50 }).limit, 50);
  assert.equal(checkFindNote('x', { where: { tag: 'x' }, scope: 'wiki' }).limit, 10);
  const signal = new AbortController().signal;
  assert.equal(checkFindNote('x', { signal }).signal, signal);
});

test('findNote: the query and the options are refused as Latent refuses them, and the message repeats nothing', () => {
  for (const query of ['', '   ', undefined, null, 7, {}, 'x'.repeat(1001)]) refused(() => checkFindNote(query));
  for (const limit of [0, 51, 1.5, '10', NaN, null, -1]) refused(() => checkFindNote('x', { limit }));
  for (const options of ['five', 3, [], null, true]) refused(() => checkFindNote('x', options));
  refused(() => checkFindNote(MARK.repeat(200)));
  assert.equal(checkFindNote('x'.repeat(1000)).query.length, 1000);
});

test('readSection: outline is true, false or absent', () => {
  assert.equal(checkReadSection({ path: 'a.md' }).outline, false);
  assert.equal(checkReadSection({ path: 'a.md' }, { outline: true }).outline, true);
  assert.equal(checkReadSection({ path: 'a.md' }, { outline: false }).outline, false);
  for (const outline of ['yes', 1, 0, null, {}, []]) refused(() => checkReadSection({ path: 'a.md' }, { outline }));
});

// --- the cutoff level (search-cutoff-api design Q4) ---------------------------------------------------

test('relevance: the four levels on search and related, absent when not named, anything else refused', () => {
  for (const relevance of ['all', 'loose', 'normal', 'strict']) {
    assert.equal(search('a', { relevance }).relevance, relevance);
    assert.equal(related({ path: 'a.md' }, { relevance }).relevance, relevance);
  }
  assert.equal(search('a').relevance, undefined);
  for (const relevance of [MARK, 'loud', 'ALL', 'off', null, 1]) {
    refused(() => search('a', { relevance }));
    refused(() => related({ path: 'a.md' }, { relevance }));
  }
});
