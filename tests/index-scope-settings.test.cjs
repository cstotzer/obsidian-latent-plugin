// The index scope settings (index-scope design D7; spec "Property allowlists…", "Property names are
// entered as a list", plugin-settings "A new setting with a default needs no migration"): defaults,
// per-field fallbacks that name the field and never its value, malformed entries among valid ones,
// a stored glob a later version refuses, and the round trip.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { storeWith } = require('./helpers/settings-store.cjs');

const { indexScopeSection, parsePropertyNames, indexScopeTabGroup } = loadSource('core/index-scope/settings.ts');

test('defaults: the toggle on, no rules, no properties; nothing fell back', () => {
  assert.deepEqual(indexScopeSection.read({}), {
    value: { useObsidianExcludedFiles: true, includeRules: [], excludeRules: [], indexedProperties: [], returnableProperties: [] },
    fellBack: [],
  });
});

test('each field falls back on its own, named, and the value is never in the result', () => {
  const read = indexScopeSection.read({
    useObsidianExcludedFiles: 'SECRET-yes',
    includeRules: 'SECRET-rules',
    excludeRules: [{ kind: 'folder', value: 'Keep' }],
    indexedProperties: { SECRET: 1 },
    returnableProperties: ['owner'],
  });
  assert.deepEqual(read.fellBack, ['useObsidianExcludedFiles', 'includeRules', 'indexedProperties']);
  assert.deepEqual(read.value.excludeRules, [{ kind: 'folder', value: 'Keep' }]);
  assert.deepEqual(read.value.returnableProperties, ['owner']);
  assert.equal(read.value.useObsidianExcludedFiles, true);
  assert.equal(JSON.stringify(read.fellBack).includes('SECRET'), false);
});

test('a malformed entry among valid ones is dropped and the field named', () => {
  const read = indexScopeSection.read({
    excludeRules: [
      { kind: 'folder', value: 'A' },
      { kind: 'folder', value: 7 },
      'text',
      null,
      { kind: 'colour', value: 'red' },
      { kind: 'property', name: 'a', value: 3 },
      { kind: 'invalid' },
      { kind: 'tag', value: 'b' },
      { kind: 'property', name: 'status' },
      { kind: 'invalid', text: 'nonsense' },
    ],
  });
  assert.deepEqual(read.value.excludeRules, [
    { kind: 'folder', value: 'A' },
    { kind: 'tag', value: 'b' },
    { kind: 'property', name: 'status' },
    { kind: 'invalid', text: 'nonsense' },
  ]);
  assert.deepEqual(read.fellBack, ['excludeRules']);
});

test('a stored glob that is refused now becomes an invalid line in memory', () => {
  const read = indexScopeSection.read({ includeRules: [{ kind: 'glob', value: '+(a)' }, { kind: 'glob', value: '**/*.md' }, { kind: 'folder', value: '' }] });
  assert.deepEqual(read.value.includeRules, [
    { kind: 'invalid', text: 'glob: +(a)' },
    { kind: 'glob', value: '**/*.md' },
    { kind: 'invalid', text: 'folder: ' },
  ]);
  assert.deepEqual(read.fellBack, []);
});

test('unknown keys inside entries are kept on write', () => {
  const stored = { excludeRules: [{ kind: 'folder', value: 'A', futureFlag: true }] };
  const read = indexScopeSection.read(stored);
  assert.deepEqual(indexScopeSection.write(read.value).excludeRules, [{ kind: 'folder', value: 'A', futureFlag: true }]);
});

test('property lists: non-strings dropped (named), blanks and case-insensitive repeats dropped silently, first spelling kept', () => {
  const read = indexScopeSection.read({ indexedProperties: ['Status', 'status', ' ', 'owner', 3], returnableProperties: ['Status', 'STATUS', '', 'owner'] });
  assert.deepEqual(read.value.indexedProperties, ['Status', 'owner']);
  assert.deepEqual(read.value.returnableProperties, ['Status', 'owner']);
  assert.deepEqual(read.fellBack, ['indexedProperties']);
});

test('parsePropertyNames: "Status, status, , owner" → Status, owner', () => {
  assert.deepEqual(parsePropertyNames('Status, status, , owner'), ['Status', 'owner']);
  assert.deepEqual(parsePropertyNames(''), []);
  assert.deepEqual(parsePropertyNames(' a ,b,A '), ['a', 'b']);
});

test('the section owns its five keys; a write round-trips', () => {
  assert.deepEqual(indexScopeSection.keys, ['useObsidianExcludedFiles', 'includeRules', 'excludeRules', 'indexedProperties', 'returnableProperties']);
  const value = {
    useObsidianExcludedFiles: false,
    includeRules: [{ kind: 'folder', value: 'P' }, { kind: 'property', name: 'a', value: 'b' }],
    excludeRules: [{ kind: 'tag', value: 'x' }, { kind: 'invalid', text: '#y' }],
    indexedProperties: ['status'],
    returnableProperties: ['owner'],
  };
  const written = indexScopeSection.write(value);
  assert.deepEqual(written, value);
  assert.deepEqual(indexScopeSection.read(written), { value, fellBack: [] });
});

test('the store saves the section next to other keys and sends one change event', async () => {
  const store = storeWith({ futureOption: 42, logLevel: 'warn' });
  const events = [];
  store.subscribe('indexScope', (event) => events.push(event.changed));
  await store.update('indexScope', (value) => { value.excludeRules = [{ kind: 'folder', value: 'Private' }]; });
  assert.deepEqual(store.storage.data.excludeRules, [{ kind: 'folder', value: 'Private' }]);
  assert.equal(store.storage.data.useObsidianExcludedFiles, true);
  assert.equal(store.storage.data.futureOption, 42);
  assert.equal(store.storage.data.settingsVersion, 1);
  assert.deepEqual(events, [['excludeRules']]);
});

test('the tab group is "Index scope", order 200', () => {
  assert.deepEqual(indexScopeTabGroup, { id: 'index-scope', heading: 'Index scope', order: 200 });
});
