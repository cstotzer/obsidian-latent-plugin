// The diagnostics settings section (diagnostics-logging: "The log level filters what is logged",
// plugin-settings: invalid values fall back on their own).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { diagnosticsSection, diagnosticsTabGroup } = loadSource('core/diagnostics/settings.ts');

test('defaults: info and an empty path, nothing fell back', () => {
  assert.deepEqual(diagnosticsSection.read({}), { value: { logLevel: 'info', logFilePath: '' }, fellBack: [] });
});

test('an invalid level falls back to info on its own and is named; a valid path stays', () => {
  const read = diagnosticsSection.read({ logLevel: 'verbose', logFilePath: '/var/log/x.log' });
  assert.deepEqual(read.value, { logLevel: 'info', logFilePath: '/var/log/x.log' });
  assert.deepEqual(read.fellBack, ['logLevel']);
  assert.equal(diagnosticsSection.read({ logLevel: 'debug', logFilePath: 7 }).fellBack[0], 'logFilePath');
});

test('the section owns logLevel and logFilePath and writes both', () => {
  assert.deepEqual(diagnosticsSection.keys, ['logLevel', 'logFilePath']);
  assert.deepEqual(diagnosticsSection.write({ logLevel: 'warn', logFilePath: '' }), { logLevel: 'warn', logFilePath: '' });
});

test('the tab group is "Diagnostics", order 900', () => {
  assert.deepEqual(diagnosticsTabGroup, { id: 'diagnostics-logging', heading: 'Diagnostics', order: 900 });
});
