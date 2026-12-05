// The developer console mirror (diagnostics-logging "Errors and warnings also show
// in the developer console"; the fallback of "An unwritable log file …").
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { ConsoleSink, CONSOLE_PREFIX } = loadSource('core/diagnostics/console-sink.ts');

function setup() {
  const printed = [];
  const target = {};
  for (const level of ['error', 'warn', 'info', 'debug']) target[level] = (text) => printed.push({ level, text });
  return { sink: new ConsoleSink(target), printed };
}

const record = (level) => ({ time: new Date(), level, source: 's', line: `line ${level}` });

test('mode warn prints only errors and warnings, through the matching console method', () => {
  const { sink, printed } = setup();
  for (const level of ['error', 'warn', 'info', 'debug']) sink.write(record(level));
  assert.deepEqual(printed, [
    { level: 'error', text: `${CONSOLE_PREFIX} line error` },
    { level: 'warn', text: `${CONSOLE_PREFIX} line warn` },
  ]);
});

test('the console prefix marks the line as Latent\'s', () => {
  assert.equal(CONSOLE_PREFIX, '[Latent]');
});

test('mode all prints every record', () => {
  const { sink, printed } = setup();
  sink.setMode('all');
  for (const level of ['error', 'warn', 'info', 'debug']) sink.write(record(level));
  assert.deepEqual(printed.map((p) => p.level), ['error', 'warn', 'info', 'debug']);
});

test('writeSkipped prints only what mode warn left out, so nothing shows twice', () => {
  const { sink, printed } = setup();
  sink.writeSkipped([record('error'), record('info'), record('debug')]);
  assert.deepEqual(printed.map((p) => p.level), ['info', 'debug']);
});

test('a console that throws is ignored', () => {
  const sink = new ConsoleSink({ error() { throw new Error('x'); }, warn() {}, info() {}, debug() {} });
  assert.doesNotThrow(() => sink.write(record('error')));
});
