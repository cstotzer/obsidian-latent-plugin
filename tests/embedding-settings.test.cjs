// The embedding settings section (model-sources design D2; plugin-settings: invalid values fall
// back on their own, a new key with a default needs no migration).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { storeWith } = require('./helpers/settings-store.cjs');

const { embeddingSection, embeddingTabGroup } = loadSource('core/embedding/settings.ts');

test('defaults: both endpoints empty, nothing fell back', () => {
  assert.deepEqual(embeddingSection.read({}), { value: { huggingFaceEndpoint: '', runtimeEndpoint: '' }, fellBack: [] });
});

test('a value that is not a string falls back on its own and is named; the other stays', () => {
  const read = embeddingSection.read({ huggingFaceEndpoint: 7, runtimeEndpoint: 'https://r.example.com' });
  assert.deepEqual(read.value, { huggingFaceEndpoint: '', runtimeEndpoint: 'https://r.example.com' });
  assert.deepEqual(read.fellBack, ['huggingFaceEndpoint']);
});

test('an invalid address is kept as stored: the checks run at use and in the field', () => {
  const read = embeddingSection.read({ huggingFaceEndpoint: 'http://u:p@x', runtimeEndpoint: 'not a url' });
  assert.deepEqual(read.value, { huggingFaceEndpoint: 'http://u:p@x', runtimeEndpoint: 'not a url' });
  assert.deepEqual(read.fellBack, []);
});

test('the section owns both keys and writes both (a round trip)', () => {
  assert.deepEqual(embeddingSection.keys, ['huggingFaceEndpoint', 'runtimeEndpoint']);
  const value = { huggingFaceEndpoint: 'https://a.example', runtimeEndpoint: '' };
  assert.deepEqual(embeddingSection.write(value), value);
  assert.deepEqual(embeddingSection.read(embeddingSection.write(value)).value, value);
});

test('the store keeps unknown keys and saves the endpoint next to the diagnostics keys', async () => {
  const store = storeWith({ futureOption: 42, logLevel: 'warn' });
  await store.update('embedding', (value) => { value.huggingFaceEndpoint = 'https://a.example'; });
  assert.equal(store.storage.data.huggingFaceEndpoint, 'https://a.example');
  assert.equal(store.storage.data.runtimeEndpoint, '');
  assert.equal(store.storage.data.futureOption, 42);
  assert.equal(store.storage.data.logLevel, 'warn');
});

test('the tab group is "Embedding model", order 100', () => {
  assert.deepEqual(embeddingTabGroup, { id: 'embedding-model', heading: 'Embedding model', order: 100 });
});
