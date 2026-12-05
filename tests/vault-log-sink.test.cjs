// The mobile log sink (diagnostics-logging: "The mobile log file is in the plugin folder and
// rotates by size", "An unwritable log file is reported once …", "Logging never breaks or
// blocks the plugin") against an in-memory DataAdapter.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');
const { memoryAdapter } = require('./helpers/memory-adapter.cjs');

const { VaultLogSink } = loadSource('adapters/obsidian/vault-log-sink.ts');

const FOLDER = '.obsidian/plugins/latent/logs';
const FILE = `${FOLDER}/latent.log`;
const OLD = `${FILE}.1`;

const record = (line, level = 'info') => ({ time: new Date(), level, source: 's', line });
const settle = () => new Promise((resolve) => setImmediate(resolve));

function setup(adapterOptions, sinkOptions = {}) {
  const adapter = memoryAdapter(adapterOptions);
  const timers = fakeTimers();
  const failures = [];
  const warnings = [];
  const handlers = { onFailure: (failure, unwritten) => failures.push({ ...failure, unwritten }), onWarning: (reason) => warnings.push(reason) };
  const sink = new VaultLogSink({ adapter, folder: FOLDER, handlers, timers, ...sinkOptions });
  return { adapter, timers, failures, warnings, sink };
}

test('the first lines create the logs folder and the file; they are written after at most a second', async () => {
  const { adapter, timers, sink } = setup();
  sink.write(record('first'));
  await settle();
  assert.equal(adapter.files[FILE], undefined, 'queued, not written yet');
  timers.advance(1000);
  await sink.flush();
  assert.deepEqual(adapter.calls.filter((c) => c[0] === 'mkdir'), [['mkdir', FOLDER]]);
  assert.equal(adapter.files[FILE], 'first\n');
});

test('an existing folder is not created again; the file continues after its current size', async () => {
  const { adapter, sink } = setup({ folders: [FOLDER], files: { [FILE]: 'old line\n' } });
  sink.write(record('new line'));
  await sink.close();
  assert.deepEqual(adapter.calls.filter((c) => c[0] === 'mkdir'), []);
  assert.equal(adapter.files[FILE], 'old line\nnew line\n');
});

test('lines are appended in one write per interval, never read and rewritten', async () => {
  const { adapter, timers, sink } = setup({ folders: [FOLDER] });
  for (const text of ['a', 'b', 'c']) sink.write(record(text));
  await settle();
  timers.advance(1000);
  await sink.flush();
  sink.write(record('d'));
  timers.advance(1000);
  await sink.flush();
  assert.deepEqual(adapter.calls.filter((c) => c[0] === 'append').map((c) => c[1]), [FILE, FILE]);
  assert.equal(adapter.files[FILE], 'a\nb\nc\nd\n');
});

test('32 KB of queued lines start a write at once, without waiting for the interval', async () => {
  const { adapter, timers, sink } = setup({ folders: [FOLDER] }, { flushBytes: 100 });
  await settle();
  sink.write(record('x'.repeat(120)));
  await settle();
  await settle();
  assert.equal(timers.pendingCount, 0);
  assert.equal(adapter.files[FILE], `${'x'.repeat(120)}\n`);
});

test('one write runs at a time', async () => {
  const { adapter, sink } = setup({ folders: [FOLDER] }, { flushBytes: 1 });
  let running = 0;
  let peak = 0;
  const append = adapter.append;
  adapter.append = async (path, data) => {
    running++;
    peak = Math.max(peak, running);
    await settle();
    await append(path, data);
    running--;
  };
  await settle();
  for (const text of ['a', 'b', 'c']) sink.write(record(text));
  await sink.flush();
  assert.equal(peak, 1);
  assert.equal(adapter.files[FILE], 'a\nb\nc\n');
});

test('rotation: before an append that would reach the limit the file becomes the one old file, replacing an earlier one', async () => {
  const { adapter, sink } = setup({ folders: [FOLDER], files: { [FILE]: 'x'.repeat(90) + '\n', [OLD]: 'earlier old' } }, { maxFileBytes: 100 });
  sink.write(record('y'.repeat(20)));
  sink.write(record('z'));
  await sink.close();
  assert.equal(adapter.files[OLD], 'x'.repeat(90) + '\n', 'the old file holds the full earlier file');
  assert.equal(adapter.files[FILE], `${'y'.repeat(20)}\nz\n`);
  assert.deepEqual(adapter.calls.filter((c) => c[0] === 'remove' || c[0] === 'rename').map((c) => c[0]), ['remove', 'rename']);
});

test('rotation never splits a line: each line lands whole in one file', async () => {
  const { adapter, sink } = setup({ folders: [FOLDER] }, { maxFileBytes: 50 });
  const lines = ['a'.repeat(20), 'b'.repeat(20), 'c'.repeat(20), 'd'.repeat(20)];
  for (const line of lines) sink.write(record(line));
  await sink.close();
  const all = (adapter.files[OLD] ?? '') + (adapter.files[FILE] ?? '');
  assert.equal(all.split('\n').filter(Boolean).every((line) => /^(a{20}|b{20}|c{20}|d{20})$/.test(line)), true);
  for (const path of [FILE, OLD]) assert.ok(Buffer.byteLength(adapter.files[path] ?? '') < 50 + 21, `${path} stays near the limit`);
});

test('a first line larger than the limit is still written whole', async () => {
  const { adapter, sink } = setup({ folders: [FOLDER] }, { maxFileBytes: 10 });
  sink.write(record('w'.repeat(30)));
  await sink.close();
  assert.equal(adapter.files[FILE], `${'w'.repeat(30)}\n`);
});

test('beyond the queue limit lines are dropped and counted; one warn line says how many once the queue is written', async () => {
  const { adapter, sink } = setup({ folders: [FOLDER] }, { maxQueueBytes: 30 });
  sink.write(record('1234567890')); // 11 bytes
  sink.write(record('1234567890')); // 22
  sink.write(record('1234567890')); // dropped (33 > 30)
  sink.write(record('1234567890')); // dropped
  await sink.flush();
  sink.write(record('after'));
  await sink.close();
  const lines = adapter.files[FILE].split('\n').filter(Boolean);
  assert.equal(lines.length, 4);
  assert.match(lines[2], / WARN {2}\[diagnostics-logging\] 2 lines dropped: log file too slow$/);
  assert.equal(lines[3], 'after');
});

test('a failed mkdir reports once with path and reason, hands over the unwritten records, and later lines are ignored', async () => {
  const { adapter, failures, sink } = setup();
  adapter.fail.mkdir = new Error('EACCES: permission denied');
  sink.write(record('lost one'));
  await settle();
  sink.write(record('ignored'));
  await sink.flush();
  assert.equal(failures.length, 1);
  assert.equal(failures[0].path, FILE);
  assert.equal(failures[0].reason, 'EACCES: permission denied');
  assert.deepEqual(failures[0].unwritten.map((r) => r.line), ['lost one']);
  assert.equal(adapter.files[FILE], undefined);
});

test('a failed append reports once and hands over the batch that did not arrive', async () => {
  const { adapter, failures, sink } = setup({ folders: [FOLDER] });
  await settle();
  adapter.fail.append = new Error('ENOSPC');
  sink.write(record('a'));
  sink.write(record('b'));
  await sink.flush();
  sink.write(record('c'));
  await sink.close();
  assert.equal(failures.length, 1);
  assert.equal(failures[0].reason, 'ENOSPC');
  assert.deepEqual(failures[0].unwritten.map((r) => r.line), ['a', 'b']);
});

test('a failed rename reports once', async () => {
  const { adapter, failures, sink } = setup({ folders: [FOLDER], files: { [FILE]: 'x'.repeat(60) } }, { maxFileBytes: 50 });
  adapter.fail.rename = new Error('EBUSY');
  sink.write(record('next'));
  await sink.close();
  assert.equal(failures.length, 1);
  assert.equal(failures[0].reason, 'EBUSY');
});

test('a failed remove of the old file is a warning only; the rotation goes on', async () => {
  const { adapter, failures, warnings, sink } = setup({ folders: [FOLDER], files: { [FILE]: 'x'.repeat(60), [OLD]: 'older' } }, { maxFileBytes: 50 });
  adapter.fail.remove = new Error('EPERM');
  // The rename then replaces the old file itself in this fake, as most adapters do.
  sink.write(record('next'));
  await sink.close();
  assert.deepEqual(failures, []);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /could not remove .*latent\.log\.1: EPERM/);
  assert.equal(adapter.files[FILE], 'next\n');
  assert.equal(adapter.files[OLD], 'x'.repeat(60));
});

test('close() writes what is queued and resolves when the write is done; later writes are ignored', async () => {
  const { adapter, sink } = setup({ folders: [FOLDER] });
  sink.write(record('last line'));
  await sink.close();
  assert.equal(adapter.files[FILE], 'last line\n');
  sink.write(record('too late'));
  await sink.flush();
  assert.equal(adapter.files[FILE], 'last line\n');
});

test('a handler that throws does not escape', async () => {
  const adapter = memoryAdapter();
  adapter.fail.mkdir = new Error('nope');
  const sink = new VaultLogSink({
    adapter, folder: FOLDER, timers: fakeTimers(),
    handlers: { onFailure() { throw new Error('boom'); }, onWarning() { throw new Error('boom'); } },
  });
  sink.write(record('x'));
  await sink.flush();
});

// ── Copy log ──────────────────────────────────────────────────────────────────

const { copyLog } = loadSource('adapters/obsidian/copy-log.ts');

test('copyLog flushes the sink first, so the last line before the tap is copied, then counts the lines', async () => {
  const { adapter, sink } = setup({ folders: [FOLDER] });
  sink.write(record('first'));
  sink.write(record('second'));
  const copied = [];
  const result = await copyLog({ sink, adapter: { read: async (path) => adapter.files[path] }, clipboard: { writeText: async (text) => { copied.push(text); } } });
  assert.deepEqual(result, { kind: 'copied', lines: 2 });
  assert.deepEqual(copied, ['first\nsecond\n']);
});

test('copyLog reports a missing sink, a missing clipboard, a failed read and a failed clipboard', async () => {
  const { sink } = setup({ folders: [FOLDER] });
  const adapter = { read: async () => 'x\n' };
  const clipboard = { writeText: async () => {} };
  assert.deepEqual(await copyLog({ sink: null, adapter, clipboard }), { kind: 'failed', reason: 'no log file is open' });
  assert.deepEqual(await copyLog({ sink, adapter, clipboard: undefined }), { kind: 'failed', reason: 'the clipboard is not available' });
  assert.deepEqual(await copyLog({ sink, adapter: { read: async () => { throw new Error('ENOENT'); } }, clipboard }), { kind: 'failed', reason: 'ENOENT' });
  assert.deepEqual(await copyLog({ sink, adapter, clipboard: { writeText: async () => { throw new Error('denied'); } } }), { kind: 'failed', reason: 'denied' });
});
