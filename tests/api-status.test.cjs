// The API's status (public-api design D5): the table of states, `semantic`, the counts of the keyword
// index and the API's own error codes. Nothing else of core's status gets through.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { assertPlain } = require('./helpers/plain-data.cjs');

const { mapStatus } = loadSource('api/status.ts');
const { SearchService } = loadSource('core/retrieval/search.ts');
const { createLatentError } = loadSource('../packages/obsidian-latent/src/errors.ts');

const core = (change = {}) => ({
  state: 'ready',
  counts: { notes: 7, sections: 20 },
  notIndexed: 1,
  keywordNotIndexed: 0,
  bytes: 4096,
  modelMissing: false,
  unsaved: true,
  paused: true,
  deviceOff: true,
  lastRun: { outcome: 'finished' },
  running: { kind: 'sync', reason: 'events', notice: false },
  ...change,
});
const status = ({ started = true, keywordOnly = null, counts = { notes: 3, sections: 9 }, ...change } = {}) =>
  mapStatus({ started, status: core(change), counts, keywordOnly });

test('before Latent started: starting, no meaning search', () => {
  const answer = status({ started: false, state: 'idle', counts: { notes: 0, sections: 0 } });
  assert.deepStrictEqual(answer, { state: 'starting', counts: { notes: 0, sections: 0 }, semantic: false });
});

test('while the saved index loads: starting', () => {
  assert.equal(status({ state: 'loading', keywordOnly: 'loading' }).state, 'starting');
});

test('indexing, with progress once it is known', () => {
  assert.equal('progress' in status({ state: 'indexing' }), false);
  const answer = status({ state: 'indexing', progress: { done: 50, total: 200 } });
  assert.equal(answer.state, 'indexing');
  assert.deepStrictEqual(answer.progress, { done: 50, total: 200 });
});

test('idle and ready are ready', () => {
  assert.equal(status({ state: 'idle' }).state, 'ready');
  assert.equal(status({ state: 'ready' }).state, 'ready');
});

test('an error carries the API code and its fixed message', () => {
  const codes = { 'model-load-failed': 'backend-failed', 'embedding-failed': 'backend-failed', 'load-failed': 'internal', internal: 'internal' };
  for (const [held, code] of Object.entries(codes)) {
    const answer = status({ state: 'error', error: { code: held, message: 'something of core' } });
    assert.equal(answer.state, 'error', held);
    assert.deepStrictEqual(answer.error, { code, message: createLatentError(code).message }, held);
  }
});

test('an error left standing while a run goes on is not reported with it', () => {
  assert.equal('error' in status({ state: 'indexing', error: { code: 'internal', message: 'x' } }), false);
});

test('counts come from the keyword index, updatedAt from core, internals stay out', () => {
  const answer = status({ updatedAt: '2026-12-08T10:00:00.000Z' });
  assert.deepStrictEqual(answer, {
    state: 'ready',
    counts: { notes: 3, sections: 9 },
    updatedAt: '2026-12-08T10:00:00.000Z',
    semantic: true,
  });
  assertPlain(answer);
});

/** `semantic` follows core's own answer about whether a search would rank by meaning. */
function reasonOf({ model, sections, deviceOff }) {
  const service = new SearchService({
    vaultIndex: { status: () => core({ state: 'ready', deviceOff }) },
    store: { counts: () => ({ notes: sections, sections }) },
    queryEmbedder: { unavailable: () => (model ? null : 'model-missing') },
  });
  return service.keywordOnlyReason();
}

test('a phone without the model, device off: not semantic', () => {
  assert.equal(status({ keywordOnly: reasonOf({ model: false, sections: 0, deviceOff: true }) }).semantic, false);
});

test('device off with vectors kept and the model there: semantic', () => {
  assert.equal(status({ keywordOnly: reasonOf({ model: true, sections: 12, deviceOff: true }) }).semantic, true);
});
