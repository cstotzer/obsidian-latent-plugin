// Validation of a search request (retrieval spec "An invalid request is refused", "A property filter
// needs a returnable property"; hybrid-search design D9, D11).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { validateRequest } = loadSource('core/retrieval/request.ts');
const { isSearchError, SearchError } = loadSource('core/retrieval/errors.ts');

const returnable = (name) => ['status', 'priority'].includes(name.toLowerCase());
// A stand-in for the user's scopes: the fixed messages are SearchScopes' own (tests/retrieval-search-scopes.test.cjs).
const SCOPES = { wiki: { folder: 'Wiki' }, deep: { property: 'status', op: 'eq', value: 'done' } };
const rules = {
  isReturnable: returnable,
  scopeFilter: (name) => {
    if (typeof name !== 'string' || name.trim() === '') throw new SearchError('invalid-argument');
    const filter = SCOPES[name.trim().toLowerCase()];
    if (!filter) throw new SearchError('invalid-argument', 'No search scope has this name.');
    return filter;
  },
};
const validate = (query, options) => validateRequest(query, options, rules);

function refused(query, options, secret) {
  assert.throws(
    () => validate(query, options),
    (error) => {
      assert.equal(isSearchError(error) && error.code, 'invalid-argument', JSON.stringify(options));
      if (secret) assert.doesNotMatch(error.message, secret);
      return true;
    },
  );
}

test('defaults', () => {
  assert.deepEqual(validate('  zebra  '), { query: 'zebra', limit: 10, level: 'section', mode: 'hybrid', where: undefined, scoped: false, signal: undefined, filterKinds: [], cutoff: null });
  assert.equal(validate('zebra', {}).limit, 10);
});

test('the query must be a string with something in it, 1,000 characters at most', () => {
  refused('');
  refused('   ');
  refused(undefined);
  refused(42);
  refused('x'.repeat(1001), undefined, /xxx/);
  assert.equal(validate('x'.repeat(1000)).query.length, 1000);
});

test('limit, level and mode', () => {
  for (const limit of [0, 101, 2.5, '10', NaN, null]) refused('q', { limit });
  assert.equal(validate('q', { limit: 1 }).limit, 1);
  assert.equal(validate('q', { limit: 100 }).limit, 100);
  refused('q', { level: 'paragraph' }, /paragraph/);
  refused('q', { mode: 'fuzzy' }, /fuzzy/);
  assert.equal(validate('q', { level: 'note', mode: 'keyword' }).level, 'note');
  refused('q', 'limit=3');
});

test('unknown option keys are ignored', () => {
  assert.equal(validate('q', { fields: ['tags'] }).limit, 10);
});

test('every filter kind is accepted, and the kinds used are named', () => {
  const where = {
    all: [
      { tag: 'project' },
      { folder: 'Projekte' },
      { any: [{ property: 'Status', op: 'exists' }, { property: 'priority', op: 'gt', value: 3 }] },
      { not: { modified: { after: '2026-12-01', before: '2026-12-31T23:59:59Z' } } },
      { property: 'status', op: 'eq', value: true },
    ],
  };
  assert.deepEqual(validate('q', { where }).filterKinds, ['all', 'any', 'folder', 'modified', 'not', 'property', 'tag']);
});

test('a filter that is not understood is refused, never ignored', () => {
  for (const where of [
    { author: 'anna' },
    {},
    null,
    [],
    'tag:x',
    { tag: 'a', folder: 'b' },
    { tag: 'a', extra: 1 },
    { tag: '' },
    { tag: '#' },
    { tag: 3 },
    { folder: '/' },
    { folder: 3 },
    { all: {} },
    { any: [{ author: 'x' }] },
    { not: [] },
    { property: '', op: 'exists' },
    { property: 'status' },
    { property: 'status', op: 'like', value: 'x' },
    { property: 'status', op: 'exists', value: 'x' },
    { property: 'status', op: 'eq' },
    { property: 'status', op: 'eq', value: ['a'] },
    { property: 'status', op: 'eq', value: null },
    { property: 'status', op: 'lt', value: true },
    { property: 'status', op: 'gt', value: Infinity },
    { modified: {} },
    { modified: { after: 'yesterday' } },
    { modified: { after: '2026-02-30' } },
    { modified: { before: '2026-12-01T25:00:00Z' } },
    { modified: { after: 5 } },
    { modified: { after: '2026-12-01', since: '2026-12-01' } },
    { modified: '2026-12-01' },
  ]) refused('q', { where });
});

test('a property that is not returnable is refused wherever it stands', () => {
  refused('q', { where: { property: 'salary', op: 'exists' } }, /salary/);
  refused('q', { where: { not: { property: 'salary', op: 'gt', value: 100000 } } }, /salary|100000/);
  refused('q', { where: { any: [{ tag: 'x' }, { all: [{ property: 'salary', op: 'exists' }] }] } });
});

test('at most 8 levels and 64 filters', () => {
  const deep = (levels) => (levels === 1 ? { tag: 'x' } : { not: deep(levels - 1) });
  assert.ok(validate('q', { where: deep(8) }));
  refused('q', { where: deep(9) });
  const wide = (count) => ({ any: Array.from({ length: count - 1 }, () => ({ tag: 'x' })) });
  assert.ok(validate('q', { where: wide(64) }));
  refused('q', { where: wide(65) });
});

test('an error is recognised by its code, not its class', () => {
  assert.equal(isSearchError(new SearchError('aborted')), true);
  assert.equal(isSearchError({ code: 'not-ready', message: 'x' }), true);
  assert.equal(isSearchError(Object.assign(new Error('x'), { code: 'ENOENT' })), false);
  assert.equal(isSearchError(null), false);
});

// --- related and section reads (related-and-read design D1) ------------------------------------

const { validateRelated, validateReadSection } = loadSource('core/retrieval/request.ts');

const related = (target, options) => validateRelated(target, options, rules);

function refusedBy(work, secret) {
  assert.throws(work, (error) => {
    assert.equal(isSearchError(error) && error.code, 'invalid-argument', String(error));
    if (secret) assert.doesNotMatch(error.message, secret);
    return true;
  });
}

test('related: defaults, and the level is note', () => {
  assert.deepEqual(related({ path: 'a.md' }), {
    target: { kind: 'path', path: 'a.md' },
    limit: 10,
    level: 'note',
    where: undefined,
    scoped: false,
    signal: undefined,
    filterKinds: [],
    cutoff: null,
  });
  assert.equal(related({ path: 'a.md' }, { level: 'section', limit: 100 }).level, 'section');
  assert.deepEqual(related({ path: 'a.md' }, { where: { tag: 'x' }, mode: 'keyword' }).filterKinds, ['tag']);
});

test('related: a section target with ordinals defaulting to 1, and a locator without headings is the note', () => {
  assert.deepEqual(related({ locator: { path: 'a.md', headings: ['A', 'B'], lines: [1, 2] } }).target, {
    kind: 'section',
    path: 'a.md',
    headings: [{ text: 'A', ordinal: 1 }, { text: 'B', ordinal: 1 }],
  });
  assert.deepEqual(related({ locator: { path: 'a.md', headings: ['A'], headingOrdinals: [2] } }).target.headings, [{ text: 'A', ordinal: 2 }]);
  assert.deepEqual(related({ locator: { path: 'a.md', headings: [] } }).target, { kind: 'section', path: 'a.md', headings: [] });
  assert.deepEqual(related({ locator: { path: 'a.md' } }).target, { kind: 'path', path: 'a.md' });
});

test('related: text is trimmed, 1 to 10,000 characters', () => {
  assert.deepEqual(related({ text: '  zebra  ' }).target, { kind: 'text', text: 'zebra' });
  assert.equal(related({ text: 'x'.repeat(10000) }).target.text.length, 10000);
  refusedBy(() => related({ text: '   ' }));
  refusedBy(() => related({ text: 'geheim'.repeat(2000) }), /geheim/);
  refusedBy(() => related({ text: 3 }));
});

test('related: exactly one kind of target', () => {
  for (const target of [undefined, null, 'a.md', [], {}, { path: 'a.md', text: 'x' }, { path: 'a.md', locator: { path: 'a.md' } }, { path: '' }, { path: 3 }]) {
    refusedBy(() => related(target));
  }
});

const BAD_LOCATORS = [
  undefined,
  null,
  'a.md',
  {},
  { path: '' },
  { path: 3 },
  { path: 'a.md', headings: 'Geheim' },
  { path: 'a.md', headings: [1] },
  { path: 'a.md', headingOrdinals: [1] },
  { path: 'a.md', headings: ['A'], headingOrdinals: [1, 1] },
  { path: 'a.md', headings: ['A'], headingOrdinals: [0] },
  { path: 'a.md', headings: ['A'], headingOrdinals: [1.5] },
  { path: 'a.md', headings: ['A'], headingOrdinals: 1 },
  { path: 'a.md', lines: [1] },
  { path: 'a.md', lines: [2, 1] },
  { path: 'a.md', lines: [-1, 1] },
  { path: 'a.md', lines: [0, 1.5] },
  { path: 'a.md', lines: '1-2' },
];

test('related: bad locator fields, limit, level and filters are refused', () => {
  for (const locator of BAD_LOCATORS.filter((value) => value !== undefined)) refusedBy(() => related({ locator }), /Geheim/);
  for (const limit of [0, 101, 2.5, '10']) refusedBy(() => related({ path: 'a.md' }, { limit }));
  refusedBy(() => related({ path: 'a.md' }, { level: 'paragraph' }), /paragraph/);
  refusedBy(() => related({ path: 'a.md' }, 'limit=3'));
  refusedBy(() => related({ path: 'a.md' }, { where: { property: 'salary', op: 'exists' } }), /salary/);
  refusedBy(() => related({ path: 'a.md' }, { where: { author: 'x' } }));
});

test('read: locator and maxChars', () => {
  assert.deepEqual(validateReadSection({ path: 'a.md', headings: ['A'], lines: [1, 2] }), {
    path: 'a.md',
    headings: [{ text: 'A', ordinal: 1 }],
    lines: [1, 2],
    maxChars: 20000,
    outline: false,
    signal: undefined,
  });
  assert.deepEqual([validateReadSection({ path: 'a.md' }).headings, validateReadSection({ path: 'a.md' }).lines], [null, null]);
  assert.deepEqual(validateReadSection({ path: 'a.md', headings: [] }).headings, []);
  assert.equal(validateReadSection({ path: 'a.md' }, { maxChars: 1, other: true }).maxChars, 1);
  assert.equal(validateReadSection({ path: 'a.md' }, { maxChars: 100000 }).maxChars, 100000);
  for (const maxChars of [0, 100001, 1.5, '100', null]) refusedBy(() => validateReadSection({ path: 'a.md' }, { maxChars }));
  refusedBy(() => validateReadSection({ path: 'a.md' }, 3));
  for (const locator of BAD_LOCATORS) refusedBy(() => validateReadSection(locator), /Geheim/);
});

test('not-found and excluded are codes of their own, with fixed messages', () => {
  assert.equal(new SearchError('not-found').message, 'The note or section was not found.');
  assert.equal(new SearchError('excluded').message, "The note is excluded from Latent's index.");
  assert.equal(isSearchError({ code: 'not-found' }), true);
  assert.equal(isSearchError({ code: 'excluded' }), true);
  assert.equal(new SearchError('aborted').reason, undefined);
});

// --- settle (public-api spec "Settle checks its arguments and can be stopped"; index-settle design Q3) ----

const { validateSettle } = loadSource('core/retrieval/request.ts');

test('settle: defaults, duplicates kept, extra option keys ignored', () => {
  assert.deepEqual(validateSettle(['a.md', 'a.md', 'b.md']), {
    paths: ['a.md', 'a.md', 'b.md'],
    timeoutMs: 10000,
    signal: undefined,
  });
  assert.deepEqual(validateSettle([]).paths, []);
  const signal = new AbortController().signal;
  assert.equal(validateSettle(['a.md'], { timeoutMs: 0, signal, other: 1 }).timeoutMs, 0);
  assert.equal(validateSettle(['a.md'], { signal }).signal, signal);
  assert.equal(validateSettle(['a.md'], { timeoutMs: 60000 }).timeoutMs, 60000);
  assert.equal(validateSettle(['a.md'], undefined).timeoutMs, 10000);
});

test('settle: the limits hold on both sides', () => {
  const paths = (count) => Array.from({ length: count }, (_, i) => `N/${i}.md`);
  assert.equal(validateSettle(paths(1000)).paths.length, 1000);
  refusedBy(() => validateSettle(paths(1001)));
  assert.equal(validateSettle(['a'.repeat(4096)]).paths.length, 1);
  refusedBy(() => validateSettle(['a'.repeat(4097)]));
  refusedBy(() => validateSettle(['']));
  for (const timeoutMs of [-1, 60001, NaN, Infinity, '10', null, {}, true]) {
    refusedBy(() => validateSettle(['a.md'], { timeoutMs }));
  }
  assert.equal(validateSettle(['a.md'], { timeoutMs: 1.5 }).timeoutMs, 1.5);
});

test('settle: not an array, not a string, bad options or signal', () => {
  for (const bad of [undefined, null, 'a.md', 3, {}, { length: 1, 0: 'a.md' }]) refusedBy(() => validateSettle(bad));
  for (const entry of [3, null, undefined, {}, ['a.md']]) refusedBy(() => validateSettle(['a.md', entry]));
  for (const options of [3, 'x', null, [], true]) refusedBy(() => validateSettle(['a.md'], options));
  for (const signal of [3, 'x', true, null]) refusedBy(() => validateSettle(['a.md'], { signal }));
});

test('settle: the messages hold no path', () => {
  refusedBy(() => validateSettle(['Geheim/x.md', 3]), /Geheim/);
  refusedBy(() => validateSettle(['Geheim/x.md'], { timeoutMs: -5 }), /Geheim|-5/);
  const long = `Geheim/${'a'.repeat(5000)}`;
  refusedBy(() => validateSettle([long]), /Geheim/);
  const messages = [];
  for (const attempt of [() => validateSettle('x'), () => validateSettle(['a.md'], { timeoutMs: -1 })]) {
    try { attempt(); } catch (error) { messages.push(error.message); }
  }
  assert.deepEqual(messages, ['The paths are not valid (0 to 1,000 vault paths).', 'The timeout is not valid (0 to 60,000 ms).']);
});

// --- search scopes (search-scopes design Q2, Q5) ------------------------------------------------------

test('search: a scope alone becomes the filter, a scope with where is their AND, the kinds are the caller\'s only', () => {
  const alone = validate('q', { scope: 'Wiki' });
  assert.deepEqual([alone.where, alone.scoped, alone.filterKinds], [{ folder: 'Wiki' }, true, []]);
  const both = validate('q', { scope: ' WIKI ', where: { tag: 'x' } });
  assert.deepEqual(both.where, { all: [{ folder: 'Wiki' }, { tag: 'x' }] });
  assert.deepEqual([both.scoped, both.filterKinds], [true, ['tag']]);
  const plain = validate('q', { where: { tag: 'x' } });
  assert.deepEqual([plain.where, plain.scoped], [{ tag: 'x' }, false]);
  assert.equal(validate('q', { scope: undefined }).scoped, false);
});

test('related: a scope alone, and with where', () => {
  const alone = related({ path: 'a.md' }, { scope: 'wiki' });
  assert.deepEqual([alone.where, alone.scoped, alone.filterKinds], [{ folder: 'Wiki' }, true, []]);
  const both = related({ path: 'a.md' }, { scope: 'wiki', where: { folder: 'Other' } });
  assert.deepEqual(both.where, { all: [{ folder: 'Wiki' }, { folder: 'Other' }] });
  assert.deepEqual(both.filterKinds, ['folder']);
});

test('a scope that is empty, only spaces, null or not a string is refused; unknown ones with the scope\'s message', () => {
  for (const scope of ['', '   ', null, 7, {}, [], true]) {
    refusedBy(() => validate('q', { scope }), /scope/i);
    refusedBy(() => related({ path: 'a.md' }, { scope }));
  }
  assert.throws(() => validate('q', { scope: 'Nowhere-SECRET' }), (error) => {
    assert.equal(error.code, 'invalid-argument');
    assert.doesNotMatch(error.message, /SECRET|Nowhere/);
    return true;
  });
});

test('the caller\'s where is still checked on its own, scope or not: a scope never hides a bad filter', () => {
  refusedBy(() => validate('q', { scope: 'wiki', where: { property: 'salary', op: 'exists' } }));
  refusedBy(() => related({ path: 'a.md' }, { scope: 'wiki', where: { tag: 'a', folder: 'b' } }));
});

test('a where at the limits still passes with a scope: the limits apply to each filter, not to their AND', () => {
  const deep = (levels) => (levels === 1 ? { tag: 'x' } : { not: deep(levels - 1) });
  const wide = (count) => ({ any: Array.from({ length: count - 1 }, () => ({ tag: 'x' })) });
  assert.ok(validate('q', { scope: 'wiki', where: deep(8) }));
  assert.ok(validate('q', { scope: 'wiki', where: wide(64) }));
  refusedBy(() => validate('q', { scope: 'wiki', where: deep(9) }));
  refusedBy(() => validate('q', { scope: 'wiki', where: wide(65) }));
});

test('readSection takes no scope: it is ignored like any further key', () => {
  assert.deepEqual(validateReadSection({ path: 'a.md' }, { scope: 'wiki' }).path, 'a.md');
});

// --- links (link-graph design Q5, Q7) ------------------------------------------------------------

const { validateLinks, LINK_DIRECTIONS, DEFAULT_LINKS_LIMIT } = loadSource('core/retrieval/request.ts');

const links = (path, options) => validateLinks(path, options, rules);

test('links: defaults, both directions, 20 hits, no query', () => {
  assert.deepEqual(links('Notes/A.md'), {
    path: 'Notes/A.md',
    query: null,
    direction: 'both',
    limit: 20,
    where: undefined,
    scoped: false,
    signal: undefined,
    filterKinds: [],
  });
  assert.equal(DEFAULT_LINKS_LIMIT, 20);
  assert.deepEqual([...LINK_DIRECTIONS], ['out', 'in', 'both']);
  assert.equal(links('Notes/A.md', {}).limit, 20);
});

test('links: every direction, and nothing else', () => {
  for (const direction of ['out', 'in', 'both']) assert.equal(links('a.md', { direction }).direction, direction);
  for (const direction of ['sideways', '', 'OUT', null, 1, {}]) refusedBy(() => links('a.md', { direction }), /sideways/);
});

test('links: the limit is an integer from 1 to 100', () => {
  for (const limit of [0, 101, 1.5, '10', NaN, null, -1]) refusedBy(() => links('a.md', { limit }));
  assert.equal(links('a.md', { limit: 1 }).limit, 1);
  assert.equal(links('a.md', { limit: 100 }).limit, 100);
});

test('links: the path is a non-empty string', () => {
  for (const path of ['', undefined, null, 7, {}, ['a.md']]) refusedBy(() => links(path));
});

test('links: the query is absent, or 1 to 1,000 characters after trimming', () => {
  assert.equal(links('a.md').query, null);
  assert.equal(links('a.md', { query: undefined }).query, null);
  assert.equal(links('a.md', { query: '  pipeline  ' }).query, 'pipeline');
  for (const query of ['', '   ', null, 42, {}, ['x']]) refusedBy(() => links('a.md', { query }));
  assert.equal(links('a.md', { query: 'x'.repeat(1000) }).query.length, 1000);
  refusedBy(() => links('a.md', { query: 'x'.repeat(1001) }), /xxx/);
  assert.throws(() => links('a.md', { query: 'x'.repeat(1001) }), (error) => error.message === 'The query is too long (1,000 characters at most).');
});

test('links: where is checked as for a search, a property must be returnable', () => {
  assert.deepEqual(links('a.md', { where: { tag: 'x' } }).filterKinds, ['tag']);
  assert.deepEqual(links('a.md', { where: { folder: 'Projects' } }).where, { folder: 'Projects' });
  refusedBy(() => links('a.md', { where: { property: 'salary', op: 'exists' } }), /salary/);
  assert.throws(() => links('a.md', { where: { property: 'salary', op: 'exists' } }), (error) => /Returnable properties/.test(error.message));
  refusedBy(() => links('a.md', { where: { author: 'x' } }));
  assert.equal(links('a.md', { where: { property: 'status', op: 'exists' } }).where.property, 'status');
});

test('links: a scope is resolved to its filter, unknown and unusable ones are refused', () => {
  const scoped = links('a.md', { scope: ' WIKI ' });
  assert.deepEqual([scoped.where, scoped.scoped, scoped.filterKinds], [{ folder: 'Wiki' }, true, []]);
  for (const scope of ['', '   ', null, 7, {}]) refusedBy(() => links('a.md', { scope }));
  assert.throws(() => links('a.md', { scope: 'Nowhere-SECRET' }), (error) => {
    assert.equal(error.code, 'invalid-argument');
    assert.doesNotMatch(error.message, /SECRET|Nowhere/);
    return true;
  });
});

test('links: a scope AND where is their AND, the kinds are the caller\'s only', () => {
  const both = links('a.md', { scope: 'wiki', where: { tag: 'x' } });
  assert.deepEqual(both.where, { all: [{ folder: 'Wiki' }, { tag: 'x' }] });
  assert.deepEqual(both.filterKinds, ['tag']);
  refusedBy(() => links('a.md', { scope: 'wiki', where: { property: 'salary', op: 'exists' } }));
});

test('links: options that are not an object are refused, further keys are ignored', () => {
  for (const options of ['out', 3, [], null, true]) refusedBy(() => links('a.md', options));
  assert.equal(links('a.md', { fields: ['tags'], mode: 'keyword', level: 'section' }).limit, 20);
  const signal = new AbortController().signal;
  assert.equal(links('a.md', { signal }).signal, signal);
});

test('links: search and related still check their level', () => {
  refused('q', { level: 'paragraph' });
  refusedBy(() => related({ path: 'a.md' }, { level: 'paragraph' }));
  assert.equal(validate('q', { level: 'note' }).level, 'note');
  assert.equal(related({ path: 'a.md' }, { limit: 100 }).limit, 100);
});

// --- find note (find-note-and-outline design Q3, Q6) -----------------------------------------------

const { validateFindNote, DEFAULT_FIND_LIMIT, MAX_FIND_LIMIT } = loadSource('core/retrieval/request.ts');

const find = (query, options) => validateFindNote(query, options);

test('findNote: defaults, a trimmed query, 10 hits', () => {
  assert.deepEqual(find('  q3 plan  '), { query: 'q3 plan', limit: 10, signal: undefined });
  assert.deepEqual([DEFAULT_FIND_LIMIT, MAX_FIND_LIMIT], [10, 50]);
  assert.equal(find('x', {}).limit, 10);
});

test('findNote: the query is a string with something in it, 1,000 characters at most', () => {
  for (const query of ['', '   ', '\n\t', undefined, null, 7, {}, ['x']]) refusedBy(() => find(query));
  assert.equal(find('x'.repeat(1000)).query.length, 1000);
  assert.throws(() => find('x'.repeat(1001)), (error) => {
    assert.equal(error.code, 'invalid-argument');
    assert.equal(error.message, 'The query is too long (1,000 characters at most).');
    return true;
  });
});

test('findNote: the limit is an integer from 1 to 50', () => {
  for (const limit of [0, 51, 1.5, '10', NaN, null, -1, Infinity]) refusedBy(() => find('x', { limit }));
  assert.equal(find('x', { limit: 1 }).limit, 1);
  assert.equal(find('x', { limit: 50 }).limit, 50);
});

test('findNote: options that are not an object are refused, further keys are ignored, the signal is kept', () => {
  for (const options of ['five', 3, [], null, true]) refusedBy(() => find('x', options));
  assert.equal(find('x', { where: { tag: 'x' }, scope: 'wiki', level: 'section' }).limit, 10);
  const signal = new AbortController().signal;
  assert.equal(find('x', { signal }).signal, signal);
});

test('findNote: a refusal message holds nothing the caller sent', () => {
  for (const options of [{ limit: 0 }, 'SECRET-OPTIONS']) {
    assert.throws(() => find('SECRET-QUERY', options), (error) => !/SECRET/.test(error.message));
  }
});

test('read: outline is true, false or absent, nothing else', () => {
  assert.equal(validateReadSection({ path: 'a.md' }).outline, false);
  assert.equal(validateReadSection({ path: 'a.md' }, { outline: false }).outline, false);
  assert.equal(validateReadSection({ path: 'a.md' }, { outline: undefined }).outline, false);
  assert.equal(validateReadSection({ path: 'a.md' }, { outline: true }).outline, true);
  for (const outline of ['yes', 1, 0, null, {}, []]) refusedBy(() => validateReadSection({ path: 'a.md' }, { outline }));
});

// --- the per-call cutoff level (search-cutoff-api design Q3) ----------------------------------------

test('relevance: four levels and absent, `all` is core\'s `off`; anything else is refused without its text', () => {
  for (const [relevance, cutoff] of [['all', 'off'], ['loose', 'loose'], ['normal', 'normal'], ['strict', 'strict']]) {
    assert.equal(validate('q', { relevance }).cutoff, cutoff);
    assert.equal(related({ path: 'a.md' }, { relevance }).cutoff, cutoff);
  }
  assert.equal(validate('q').cutoff, null);
  assert.equal(related({ path: 'a.md' }).cutoff, null);
  for (const relevance of ['loud', 1, null, 'ALL', 'off', '']) {
    refused('q', { relevance }, /loud|ALL/);
    refusedBy(() => related({ path: 'a.md' }, { relevance }), /loud|ALL/);
  }
});
