// Errors at the API's boundary (public-api design D6): core's code and reason kept, anything else
// `internal`, and nothing of the original error travels.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { toLatentError } = loadSource('api/errors.ts');
const { SearchError, notReady } = loadSource('core/retrieval/errors.ts');
const { createLatentError, isLatentError } = loadSource('../packages/obsidian-latent/src/errors.ts');

test('each of the seven core codes keeps its code, with the API message', () => {
  for (const code of ['not-ready', 'invalid-argument', 'aborted', 'backend-failed', 'internal', 'not-found', 'excluded']) {
    const error = toLatentError(new SearchError(code, `core text about Secret/path.md`));
    assert.equal(isLatentError(error), true, code);
    assert.equal(error.code, code);
    assert.equal(error.message, createLatentError(code).message, code);
    assert.equal('reason' in error, false, code);
  }
});

test('each not-ready reason is kept', () => {
  for (const reason of ['starting', 'loading', 'no-vectors', 'source-not-indexed', 'model-missing']) {
    const error = toLatentError(notReady(reason));
    assert.equal(error.code, 'not-ready');
    assert.equal(error.reason, reason);
  }
});

test('anything else is internal and holds nothing of the original', () => {
  const original = new TypeError('cannot read Secret/Gehalt.md', { cause: new Error('Secret/Gehalt.md') });
  for (const thrown of [original, 'Secret/Gehalt.md', { code: 'ENOENT', path: 'Secret/Gehalt.md' }, null]) {
    const error = toLatentError(thrown);
    assert.equal(error.code, 'internal');
    assert.equal(error.message, createLatentError('internal').message);
    assert.equal('cause' in error, false);
    const everything = [error.message, error.stack, JSON.stringify(error), ...Object.getOwnPropertyNames(error).map((key) => String(error[key]))].join('\n');
    assert.doesNotMatch(everything, /Gehalt/);
  }
});
