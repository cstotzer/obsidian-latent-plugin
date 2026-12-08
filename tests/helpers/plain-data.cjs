// Asserts that a value of the API is plain JSON data: only plain objects, arrays, strings, finite
// numbers and booleans, no `undefined`, and equal to its own JSON round trip.
const assert = require('node:assert/strict');

function walk(value, at) {
  if (typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') return assert.ok(Number.isFinite(value), at);
  if (Array.isArray(value)) return value.forEach((item, i) => walk(item, `${at}[${i}]`));
  assert.ok(typeof value === 'object' && value !== null, `${at}: ${typeof value}`);
  assert.equal(Object.getPrototypeOf(value)?.constructor.name, 'Object', `${at}: no class instance`);
  for (const [key, item] of Object.entries(value)) walk(item, `${at}.${key}`);
}

function assertPlain(value) {
  walk(value, 'value');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(value)), value);
}

module.exports = { assertPlain };
