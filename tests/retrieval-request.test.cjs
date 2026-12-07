// Validation of a search request (retrieval spec "An invalid request is refused", "A property filter
// needs a returnable property"; hybrid-search design D9, D11).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { validateRequest } = loadSource('core/retrieval/request.ts');
const { isSearchError, SearchError } = loadSource('core/retrieval/errors.ts');

const returnable = (name) => ['status', 'priority'].includes(name.toLowerCase());
const validate = (query, options) => validateRequest(query, options, returnable);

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
  assert.deepEqual(validate('  zebra  '), { query: 'zebra', limit: 10, level: 'section', mode: 'hybrid', where: undefined, signal: undefined, filterKinds: [] });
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
