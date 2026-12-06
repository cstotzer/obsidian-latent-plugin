// WorkerEmbedder over a fake worker and manual timers (embedding-model "Embeddings are computed in
// the background", "Runtime failures reach the caller"): lazy start, load, embed, ordering, one
// request at a time, crash, timeout, unload, restart, log forwarding, the D12 log points.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { fakeWorkerFactory } = require('./helpers/fake-worker.cjs');

const { DEFAULT_MODEL, RUNTIME_WASM } = loadSource('core/embedding/catalog.ts');
const errors = loadSource('core/embedding/errors.ts');
const { WorkerEmbedder, LOAD_LIMIT_MS, EMBED_LIMIT_MS } = loadSource('adapters/embedding/worker-host.ts');
const { Logger } = loadSource('core/diagnostics/logger.ts', { './console-sink': {} });

const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve)); };
const vector = (...values) => new Float32Array(values).buffer;

function setup() {
  const timers = fakeTimers();
  const factory = fakeWorkerFactory();
  const { log, entries } = recordingLog();
  const embedder = new WorkerEmbedder({ createWorker: () => factory.createWorker(), model: DEFAULT_MODEL, timers, log });
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  return { timers, factory, log, entries, embedder, unhandled, done: () => process.removeListener('unhandledRejection', onUnhandled) };
}

/** Answers the host's load request with success. */
async function answerLoad(t, worker = t.factory.workers.at(-1)) {
  await settle();
  const message = worker.last('load');
  worker.reply({ type: 'loaded', id: message.id, ms: 1200, dimensions: 384 });
  await settle();
}

test('no worker starts until the first request', async () => {
  const t = setup();
  await settle();
  assert.equal(t.factory.workers.length, 0);
  assert.deepEqual(t.entries, []);
  t.done();
});

test('load: starts the worker, posts the model and the runtime file, resolves with the worker\'s numbers', async () => {
  const t = setup();
  const loading = t.embedder.load(DEFAULT_MODEL);
  await settle();
  assert.equal(t.factory.workers.length, 1);
  const message = t.factory.workers[0].posted[0];
  assert.equal(message.type, 'load');
  assert.deepEqual(message.model, DEFAULT_MODEL);
  assert.deepEqual(message.wasm, RUNTIME_WASM);
  t.factory.workers[0].reply({ type: 'loaded', id: message.id, ms: 900, dimensions: 384 });
  assert.deepEqual(await loading, { ms: 900, dimensions: 384 });
  assert.deepEqual(t.entries.map((e) => [e.level, e.message]), [['info', 'Embedding worker started'], ['info', 'Embedding model loaded']]);
  assert.deepEqual(t.entries[1].details[0], { model: DEFAULT_MODEL.id, ms: 900, dimensions: 384 });
  t.done();
});

test('a second load of the same model does not post again', async () => {
  const t = setup();
  const first = t.embedder.load(DEFAULT_MODEL);
  await answerLoad(t);
  await first;
  const again = await t.embedder.load(DEFAULT_MODEL);
  assert.equal(again.dimensions, 384);
  assert.equal(t.factory.workers[0].posted.filter((m) => m.type === 'load').length, 1);
  t.done();
});

test('embed loads the model first, then returns Float32Array vectors in order with transferred buffers', async () => {
  const t = setup();
  const result = t.embedder.embed(['a', 'b'], { maxTokens: 256 });
  await answerLoad(t);
  const worker = t.factory.workers[0];
  const embed = worker.last('embed');
  assert.deepEqual([embed.text, embed.maxTokens], [['a', 'b'], 256]);
  worker.reply({ type: 'embedded', id: embed.id, vectors: [vector(1, 0), vector(0, 1)], tokens: [3, 5], ms: 40 });
  const { vectors, tokens, ms } = await result;
  assert.deepEqual(vectors.map((v) => [...v]), [[1, 0], [0, 1]]);
  assert.ok(vectors[0] instanceof Float32Array);
  assert.deepEqual([tokens, ms], [[3, 5], 40]);
  t.done();
});

test('embed without maxTokens uses the model\'s cap', async () => {
  const t = setup();
  const result = t.embedder.embed(['a']);
  await answerLoad(t);
  const embed = t.factory.workers[0].last('embed');
  assert.equal(embed.maxTokens, 512);
  t.factory.workers[0].reply({ type: 'embedded', id: embed.id, vectors: [vector(1)], tokens: [1], ms: 1 });
  await result;
  t.done();
});

test('requests go to the worker one at a time, in the order they were made', async () => {
  const t = setup();
  const loading = t.embedder.load(DEFAULT_MODEL);
  await answerLoad(t);
  await loading;
  const first = t.embedder.embed(['one']);
  const second = t.embedder.embed(['two']);
  await settle();
  const worker = t.factory.workers[0];
  assert.deepEqual(worker.posted.filter((m) => m.type === 'embed').map((m) => m.text), [['one']], 'only the first is posted');
  worker.reply({ type: 'embedded', id: worker.last('embed').id, vectors: [vector(1)], tokens: [1], ms: 1 });
  await first;
  await settle();
  assert.deepEqual(worker.posted.filter((m) => m.type === 'embed').map((m) => m.text), [['one'], ['two']]);
  worker.reply({ type: 'embedded', id: worker.last('embed').id, vectors: [vector(2)], tokens: [1], ms: 1 });
  assert.deepEqual([...(await second).vectors[0]], [2]);
  t.done();
});

test('a failed answer rejects that request with the worker\'s message; the next request still works', async () => {
  const t = setup();
  const loading = t.embedder.load(DEFAULT_MODEL);
  await settle();
  const worker = t.factory.workers[0];
  worker.reply({ type: 'failed', id: worker.last('load').id, name: 'NoSimd', message: "this device's WebAssembly has no SIMD support" });
  await assert.rejects(loading, (error) => {
    assert.equal(error.name, 'EmbeddingFailed');
    assert.equal(error.message, "this device's WebAssembly has no SIMD support");
    assert.ok(errors.isEmbeddingError(error));
    return true;
  });
  const again = t.embedder.load(DEFAULT_MODEL);
  await settle();
  worker.reply({ type: 'loaded', id: worker.last('load').id, ms: 5, dimensions: 384 });
  assert.equal((await again).ms, 5);
  t.done();
});

test('a crash rejects every pending request and logs at error; the next request starts a new worker', async () => {
  const t = setup();
  const loading = t.embedder.load(DEFAULT_MODEL);
  await answerLoad(t);
  await loading;
  const a = t.embedder.embed(['a']);
  const b = t.embedder.embed(['b']);
  await settle();
  t.factory.workers[0].crash('Out of memory');
  for (const request of [a, b]) {
    await assert.rejects(request, (error) => {
      assert.equal(error.name, 'EmbeddingWorkerStopped');
      assert.match(error.message, /embedding worker stopped: Out of memory/);
      return true;
    });
  }
  assert.equal(t.factory.workers[0].terminated, 1);
  const error = t.entries.find((e) => e.message === 'Embedding worker stopped unexpectedly');
  assert.deepEqual([error.level, error.details[0]], ['error', { reason: 'Out of memory' }]);
  // Restart: a new worker, and the model is loaded into it again.
  const next = t.embedder.embed(['c']);
  await answerLoad(t);
  assert.equal(t.factory.workers.length, 2);
  const embed = t.factory.workers[1].last('embed');
  t.factory.workers[1].reply({ type: 'embedded', id: embed.id, vectors: [vector(9)], tokens: [1], ms: 1 });
  assert.deepEqual([...(await next).vectors[0]], [9]);
  assert.equal(t.unhandled.length, 0);
  t.done();
});

test('a messageerror event is a crash too', async () => {
  const t = setup();
  const loading = t.embedder.load(DEFAULT_MODEL);
  await settle();
  t.factory.workers[0].messageError();
  await assert.rejects(loading, /embedding worker stopped/);
  t.done();
});

test('a worker that cannot be created fails the request with a worker-stopped error and logs it', async () => {
  const t = setup();
  t.factory.failNext = new Error('Blob URLs are blocked');
  await assert.rejects(t.embedder.load(DEFAULT_MODEL), (error) => {
    assert.equal(error.name, 'EmbeddingWorkerStopped');
    assert.match(error.message, /could not start: Blob URLs are blocked/);
    return true;
  });
  assert.equal(t.entries.at(-1).level, 'error');
  t.done();
});

test('a load over 180 s stops the worker, fails the request with a timeout and logs a warning', async () => {
  const t = setup();
  const loading = t.embedder.load(DEFAULT_MODEL);
  const outcome = assert.rejects(loading, (error) => {
    assert.equal(error.name, 'EmbeddingTimeout');
    assert.match(error.message, /model load did not finish within 180 s/);
    return true;
  });
  await settle();
  t.timers.advance(LOAD_LIMIT_MS - 1);
  await settle();
  assert.equal(t.factory.workers[0].terminated, 0);
  t.timers.advance(1);
  await outcome;
  assert.equal(t.factory.workers[0].terminated, 1);
  const warn = t.entries.find((e) => e.message === 'Embedding request timed out');
  assert.deepEqual([warn.level, warn.details[0]], ['warn', { kind: 'load', limitMs: 180000 }]);
  t.done();
});

test('a batch over 60 s times out, every queued request fails, and the next request starts a new worker', async () => {
  const t = setup();
  const loading = t.embedder.load(DEFAULT_MODEL);
  await answerLoad(t);
  await loading;
  const a = t.embedder.embed(['a']);
  const b = t.embedder.embed(['b']);
  const outcomes = [a, b].map((p) => assert.rejects(p, (e) => e.name === 'EmbeddingTimeout'));
  await settle();
  t.timers.advance(EMBED_LIMIT_MS);
  await Promise.all(outcomes);
  assert.equal(t.factory.workers[0].terminated, 1);
  const warn = t.entries.find((e) => e.message === 'Embedding request timed out');
  assert.deepEqual(warn.details[0], { kind: 'embed', limitMs: 60000 });
  const next = t.embedder.embed(['c']);
  await answerLoad(t);
  assert.equal(t.factory.workers.length, 2);
  t.factory.workers[1].reply({ type: 'embedded', id: t.factory.workers[1].last('embed').id, vectors: [vector(1)], tokens: [1], ms: 1 });
  await next;
  assert.equal(t.timers.pendingCount, 0, 'no timer is left running');
  t.done();
});

test('an answer arriving after the timeout is ignored', async () => {
  const t = setup();
  const loading = t.embedder.load(DEFAULT_MODEL);
  const outcome = assert.rejects(loading, /did not finish/);
  await settle();
  const worker = t.factory.workers[0];
  const id = worker.last('load').id;
  t.timers.advance(LOAD_LIMIT_MS);
  await outcome;
  worker.reply({ type: 'loaded', id, ms: 1, dimensions: 384 }); // the terminated worker's last words
  await settle();
  assert.equal(t.unhandled.length, 0);
  t.done();
});

test('dispose terminates the worker and rejects pending requests with an unloaded error; later requests fail the same way', async () => {
  const t = setup();
  const loading = t.embedder.load(DEFAULT_MODEL);
  const outcome = assert.rejects(loading, (error) => {
    assert.equal(error.name, 'EmbeddingUnloaded');
    assert.match(error.message, /unloaded/);
    return true;
  });
  await settle();
  t.embedder.dispose();
  await outcome;
  assert.equal(t.factory.workers[0].terminated, 1);
  assert.deepEqual(t.entries.at(-1), { level: 'info', message: 'Embedding worker stopped', details: [{ reason: 'unloaded' }] });
  await assert.rejects(t.embedder.embed(['x']), (e) => e.name === 'EmbeddingUnloaded');
  t.embedder.dispose(); // twice is fine
  assert.equal(t.factory.workers.length, 1);
  assert.equal(t.timers.pendingCount, 0);
  t.done();
});

test('dispose without a worker does nothing and logs nothing', () => {
  const t = setup();
  t.embedder.dispose();
  assert.deepEqual(t.entries, []);
  t.done();
});

test('log messages from the worker are written by the host at their level', async () => {
  const t = setup();
  const loading = t.embedder.load(DEFAULT_MODEL);
  await settle();
  const worker = t.factory.workers[0];
  worker.reply({ type: 'log', level: 'warn', message: 'Blocked a network call from the embedding runtime', details: { host: 'evil.example' } });
  worker.reply({ type: 'log', level: 'debug', message: 'plain' });
  const warn = t.entries.find((e) => e.message === 'Blocked a network call from the embedding runtime');
  assert.deepEqual([warn.level, warn.details[0]], ['warn', { host: 'evil.example' }]);
  assert.deepEqual(t.entries.find((e) => e.message === 'plain').details, []);
  worker.reply({ type: 'loaded', id: worker.last('load').id, ms: 1, dimensions: 384 });
  await loading;
  t.done();
});

test('Embedded a batch: the debug line has the count, the token counts and the duration, and no text or vector', async () => {
  const t = setup();
  const result = t.embedder.embed(['SECRET TEXT one', 'SECRET TEXT two']);
  await answerLoad(t);
  const worker = t.factory.workers[0];
  worker.reply({ type: 'embedded', id: worker.last('embed').id, vectors: [vector(0.5, 0.5), vector(0.1, 0.9)], tokens: [4, 6], ms: 33 });
  await result;
  const line = t.entries.find((e) => e.message === 'Embedded a batch');
  assert.equal(line.level, 'debug');
  assert.deepEqual(line.details[0], { count: 2, tokens: [4, 6], ms: 33 });
  assert.ok(!JSON.stringify(t.entries).includes('SECRET'));
  t.done();
});

test('a request\'s text is redacted if it is ever logged: the key is `text`', async () => {
  const t = setup();
  const result = t.embedder.embed(['SECRET TEXT']);
  await answerLoad(t);
  const request = t.factory.workers[0].last('embed');
  assert.deepEqual(request.text, ['SECRET TEXT']);
  const lines = [];
  const logger = new Logger({ write: () => {} }, { level: 'debug' });
  logger.setFileSink({ write: (record) => lines.push(record.line), flush: async () => {}, close: async () => {} });
  logger.forSource('embedding-model').debug('request', request);
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes('SECRET'), lines[0]);
  assert.match(lines[0], /"text"/);
  t.factory.workers[0].reply({ type: 'embedded', id: request.id, vectors: [vector(1)], tokens: [1], ms: 1 });
  await result;
  t.done();
});
