const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { LOG_LEVELS, isEnabled, isLogLevel, DEFAULT_LOG_LEVEL } = loadSource('core/diagnostics/levels.ts');

test('levels are ordered error > warn > info > debug, default info', () => {
  assert.deepEqual(LOG_LEVELS, ['error', 'warn', 'info', 'debug']);
  assert.equal(DEFAULT_LOG_LEVEL, 'info');
  const passing = (threshold) => LOG_LEVELS.filter((level) => isEnabled(level, threshold));
  assert.deepEqual(passing('error'), ['error']);
  assert.deepEqual(passing('warn'), ['error', 'warn']);
  assert.deepEqual(passing('info'), ['error', 'warn', 'info']);
  assert.deepEqual(passing('debug'), ['error', 'warn', 'info', 'debug']);
});

test('only the four names are levels', () => {
  for (const level of LOG_LEVELS) assert.equal(isLogLevel(level), true);
  for (const value of ['verbose', 'warning', 'INFO', '', 2, null]) assert.equal(isLogLevel(value), false);
});
