// The chips of the search panel (query-view spec "Filter chips narrow the search", design Q3).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { chipFilter, whereOf, parseViewState, MAX_CHIPS, MAX_QUERY } = loadSource('ui/query-view/chips.ts');

const prop = (name, op, value) => ({ kind: 'property', name, op, ...(value === undefined ? {} : { value }) });

test('a tag chip drops one leading #', () => {
  assert.deepEqual(chipFilter({ kind: 'tag', value: '#lakehouse' }), { tag: 'lakehouse' });
  assert.deepEqual(chipFilter({ kind: 'tag', value: ' project/x ' }), { tag: 'project/x' });
});

test('a folder chip drops leading and trailing slashes', () => {
  assert.deepEqual(chipFilter({ kind: 'folder', value: '/Notes/' }), { folder: 'Notes' });
  assert.deepEqual(chipFilter({ kind: 'folder', value: 'Notes/Sub' }), { folder: 'Notes/Sub' });
});

test('a property value is parsed: booleans, round-tripping numbers, else text', () => {
  assert.deepEqual(chipFilter(prop('done', 'eq', 'true')), { property: 'done', op: 'eq', value: true });
  assert.deepEqual(chipFilter(prop('done', 'eq', 'false')), { property: 'done', op: 'eq', value: false });
  assert.deepEqual(chipFilter(prop('priority', 'gt', '3')), { property: 'priority', op: 'gt', value: 3 });
  assert.deepEqual(chipFilter(prop('priority', 'gt', '-2.5')), { property: 'priority', op: 'gt', value: -2.5 });
  assert.deepEqual(chipFilter(prop('priority', 'eq', '3.0')), { property: 'priority', op: 'eq', value: '3.0' });
  assert.deepEqual(chipFilter(prop('due', 'lt', '2026-12-31')), { property: 'due', op: 'lt', value: '2026-12-31' });
  assert.deepEqual(chipFilter(prop('owner', 'eq', 'Ada')), { property: 'owner', op: 'eq', value: 'Ada' });
});

test('exists carries no value, whatever the chip holds', () => {
  assert.deepEqual(chipFilter(prop('owner', 'exists')), { property: 'owner', op: 'exists' });
  assert.deepEqual(chipFilter(prop('owner', 'exists', 'x')), { property: 'owner', op: 'exists' });
});

test('an empty chip never counts', () => {
  for (const chip of [{ kind: 'tag', value: '' }, { kind: 'tag', value: ' # ' }, { kind: 'folder', value: '/' }, prop('', 'exists'), prop('owner', 'eq'), prop('owner', 'eq', '  ')]) {
    assert.equal(chipFilter(chip), null, JSON.stringify(chip));
  }
  assert.equal(whereOf([{ kind: 'tag', value: '' }]), undefined);
});

test('whereOf wraps every counted chip in all, one alone too; none gives no where', () => {
  assert.equal(whereOf([]), undefined);
  assert.deepEqual(whereOf([{ kind: 'tag', value: 'a' }]), { all: [{ tag: 'a' }] });
  assert.deepEqual(whereOf([{ kind: 'tag', value: 'a' }, { kind: 'tag', value: '' }, { kind: 'folder', value: 'F' }]), { all: [{ tag: 'a' }, { folder: 'F' }] });
});

test('the chip cap is 16 and the query 1,000 characters', () => {
  assert.equal(MAX_CHIPS, 16);
  assert.equal(MAX_QUERY, 1000);
  const chips = Array.from({ length: 20 }, (_, i) => ({ kind: 'tag', value: `t${i}` }));
  assert.equal(parseViewState({ chips }).chips.length, 16);
  assert.equal(parseViewState({ query: 'x'.repeat(1500) }).query.length, 1000);
});

test('a saved state keeps only its well-formed fields and never throws', () => {
  assert.deepEqual(parseViewState(undefined), { query: '', chips: [], scope: null });
  assert.deepEqual(parseViewState('text'), { query: '', chips: [], scope: null });
  assert.deepEqual(parseViewState([]), { query: '', chips: [], scope: null });
  assert.deepEqual(parseViewState({ query: 5, chips: 'x', scope: 7 }), { query: '', chips: [], scope: null });
  const state = parseViewState({
    query: 'lakehouse',
    scope: 'Work',
    extra: true,
    chips: [
      { kind: 'tag', value: 'a', extra: 1 },
      { kind: 'folder', value: 3 },
      { kind: 'colour', value: 'red' },
      { kind: 'property', name: 'p', op: 'between', value: '1' },
      { kind: 'property', name: 'p', op: 'gt', value: '1', more: true },
      { kind: 'property', name: 'q', op: 'exists' },
      { kind: 'tag', value: '' },
      null,
      'tag',
    ],
  });
  assert.deepEqual(state, {
    query: 'lakehouse',
    scope: 'Work',
    chips: [{ kind: 'tag', value: 'a' }, { kind: 'property', name: 'p', op: 'gt', value: '1' }, { kind: 'property', name: 'q', op: 'exists' }],
  });
});
