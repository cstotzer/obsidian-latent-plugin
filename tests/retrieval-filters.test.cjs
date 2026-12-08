// Filters over a note's metadata (retrieval spec "Filters by tag, folder, property and modification
// time"; hybrid-search design D9).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { compileFilter } = loadSource('core/retrieval/filters.ts');

const meta = (over = {}) => ({ path: 'Projekte/Alpha/a.md', facts: { tags: [], frontmatter: null }, mtime: Date.parse('2026-12-05T10:00:00Z'), ...over });
const matches = (filter, over) => compileFilter(filter)(meta(over));
const tagged = (...tags) => ({ facts: { tags, frontmatter: null } });
const props = (frontmatter) => ({ facts: { tags: [], frontmatter } });

test('a tag matches itself and what is nested under it, in any case, with or without #', () => {
  assert.equal(matches({ tag: 'project' }, tagged('#project')), true);
  assert.equal(matches({ tag: '#Project' }, tagged('#project/alpha')), true);
  assert.equal(matches({ tag: 'project' }, tagged('PROJECT/Beta')), true);
  assert.equal(matches({ tag: 'project' }, tagged('#projects')), false);
  assert.equal(matches({ tag: 'project/alpha' }, tagged('#project')), false);
});

test('a folder matches at a folder boundary, case-sensitive', () => {
  assert.equal(matches({ folder: 'Projekte' }), true);
  assert.equal(matches({ folder: '/Projekte/Alpha/' }), true);
  assert.equal(matches({ folder: 'Projekt' }), false);
  assert.equal(matches({ folder: 'projekte' }), false);
  assert.equal(matches({ folder: 'Projekte/Alpha/a.md' }), false);
});

test('exists needs a value', () => {
  const exists = { property: 'Status', op: 'exists' };
  for (const value of ['x', 0, false, ['a']]) assert.equal(matches(exists, props({ status: value })), true, String(value));
  for (const value of [null, '', []]) assert.equal(matches(exists, props({ status: value })), false, String(value));
  assert.equal(matches(exists, props({})), false);
  assert.equal(matches(exists), false);
});

test('eq and ne compare values of the same type only', () => {
  const eq = (value, held) => matches({ property: 'p', op: 'eq', value }, props({ p: held }));
  const ne = (value, held) => matches({ property: 'p', op: 'ne', value }, props({ p: held }));
  assert.equal(eq('Done', ' done '), true);
  assert.equal(eq(5, 5), true);
  assert.equal(eq(5, '5'), false);
  assert.equal(eq(true, true), true);
  assert.equal(eq(true, 'true'), false);
  assert.equal(eq('b', ['a', 'B']), true);
  assert.equal(ne('done', 'open'), true);
  assert.equal(ne('done', 'Done'), false);
  assert.equal(ne('b', ['a', 'b']), false);
  assert.equal(ne('done', undefined), false, 'ne needs the property');
});

test('contains: a part of a text, or an element of a list', () => {
  const contains = (value, held) => matches({ property: 'p', op: 'contains', value }, props({ p: held }));
  assert.equal(contains('ENG', 'data engineering'), true);
  assert.equal(contains('eng', ['engineering']), false);
  assert.equal(contains('Eng', ['eng']), true);
  assert.equal(contains(2, [1, 2]), true);
  assert.equal(contains(2, '123'), false);
  assert.equal(contains('2', 123), false);
});

test('ordering: numbers with numbers, ISO dates with ISO dates, nothing else', () => {
  const op = (name, value, held) => matches({ property: 'p', op: name, value }, props({ p: held }));
  assert.deepEqual([2, 3, 5, 'high', '5', [5], true].map((held) => op('gt', 3, held)), [false, false, true, false, false, false, false]);
  assert.equal(op('gte', 3, 3), true);
  assert.equal(op('lt', 3, 2), true);
  assert.equal(op('lte', 3, 4), false);
  assert.equal(op('lt', '2026-12-31', '2026-12-01'), true);
  assert.equal(op('gt', '2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z'), true);
  assert.equal(op('lt', '2026-12-31', 'soon'), false);
  assert.equal(op('lt', 'soon', '2026-12-01'), false);
  assert.equal(op('lt', '2026-12-31', 5), false);
});

test('modified after and before', () => {
  assert.equal(matches({ modified: { after: '2026-12-01T00:00:00Z' } }), true);
  assert.equal(matches({ modified: { after: '2026-12-06' } }), false);
  assert.equal(matches({ modified: { before: '2026-12-06' } }), true);
  assert.equal(matches({ modified: { after: '2026-12-01', before: '2026-12-02' } }), false);
});

test('all, any and not, and their empty lists', () => {
  const where = { all: [{ folder: 'Projekte' }, { not: { tag: 'archived' } }] };
  assert.equal(matches(where, tagged('#x')), true);
  assert.equal(matches(where, tagged('#archived')), false);
  assert.equal(matches({ any: [{ tag: 'a' }, { folder: 'Projekte' }] }), true);
  assert.equal(matches({ all: [] }), true);
  assert.equal(matches({ any: [] }), false);
});

test('without metadata nothing is known about tags and properties, also under not', () => {
  const unread = { facts: null };
  assert.equal(matches({ tag: 'a' }, unread), false);
  assert.equal(matches({ not: { tag: 'a' } }, unread), false);
  assert.equal(matches({ not: { property: 'p', op: 'exists' } }, unread), false);
  assert.equal(matches({ folder: 'Projekte' }, unread), true);
  assert.equal(matches({ any: [{ tag: 'a' }, { folder: 'Projekte' }] }, unread), true);
  assert.equal(matches({ all: [{ tag: 'a' }, { folder: 'Projekte' }] }, unread), false);
  assert.equal(matches({ modified: { after: '2020-01-01' } }, { mtime: null }), false);
});
