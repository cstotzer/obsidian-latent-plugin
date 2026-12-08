// The query-time model state shared by search and related (related-and-read design D1).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeEmbedder } = require('./helpers/index-setup.cjs');

const { QueryEmbedder } = loadSource('core/retrieval/query-embedder.ts');
const { DEFAULT_MODEL } = loadSource('core/embedding/catalog.ts');

function setup() {
  const embedder = fakeEmbedder();
  const state = { missing: false };
  const query = new QueryEmbedder({ embedder, entry: DEFAULT_MODEL, modelMissing: () => state.missing });
  return { embedder, state, query };
}

test('two callers share one load', async () => {
  const { embedder, query } = setup();
  const [first, second] = await Promise.all([query.embed('eins'), query.embed('zwei')]);
  assert.equal(embedder.loads, 1);
  assert.deepEqual([first.modelLoaded, second.modelLoaded], [true, true]);
  assert.equal((await query.embed('drei')).modelLoaded, false);
  assert.equal(embedder.loads, 1);
});

test('a failed load is not tried again until the model changes', async () => {
  const { embedder, query } = setup();
  embedder.loadError = new Error('no wasm');
  await assert.rejects(query.embed('eins'), /no wasm/);
  assert.equal(query.unavailable(), 'model-failed');
  query.modelChanged();
  assert.equal(query.unavailable(), null);
  embedder.loadError = null;
  await query.embed('eins');
  assert.equal(embedder.loads, 2);
});

test('unavailable says when the model is not on the device', () => {
  const { state, query } = setup();
  assert.equal(query.unavailable(), null);
  state.missing = true;
  assert.equal(query.unavailable(), 'model-missing');
});

test('cut is true when the token count equals the cap', async () => {
  const { embedder, query } = setup();
  assert.equal((await query.embed('kurz')).cut, false);
  embedder.tokens = () => DEFAULT_MODEL.maxTokens;
  assert.equal((await query.embed('lang')).cut, true);
});

test('an aborted call ends as aborted and embeds nothing more', async () => {
  const { embedder, query } = setup();
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(query.embed('eins', stop.signal), (error) => error.code === 'aborted');
  assert.deepEqual(embedder.batches, []);
});
