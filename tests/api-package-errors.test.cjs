// The package's errors (public-api design D6): made with a fixed message per code, recognised by name
// and code from any copy of the module, never by `instanceof`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const load = () => loadSource('../packages/obsidian-latent/src/errors.ts');
const { createLatentError, isLatentError } = load();

const CODES = ['not-ready', 'invalid-argument', 'not-found', 'excluded', 'aborted', 'backend-failed', 'internal'];

test('every code has its own fixed message, and the error is an Error named LatentError', () => {
  const messages = CODES.map((code) => {
    const error = createLatentError(code);
    assert.ok(error instanceof Error, code);
    assert.equal(error.name, 'LatentError', code);
    assert.equal(error.code, code);
    assert.ok(error.message.length > 0, code);
    assert.equal(createLatentError(code).message, error.message, 'fixed');
    return error.message;
  });
  assert.equal(new Set(messages).size, CODES.length);
});

test('a reason travels only with not-ready, and is absent otherwise', () => {
  assert.equal(createLatentError('not-ready', 'timeout').reason, 'timeout');
  assert.equal('reason' in createLatentError('not-ready'), false);
  for (const code of CODES.filter((c) => c !== 'not-ready')) {
    assert.equal('reason' in createLatentError(code, 'loading'), false, code);
  }
});

test('a code a newer Latent adds still gets a fixed message and is recognised', () => {
  const error = createLatentError('rate-limited');
  assert.ok(error.message.length > 0);
  assert.equal(isLatentError(error), true);
});

test('an error made by another copy of the module is recognised', () => {
  const other = load();
  assert.notEqual(other.createLatentError, createLatentError, 'a second copy');
  assert.equal(isLatentError(other.createLatentError('not-found')), true);
});

test('look-alikes are not Latent errors', () => {
  for (const value of [
    new Error('x'),
    { code: 'not-found' },
    Object.assign(new Error('x'), { code: 'not-found' }),
    { name: 'LatentError' },
    { name: 'LatentError', code: '' },
    { name: 'LatentError', code: 7 },
    null,
    undefined,
    'not-found',
    5,
  ]) {
    assert.equal(isLatentError(value), false, JSON.stringify(value));
  }
});
