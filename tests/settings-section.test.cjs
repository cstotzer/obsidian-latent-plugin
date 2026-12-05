// Field readers for settings sections (src/core/settings/section.ts).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const s = loadSource('core/settings/section.ts');

test('isRecord accepts plain objects only', () => {
  assert.equal(s.isRecord({}), true);
  for (const value of [null, undefined, [], 'text', 1, true]) assert.equal(s.isRecord(value), false);
});

test('readBoolean, readString and readNonEmptyString fall back on the wrong type', () => {
  assert.equal(s.readBoolean(true, false), true);
  assert.equal(s.readBoolean('yes', false), false);
  assert.equal(s.readString('', 'x'), '');
  assert.equal(s.readString(3, 'x'), 'x');
  assert.equal(s.readNonEmptyString('gpt', 'auto'), 'gpt');
  assert.equal(s.readNonEmptyString('', 'auto'), 'auto');
  assert.equal(s.readNonEmptyString(null, 'auto'), 'auto');
});

test('readList keeps the valid entries in order, drops the malformed ones, and falls back when it is not a list', () => {
  const isNumber = (v) => typeof v === 'number';
  assert.deepEqual(s.readList([1, 'a', 2, null, 3], isNumber, () => [9]), [1, 2, 3]);
  assert.deepEqual(s.readList('nope', isNumber, () => [9]), [9]);
  assert.deepEqual(s.readList([], isNumber, () => [9]), []);
});
