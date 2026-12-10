// Settings tab groups in core (plugin-settings: "one group per capability, in a fixed order").
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { orderTabGroups } = loadSource('core/settings/tab-groups.ts');

const group = (id, order) => ({ info: { id, heading: id, order } });

test('groups are sorted by order, then by id, whatever order they were registered in', () => {
  const groups = [group('later', 900), group('b', 100), group('a', 100), group('first', 10)];
  assert.deepEqual(orderTabGroups(groups).map((g) => g.info.id), ['first', 'a', 'b', 'later']);
  assert.deepEqual(orderTabGroups([...groups].reverse()).map((g) => g.info.id), ['first', 'a', 'b', 'later']);
});

test('groups that do not apply are left out, and the input is not changed', () => {
  const groups = [group('x', 2), group('y', 1)];
  assert.deepEqual(orderTabGroups(groups, (g) => g.info.id !== 'x').map((g) => g.info.id), ['y']);
  assert.deepEqual(groups.map((g) => g.info.id), ['x', 'y']);
});

test('the real groups are ordered Embedding model (100), Index scope (200), Index (300), Search (350), Search scopes (400), Diagnostics (900)', () => {
  const { embeddingTabGroup } = loadSource('core/embedding/settings.ts');
  const { indexScopeTabGroup } = loadSource('core/index-scope/settings.ts');
  const { diagnosticsTabGroup } = loadSource('core/diagnostics/settings.ts');
  const { vaultIndexTabGroup } = loadSource('core/vault-index/settings.ts');
  const { searchScopesTabGroup, searchTabGroup } = loadSource('core/retrieval/settings.ts');
  const groups = [diagnosticsTabGroup, searchScopesTabGroup, searchTabGroup, vaultIndexTabGroup, indexScopeTabGroup, embeddingTabGroup].map((info) => ({ info }));
  assert.deepEqual(orderTabGroups(groups).map((g) => [g.info.id, g.info.order]), [
    ['embedding-model', 100],
    ['index-scope', 200],
    ['vault-index', 300],
    ['search', 350],
    ['search-scopes', 400],
    ['diagnostics-logging', 900],
  ]);
  assert.deepEqual(vaultIndexTabGroup, { id: 'vault-index', heading: 'Index', order: 300 });
  assert.deepEqual(indexScopeTabGroup, { id: 'index-scope', heading: 'Index scope', order: 200 });
});
