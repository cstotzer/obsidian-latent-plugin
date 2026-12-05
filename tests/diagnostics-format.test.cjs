// Line format (diagnostics-logging "Every log line has a time, a level and a source").
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { formatEntry, formatDetail, localTimestamp, truncateEntry, MAX_ENTRY_LENGTH, TRUNCATED, UNFORMATTABLE } = loadSource('core/diagnostics/format.ts');

test('the timestamp is local time with milliseconds and offset, and names the same instant', () => {
  const time = new Date(Date.UTC(2026, 10, 29, 9, 44, 48, 123));
  const stamp = localTimestamp(time);
  assert.match(stamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$/);
  assert.equal(new Date(stamp).getTime(), time.getTime());
});

test('a line has the time, the padded level, the source and the message with details', () => {
  const time = new Date(2026, 10, 29, 10, 44, 48, 5);
  const line = formatEntry(time, 'info', 'plugin-settings', 'Settings file at:', ['Notes/data.json']);
  assert.equal(line, `${localTimestamp(time)} INFO  [plugin-settings] Settings file at: Notes/data.json`);
  assert.match(formatEntry(time, 'error', 's', 'm', []), / ERROR \[s\] m$/);
  assert.match(formatEntry(time, 'debug', 's', 'm', []), / DEBUG \[s\] m$/);
});

test('an error shows name, message and its stack frames on indented continuation lines', () => {
  const error = new Error('first line\nsecond line');
  const lines = formatEntry(new Date(), 'error', 'diagnostics-logging', 'Log file cannot be written:', [error]).split('\n');
  assert.match(lines[0], /\[diagnostics-logging\] Log file cannot be written: Error: first line$/);
  assert.equal(lines[1], '  second line');
  assert.ok(lines.length > 2, 'stack frames follow');
  assert.ok(lines.slice(1).every((l) => l.startsWith('  ')), 'every continuation line is indented');
  assert.match(lines[2], /^ {2}at /);
});

test('other details become JSON; cycles, functions and throwing getters are safe', () => {
  const cyclic = { kind: 'newer-version' };
  cyclic.self = cyclic;
  assert.equal(formatDetail(cyclic), '{"kind":"newer-version","self":"[Circular]"}');
  assert.equal(formatDetail(42), '42');
  assert.equal(formatDetail(undefined), 'undefined');
  assert.equal(formatDetail(() => 1), '[Function]');
  assert.equal(formatDetail(null), 'null');
  assert.equal(formatDetail({ get boom() { throw new Error('no'); } }), UNFORMATTABLE);
});

test('an entry is cut at 16 KB', () => {
  const cut = truncateEntry('x'.repeat(MAX_ENTRY_LENGTH + 100));
  assert.equal(cut.length, MAX_ENTRY_LENGTH);
  assert.ok(cut.endsWith(TRUNCATED));
  assert.equal(truncateEntry('short'), 'short');
});
