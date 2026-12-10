// The search scope settings (search-scopes design Q1; plugin-settings "A new setting with a default
// needs no migration"): the default, per-field fallback that names the field and never its value,
// malformed entries among valid ones, unknown keys kept, names never deduplicated on read, the round
// trip and the store.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { storeWith } = require('./helpers/settings-store.cjs');

const { searchScopesSection, searchScopesTabGroup } = loadSource('core/retrieval/settings.ts');

test('defaults: no scopes; nothing fell back', () => {
  assert.deepEqual(searchScopesSection.read({}), { value: { searchScopes: [] }, fellBack: [] });
});

test('a stored value that is not a list gives no scopes and names the key, never the value', () => {
  const read = searchScopesSection.read({ searchScopes: 'SECRET-scopes' });
  assert.deepEqual(read.value.searchScopes, []);
  assert.deepEqual(read.fellBack, ['searchScopes']);
  assert.equal(JSON.stringify(read).includes('SECRET'), false);
});

test('a malformed entry among valid ones is dropped and the key named once', () => {
  const read = searchScopesSection.read({
    searchScopes: [
      { name: 'Wiki', filter: '{ "folder": "Wiki" }' },
      { name: 7, filter: '{}' },
      { name: 'No filter' },
      'text',
      null,
      [],
      { name: '', filter: '' },
    ],
  });
  assert.deepEqual(read.value.searchScopes, [{ name: 'Wiki', filter: '{ "folder": "Wiki" }' }, { name: '', filter: '' }]);
  assert.deepEqual(read.fellBack, ['searchScopes']);
});

test('names are stored as given and never deduplicated on read', () => {
  const stored = [{ name: 'Wiki', filter: 'a' }, { name: 'wiki', filter: 'b' }, { name: ' Wiki ', filter: 'c' }];
  assert.deepEqual(searchScopesSection.read({ searchScopes: stored }), { value: { searchScopes: stored }, fellBack: [] });
});

test('unknown keys inside an entry are kept on write', () => {
  const read = searchScopesSection.read({ searchScopes: [{ name: 'A', filter: 'f', futureFlag: true }] });
  assert.deepEqual(searchScopesSection.write(read.value).searchScopes, [{ name: 'A', filter: 'f', futureFlag: true }]);
});

test('the section owns one key; a write round-trips and does not alias the value', () => {
  assert.deepEqual(searchScopesSection.keys, ['searchScopes']);
  const value = { searchScopes: [{ name: 'A', filter: '{ "tag": "x" }' }] };
  const written = searchScopesSection.write(value);
  assert.deepEqual(written, value);
  written.searchScopes[0].name = 'changed';
  assert.equal(value.searchScopes[0].name, 'A');
  assert.deepEqual(searchScopesSection.read(searchScopesSection.write(value)), { value, fellBack: [] });
});

test('the group is "Search scopes", order 400, after Index and before Diagnostics', () => {
  assert.deepEqual(searchScopesTabGroup, { id: 'search-scopes', heading: 'Search scopes', order: 400 });
});

test('the store saves the section next to other keys with one change event and no settings version change', async () => {
  const store = storeWith({ futureOption: 42, logLevel: 'warn' });
  const events = [];
  store.subscribe('searchScopes', (event) => events.push(event.changed));
  await store.update('searchScopes', (value) => { value.searchScopes = [{ name: 'A', filter: '{}' }]; });
  assert.deepEqual(store.storage.data.searchScopes, [{ name: 'A', filter: '{}' }]);
  assert.equal(store.storage.data.futureOption, 42);
  assert.equal(store.storage.data.settingsVersion, 1);
  assert.deepEqual(events, [['searchScopes']]);
});

// --- "Result cutoff" (search-cutoff design Q6) -----------------------------------------------------

const { resultCutoffSection, searchTabGroup } = loadSource('core/retrieval/settings.ts');

test('the cutoff defaults to normal; nothing fell back', () => {
  assert.deepEqual(resultCutoffSection.read({}), { value: { resultCutoff: 'normal' }, fellBack: [] });
});

test('each of the four values is read and written back', () => {
  for (const level of ['off', 'loose', 'normal', 'strict']) {
    const read = resultCutoffSection.read({ resultCutoff: level });
    assert.deepEqual(read, { value: { resultCutoff: level }, fellBack: [] });
    assert.deepEqual(resultCutoffSection.write(read.value), { resultCutoff: level });
  }
});

test('any other stored value falls back to normal and names the key, never the value', () => {
  for (const stored of ['SECRET', 0.8, null, ['strict']]) {
    const read = resultCutoffSection.read({ resultCutoff: stored });
    assert.deepEqual([read.value.resultCutoff, read.fellBack], ['normal', ['resultCutoff']]);
    assert.equal(JSON.stringify(read).includes('SECRET'), false);
  }
});

test('the Search group is between Index and Search scopes', () => {
  assert.deepEqual(searchTabGroup, { id: 'search', heading: 'Search', order: 350 });
});
