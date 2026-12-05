// The file sink on rotating-file-stream (diagnostics-logging "The log file rotates
// by size", "An unwritable log file …", "Logging never breaks or blocks the
// plugin", "Pending lines are written when the plugin unloads").
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { loadSource } = require('./helpers/load-source.cjs');

const { FileLogSink } = loadSource('adapters/desktop/file-log-sink.ts');

const timers = { setTimeout: (cb, ms) => globalThis.setTimeout(cb, ms), clearTimeout: (h) => globalThis.clearTimeout(h) };
const record = (line, level = 'info') => ({ time: new Date(), level, source: 's', line });

function handlers() {
  const h = { failures: [], warnings: [] };
  h.onFailure = (failure, unwritten) => h.failures.push({ failure, unwritten: unwritten.map((r) => r.line) });
  h.onWarning = (reason) => h.warnings.push(reason);
  return h;
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'latent-log-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const listDir = (dir) => fs.readdirSync(dir).sort();

// ── Real library ──────────────────────────────────────────────────────────────

test('real library: old files are .1 to .3, the oldest is dropped, nothing else appears', async (t) => {
  const dir = tempDir(t);
  const cwdBefore = listDir(process.cwd());
  const file = path.join(dir, 'Notes-abc123.log');
  const h = handlers();
  const sink = new FileLogSink({ path: file, createFolder: true, handlers: h, size: '1K', timers });
  // 300-byte lines: a file reaches 1 KB after 4 lines; 20 lines give 5 rotations.
  for (let i = 0; i < 20; i++) sink.write(record(`line-${String(i).padStart(2, '0')} ${'x'.repeat(290)}`));
  await sink.flush();
  await sink.close();
  assert.deepEqual(h.failures, []);
  assert.deepEqual(listDir(dir), ['Notes-abc123.log', 'Notes-abc123.log.1', 'Notes-abc123.log.2', 'Notes-abc123.log.3']);
  assert.deepEqual(listDir(process.cwd()), cwdBefore, 'no file or folder appears in the working directory');
  // Lines are never split, and the newest old file holds the latest full lines.
  for (const name of listDir(dir)) {
    const content = fs.readFileSync(path.join(dir, name), 'utf8');
    for (const line of content.split('\n').filter(Boolean)) assert.match(line, /^line-\d{2} x{290}$/);
  }
  const newest = fs.readFileSync(path.join(dir, 'Notes-abc123.log.1'), 'utf8').split('\n').filter(Boolean);
  assert.equal(newest.at(-1).slice(0, 7), 'line-19');
});

test('real library: an existing file over the size is rotated when the sink opens', async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'big.log');
  fs.writeFileSync(file, 'y'.repeat(2048));
  const sink = new FileLogSink({ path: file, createFolder: true, handlers: handlers(), size: '1K', timers });
  sink.write(record('first after start'));
  await sink.flush();
  await sink.close();
  assert.equal(fs.readFileSync(path.join(dir, 'big.log.1'), 'utf8'), 'y'.repeat(2048));
  assert.equal(fs.readFileSync(file, 'utf8'), 'first after start\n');
});

test('real library: a custom path rotates with .1 on its full name', async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'latent-custom.log');
  const sink = new FileLogSink({ path: file, createFolder: false, handlers: handlers(), size: '1K', timers });
  for (let i = 0; i < 5; i++) sink.write(record('z'.repeat(299)));
  await sink.flush();
  await sink.close();
  assert.ok(listDir(dir).includes('latent-custom.log.1'));
});

test('real library: the default path creates its folder', async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'latent', 'logs', 'Notes.log');
  const sink = new FileLogSink({ path: file, createFolder: true, handlers: handlers(), timers });
  sink.write(record('hello'));
  await sink.flush();
  await sink.close();
  assert.equal(fs.readFileSync(file, 'utf8'), 'hello\n');
});

test('a custom path into a missing folder fails before any stream is created', async (t) => {
  const dir = tempDir(t);
  const h = handlers();
  let created = 0;
  const sink = new FileLogSink({
    path: path.join(dir, 'missing', 'a.log'), createFolder: false, handlers: h, timers,
    createStream: () => { created++; return fakeStream(); },
  });
  sink.write(record('lost'));
  await sink.flush();
  assert.equal(created, 0);
  assert.equal(h.failures.length, 1);
  assert.match(h.failures[0].failure.reason, /folder does not exist/);
  assert.ok(!fs.existsSync(path.join(dir, 'missing')), 'the folder is not created');
});

// ── Fake stream ───────────────────────────────────────────────────────────────

function fakeStream() {
  const stream = new EventEmitter();
  stream.chunks = [];
  stream.callbacks = [];
  stream.writableLength = 0;
  stream.ended = 0;
  stream.write = (chunk, callback) => { stream.chunks.push(chunk); stream.callbacks.push(callback); return true; };
  stream.end = (callback) => { stream.ended++; stream.onEnd = callback; };
  stream.complete = () => { for (const cb of stream.callbacks.splice(0)) cb(); };
  return stream;
}

async function fakeSink(options = {}) {
  const stream = fakeStream();
  const h = handlers();
  const sink = new FileLogSink({ path: '/logs/a.log', createFolder: true, handlers: h, timers, createStream: () => stream, ...options });
  await new Promise((resolve) => setImmediate(resolve));
  return { sink, stream, h };
}

test('write() returns before any I/O; flush() waits for the writes', async () => {
  const { sink, stream } = await fakeSink();
  sink.write(record('a'));
  sink.write(record('b'));
  assert.deepEqual(stream.chunks, ['a\n', 'b\n']);
  let flushed = false;
  const flushing = sink.flush().then(() => { flushed = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(flushed, false);
  stream.complete();
  await flushing;
  assert.equal(flushed, true);
});

test('records before the stream exists are written once it opens', async () => {
  const stream = fakeStream();
  const sink = new FileLogSink({ path: '/logs/a.log', createFolder: true, handlers: handlers(), timers, createStream: () => stream });
  sink.write(record('early'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(stream.chunks, ['early\n']);
});

test('an error event reports once with the unwritten records; later writes are ignored', async () => {
  const { sink, stream, h } = await fakeSink();
  sink.write(record('one'));
  sink.write(record('two'));
  stream.callbacks[0]();
  stream.emit('error', new Error('EACCES: permission denied'));
  stream.emit('error', new Error('again'));
  sink.write(record('three'));
  assert.deepEqual(h.failures, [{ failure: { path: '/logs/a.log', reason: 'EACCES: permission denied' }, unwritten: ['two'] }]);
  assert.deepEqual(stream.chunks, ['one\n', 'two\n']);
  await sink.flush();
});

test('a failed write callback counts as a failure', async () => {
  const { sink, stream, h } = await fakeSink();
  sink.write(record('one'));
  stream.callbacks[0](new Error('ENOSPC'));
  assert.equal(h.failures.length, 1);
  assert.equal(h.failures[0].failure.reason, 'ENOSPC');
});

test('a warning event goes to onWarning and the sink keeps writing', async () => {
  const { sink, stream, h } = await fakeSink();
  stream.emit('warning', new Error('cannot remove a.log.3'));
  sink.write(record('still'));
  assert.deepEqual(h.warnings, ['cannot remove a.log.3']);
  assert.deepEqual(stream.chunks, ['still\n']);
});

test('over 1 MB in memory new records are dropped, then counted in one line', async () => {
  const { sink, stream } = await fakeSink();
  stream.writableLength = 2 * 1024 * 1024;
  sink.write(record('dropped 1'));
  sink.write(record('dropped 2'));
  stream.writableLength = 0;
  sink.write(record('after'));
  assert.equal(stream.chunks.length, 2);
  assert.match(stream.chunks[0], / WARN {2}\[diagnostics-logging\] 2 lines dropped: log file too slow\n$/);
  assert.equal(stream.chunks[1], 'after\n');
});

test('close() ends the stream and waits for it; without finish it gives up after the cap', async () => {
  const { sink, stream } = await fakeSink();
  sink.write(record('last'));
  let closed = false;
  const closing = sink.close().then(() => { closed = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stream.ended, 1);
  assert.equal(closed, false);
  stream.onEnd();
  await closing;
  sink.write(record('after close'));
  assert.deepEqual(stream.chunks, ['last\n']);

  const slow = await fakeSink({ closeTimeoutMs: 20 });
  const started = Date.now();
  await slow.sink.close();
  assert.ok(Date.now() - started >= 15);
});
