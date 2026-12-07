// The worker's setup over a plain `env` object and fake-indexeddb (embedding-model, design D2):
// every flag, the cache answering for known files and nothing else, the refused fetch and its log
// message, the `.wasm` as bytes with nothing to fetch, and the SIMD failure message.
require('fake-indexeddb/auto');
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { loadSource } = require('./helpers/load-source.cjs');

const { DEFAULT_MODEL, RUNTIME_WASM } = loadSource('core/embedding/catalog.ts');
const { IdbModelStore } = loadSource('adapters/embedding/idb-model-store.ts');
const setup = loadSource('adapters/embedding/worker/setup.ts');

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

/** An env as transformers.js's web build has it at import: everything on, jsDelivr paths set. */
function freshEnv() {
  return {
    allowRemoteModels: true,
    allowLocalModels: false,
    localModelPath: '/models/',
    useBrowserCache: true,
    useFSCache: true,
    useCustomCache: false,
    customCache: null,
    useWasmCache: true,
    fetch: async () => { throw new Error('the real fetch'); },
    backends: { onnx: { wasm: { wasmPaths: { mjs: 'https://cdn.jsdelivr.net/x.mjs', wasm: 'https://cdn.jsdelivr.net/x.wasm' }, numThreads: 4, proxy: true } } },
  };
}

async function storeWith(files) {
  const store = new IdbModelStore();
  for (const [file, bytes] of files) {
    const writer = await store.beginWrite(file);
    await writer.append(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    await writer.commit();
  }
  return store;
}

function configured(store) {
  const env = freshEnv();
  const posted = [];
  const scope = { fetch: async () => { throw new Error('the real global fetch'); } };
  setup.configureRuntime({ env, model: DEFAULT_MODEL, source: store, post: (m) => posted.push(m), scope });
  return { env, posted, scope };
}

test('configureRuntime sets every flag: no remote models, no browser or file cache, a custom cache, no wasm cache', () => {
  const { env } = configured(new IdbModelStore());
  assert.equal(env.allowRemoteModels, false);
  assert.equal(env.allowLocalModels, true, 'transformers.js throws when both local and remote are off');
  assert.equal(env.localModelPath, 'latent-cache/');
  assert.equal(env.useBrowserCache, false);
  assert.equal(env.useFSCache, false);
  assert.equal(env.useCustomCache, true);
  assert.equal(typeof env.customCache.match, 'function');
  assert.equal(typeof env.customCache.put, 'function');
  assert.equal(env.useWasmCache, false);
});

test('the cache key of a model file is latent-cache/<model id>/<path>', () => {
  const file = DEFAULT_MODEL.files.find((f) => f.id === 'tokenizer');
  assert.equal(setup.cacheKey(DEFAULT_MODEL, file), 'latent-cache/onnx-community/granite-embedding-97m-multilingual-r2-ONNX/tokenizer.json');
});

test('the cache answers a known file from IndexedDB, and undefined for everything else', async () => {
  const config = DEFAULT_MODEL.files.find((f) => f.id === 'config');
  const bytes = new TextEncoder().encode('{"a":1}');
  const store = await storeWith([[config, bytes]]);
  const { env } = configured(store);
  const hit = await env.customCache.match(setup.cacheKey(DEFAULT_MODEL, config));
  assert.ok(hit instanceof Response);
  assert.equal(await hit.text(), '{"a":1}');
  // Known in the catalog but not stored:
  const tokenizer = DEFAULT_MODEL.files.find((f) => f.id === 'tokenizer');
  assert.equal(await env.customCache.match(setup.cacheKey(DEFAULT_MODEL, tokenizer)), undefined);
  // Not in the catalog at all, or a URL:
  assert.equal(await env.customCache.match('latent-cache/onnx-community/granite-embedding-97m-multilingual-r2-ONNX/generation_config.json'), undefined);
  assert.equal(await env.customCache.match('https://huggingface.co/x'), undefined);
});

test('put writes nothing', async () => {
  const store = new IdbModelStore();
  const { env } = configured(store);
  await env.customCache.put('latent-cache/x', new Response('data'));
  assert.deepEqual(await indexedDB.databases(), []);
});

test('env.fetch answers "not found" for a local path without logging', async () => {
  const { env, posted } = configured(new IdbModelStore());
  const response = await env.fetch('latent-cache/onnx-community/m/generation_config.json', {});
  assert.equal(response.status, 404);
  assert.deepEqual(posted, []);
});

test('env.fetch for a network address answers 404 and logs the blocked call with the host only', async () => {
  const { env, posted } = configured(new IdbModelStore());
  const response = await env.fetch('https://huggingface.co/onnx-community/m/resolve/main/x.json?token=SECRET', {});
  assert.equal(response.status, 404);
  assert.deepEqual(posted, [{ type: 'log', level: 'warn', message: 'Blocked a network call from the embedding runtime', details: { host: 'huggingface.co' } }]);
});

test('the global fetch is replaced: it rejects, never reaches the network, and logs the host', async () => {
  const { scope, posted } = configured(new IdbModelStore());
  await assert.rejects(scope.fetch(new URL('https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/x.mjs')), /blocked network call to cdn\.jsdelivr\.net/);
  await assert.rejects(scope.fetch({ url: 'https://evil.example/path?q=1' }), /blocked network call to evil\.example/);
  assert.deepEqual(posted.map((m) => m.details.host), ['cdn.jsdelivr.net', 'evil.example']);
  for (const message of posted) assert.ok(!JSON.stringify(message).includes('path'));
});

test('provideWasm: the bytes come from the cache, wasmPaths is cleared, one thread, no proxy', async () => {
  const wasmBytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
  const store = await storeWith([[RUNTIME_WASM, wasmBytes]]);
  const env = freshEnv();
  await setup.provideWasm(env, RUNTIME_WASM, store);
  const flags = env.backends.onnx.wasm;
  assert.deepEqual([...flags.wasmBinary], [...wasmBytes]);
  assert.equal(flags.wasmPaths, undefined);
  assert.equal(flags.numThreads, 1);
  assert.equal(flags.proxy, false);
});

test('provideWasm: a runtime file missing from the cache fails with an error naming it', async () => {
  await assert.rejects(setup.provideWasm(freshEnv(), RUNTIME_WASM, new IdbModelStore()), /the runtime file \(runtime\) is not in the cache/);
});

test('assertSimd: passes when WebAssembly validates the probe, fails with a message that names SIMD otherwise', () => {
  setup.assertSimd(() => true);
  assert.throws(() => setup.assertSimd(() => false), { message: "this device's WebAssembly has no SIMD support" });
});

test('the SIMD probe is a real module this Node accepts', () => {
  let probe;
  setup.assertSimd((bytes) => { probe = bytes; return true; });
  assert.equal(WebAssembly.validate(probe), true);
});

test('networkHost: only http(s) addresses have a host', () => {
  assert.equal(setup.networkHost('https://a.example/x?y=1'), 'a.example');
  assert.equal(setup.networkHost('latent-cache/m/x.json'), null);
  assert.equal(setup.networkHost('blob:https://a.example/uuid'), null);
  assert.equal(setup.networkHost(undefined), null);
});

test('setTokenCap sets the config the tokenizer\'s read-only model_max_length getter reads', () => {
  const tokenizer = { _tokenizerConfig: { model_max_length: 32768 } };
  setup.setTokenCap(tokenizer, 256);
  assert.equal(tokenizer._tokenizerConfig.model_max_length, 256);
  setup.setTokenCap(tokenizer, 512);
  assert.equal(tokenizer._tokenizerConfig.model_max_length, 512);
});

test('setTokenCap fails with a clear message when the tokenizer has no config to set (a changed transformers.js)', () => {
  assert.throws(() => setup.setTokenCap({}, 256), /no configuration to set the token cap on/);
});

test('countTokens counts the attention mask of each row', () => {
  const tokenizer = () => ({ attention_mask: { dims: [3, 4], data: [1n, 1n, 1n, 0n, 1n, 0n, 0n, 0n, 1n, 1n, 1n, 1n] } });
  assert.deepEqual(setup.countTokens(tokenizer, ['a', 'b', 'c']), [3, 1, 4]);
  assert.deepEqual(setup.countTokens(() => ({ attention_mask: { dims: [0, 0], data: [] } }), []), []);
});

// --- threads (embedding-threads design D1, D3, D6, D7) --------------------------------------

const GLUE_URL = 'blob:app://obsidian.md/0b3f8c1e-0000-4000-8000-000000000001';

test('probeThreads: true when a shared buffer can be posted and validate accepts the atomic module', () => {
  let probe;
  const posted = [];
  const scope = {
    SharedArrayBuffer,
    MessageChannel: class { port1 = { postMessage: (message) => posted.push(message) }; },
  };
  assert.equal(setup.probeThreads(scope, (bytes) => { probe = bytes; return true; }), true);
  assert.ok(posted[0] instanceof SharedArrayBuffer, 'a SharedArrayBuffer is posted through a MessageChannel');
  assert.equal(WebAssembly.validate(probe), true, 'the probe is a module this Node accepts');
});

test('probeThreads: false when validate says no, when posting throws, and without SharedArrayBuffer', () => {
  const channel = class { port1 = { postMessage: () => undefined }; };
  assert.equal(setup.probeThreads({ SharedArrayBuffer, MessageChannel: channel }, () => false), false);
  const throwing = class { port1 = { postMessage: () => { throw new Error('DataCloneError'); } }; };
  assert.equal(setup.probeThreads({ SharedArrayBuffer, MessageChannel: throwing }, () => true), false);
  let validated = false;
  assert.equal(setup.probeThreads({ MessageChannel: channel }, () => { validated = true; return true; }), false);
  assert.equal(validated, false, 'validate is not even called');
});

test('probeThreads: without MessageChannel the module alone decides, as in ONNX Runtime', () => {
  assert.equal(setup.probeThreads({ SharedArrayBuffer }, () => true), true);
  assert.equal(setup.probeThreads({ SharedArrayBuffer }, () => false), false);
});

test('threadFacts gathers cores, SharedArrayBuffer, isolation and the probe', () => {
  const channel = class { port1 = { postMessage: () => undefined }; };
  const scope = { SharedArrayBuffer, MessageChannel: channel, navigator: { hardwareConcurrency: 12 }, crossOriginIsolated: false };
  assert.deepEqual({ ...setup.threadFacts(scope, () => true) }, { hardwareConcurrency: 12, sharedArrayBuffer: true, threadsProbe: true, crossOriginIsolated: false });
  assert.deepEqual({ ...setup.threadFacts({ navigator: {} }, () => true) }, { hardwareConcurrency: undefined, sharedArrayBuffer: false, threadsProbe: false, crossOriginIsolated: undefined });
  assert.equal(setup.threadFacts(scope, () => false).threadsProbe, false);
});

test('provideWasm with threads: numThreads is the choice, wasmPaths is exactly the glue Blob URL, never jsDelivr', async () => {
  const wasmBytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
  const store = await storeWith([[RUNTIME_WASM, wasmBytes]]);
  const env = freshEnv();
  let made = 0;
  await setup.provideWasm(env, RUNTIME_WASM, store, { threads: 4, reason: 'threads' }, () => { made++; return GLUE_URL; });
  const flags = env.backends.onnx.wasm;
  assert.equal(flags.numThreads, 4);
  assert.deepEqual(flags.wasmPaths, { mjs: GLUE_URL });
  assert.equal(flags.proxy, false);
  assert.deepEqual([...flags.wasmBinary], [...wasmBytes]);
  assert.equal(made, 1);
  assert.ok(!JSON.stringify(flags.wasmPaths).includes('jsdelivr'));
});

test('provideWasm with one thread: today\'s flags, wasmPaths undefined, no glue URL made', async () => {
  const store = await storeWith([[RUNTIME_WASM, new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])]]);
  for (const decision of [{ threads: 1, reason: 'no-shared-array-buffer' }, { threads: 1, reason: 'one-core' }, undefined]) {
    const env = freshEnv();
    await setup.provideWasm(env, RUNTIME_WASM, store, decision, () => { throw new Error('no glue URL for one thread'); });
    const flags = env.backends.onnx.wasm;
    assert.equal(flags.wasmPaths, undefined);
    assert.equal(flags.numThreads, 1);
    assert.equal(flags.proxy, false);
  }
});

test('the global fetch lets through the glue\'s own Blob URL (string compare) and logs it at debug', async () => {
  const { scope, posted } = configuredWithFetch();
  const gate = scope.gate;
  gate.allowGlue(GLUE_URL);
  const response = await scope.fetch(GLUE_URL);
  assert.equal(await response.text(), 'glue text');
  assert.deepEqual(scope.calls, [GLUE_URL]);
  assert.deepEqual(posted, [{ type: 'log', level: 'debug', message: 'Embedding thread glue read through fetch' }]);
  // A URL object or a Request with the same address is the same address.
  await scope.fetch(new URL(GLUE_URL));
  assert.equal(scope.calls.length, 2);
});

test('the global fetch refuses and logs another blob: URL, https:, data: and the glue URL before it is allowed', async () => {
  const { scope, posted } = configuredWithFetch();
  await assert.rejects(scope.fetch(GLUE_URL), /blocked network call/, 'not allowed yet');
  scope.gate.allowGlue(GLUE_URL);
  await assert.rejects(scope.fetch('blob:app://obsidian.md/other-uuid'), /blocked network call/);
  await assert.rejects(scope.fetch('https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs'), /blocked network call to cdn\.jsdelivr\.net/);
  await assert.rejects(scope.fetch('data:text/javascript,alert(1)'), /blocked network call/);
  assert.deepEqual(scope.calls, [], 'nothing reached the original fetch');
  assert.deepEqual(posted.map((m) => [m.level, m.message, m.details]), [
    ['warn', 'Blocked a network call from the embedding runtime', { scheme: 'blob' }],
    ['warn', 'Blocked a network call from the embedding runtime', { scheme: 'blob' }],
    ['warn', 'Blocked a network call from the embedding runtime', { host: 'cdn.jsdelivr.net' }],
    ['warn', 'Blocked a network call from the embedding runtime', { scheme: 'data' }],
  ]);
  for (const message of posted) assert.ok(!JSON.stringify(message).includes('alert'));
});

/** A runtime configured over a recording original `fetch`; the scope carries the gate and the calls. */
function configuredWithFetch() {
  const calls = [];
  const posted = [];
  const scope = { fetch: async (input) => { calls.push(String(input instanceof URL ? input.href : input)); return new Response('glue text'); } };
  const gate = setup.configureRuntime({ env: freshEnv(), model: DEFAULT_MODEL, source: new IdbModelStore(), post: (m) => posted.push(m), scope });
  return { scope: Object.assign(scope, { gate, calls }), posted };
}

test('forwardConsole: warn and error post log messages with the first line, cut at 500 characters; the other methods stay', () => {
  const fake = { warn: () => { throw new Error('the real warn'); }, error: () => { throw new Error('the real error'); }, log: () => 'log', info: () => 'info', debug: () => 'debug' };
  const { log, info, debug } = fake;
  const posted = [];
  setup.forwardConsole(fake, (m) => posted.push(m));
  fake.warn('env.wasm.numThreads is set to 4,', 'but this will not work\nsecond line');
  fake.error(new Error('thread start failed'), { message: 'from an object' }, { other: 1 }, 7);
  fake.warn('x'.repeat(900));
  assert.deepEqual(posted[0], { type: 'log', level: 'warn', message: 'ONNX Runtime: env.wasm.numThreads is set to 4, but this will not work', details: { source: 'onnxruntime' } });
  assert.deepEqual(posted[1], { type: 'log', level: 'error', message: 'ONNX Runtime: thread start failed from an object [object] 7', details: { source: 'onnxruntime' } });
  assert.equal(posted[2].message, `ONNX Runtime: ${'x'.repeat(500)}`);
  assert.equal(fake.log, log);
  assert.equal(fake.info, info);
  assert.equal(fake.debug, debug);
});

// --- worker wiring (embedding-threads design D3, D4, D7) -------------------------------------

test('decideThreads: gathers the facts, chooses, and reports both', () => {
  const channel = class { port1 = { postMessage: () => undefined }; };
  const scope = { SharedArrayBuffer, MessageChannel: channel, navigator: { hardwareConcurrency: 12 }, crossOriginIsolated: false };
  const { choice, info } = setup.decideThreads(scope, () => true, false);
  assert.deepEqual({ ...choice }, { threads: 4, reason: 'threads' });
  assert.deepEqual({ ...info }, { count: 4, reason: 'threads', hardwareConcurrency: 12, sharedArrayBuffer: true, crossOriginIsolated: false });
  const phone = setup.decideThreads({ navigator: { hardwareConcurrency: 6 } }, () => true, false);
  assert.deepEqual({ ...phone.choice }, { threads: 1, reason: 'no-shared-array-buffer' });
});

test('decideThreads with the threads: 1 flag skips the probe and the choice: one thread, runtime-fallback', () => {
  let validated = false;
  const scope = { SharedArrayBuffer, navigator: { hardwareConcurrency: 12 } };
  const { choice, info } = setup.decideThreads(scope, () => { validated = true; return true; }, true);
  assert.equal(validated, false);
  assert.deepEqual({ ...choice }, { threads: 1, reason: 'runtime-fallback' });
  assert.equal(info.count, 1);
  assert.equal(info.reason, 'runtime-fallback');
});

test('loadWithThreads: numThreads stays what was asked: the choice comes back and nothing is posted', async () => {
  const env = freshEnv();
  env.backends.onnx.wasm.numThreads = 4;
  const posted = [];
  const result = await setup.loadWithThreads(env, { threads: 4, reason: 'threads' }, (m) => posted.push(m), async () => undefined);
  assert.deepEqual({ ...result }, { threads: 4, reason: 'threads' });
  assert.deepEqual(posted, []);
});

test('loadWithThreads reads numThreads back: ONNX Runtime fell back to one, so runtime-fallback and a warn', async () => {
  const env = freshEnv();
  const posted = [];
  const result = await setup.loadWithThreads(env, { threads: 4, reason: 'threads' }, (m) => posted.push(m), async () => { env.backends.onnx.wasm.numThreads = 1; });
  assert.deepEqual({ ...result }, { threads: 1, reason: 'runtime-fallback' });
  assert.deepEqual(posted, [{ type: 'log', level: 'warn', message: 'Embedding threads fell back to one thread', details: { reason: 'runtime-fallback' } }]);
});

test('loadWithThreads with one thread asked: no read-back warning, the choice is kept', async () => {
  const env = freshEnv();
  env.backends.onnx.wasm.numThreads = 1;
  const posted = [];
  const result = await setup.loadWithThreads(env, { threads: 1, reason: 'one-core' }, (m) => posted.push(m), async () => undefined);
  assert.deepEqual({ ...result }, { threads: 1, reason: 'one-core' });
  assert.deepEqual(posted, []);
});

test('a failed threaded load fails with an error that names the thread start; the failed answer carries the flag', async () => {
  const run = async () => { throw new Error('cannot determine the script source URL.'); };
  const error = await setup.loadWithThreads(freshEnv(), { threads: 4, reason: 'threads' }, () => undefined, run).catch((e) => e);
  assert.match(error.message, /the embedding threads could not start: cannot determine the script source URL\./);
  assert.deepEqual(setup.failureMessage(7, error), { type: 'failed', id: 7, name: 'ThreadStartFailed', message: error.message, threadStart: true });
});

test('a failed one-thread load keeps its own error and its failed answer has no thread flag', async () => {
  const cause = new TypeError('the model file is broken');
  const error = await setup.loadWithThreads(freshEnv(), { threads: 1, reason: 'one-core' }, () => undefined, async () => { throw cause; }).catch((e) => e);
  assert.equal(error, cause);
  assert.deepEqual(setup.failureMessage(8, error), { type: 'failed', id: 8, name: 'TypeError', message: 'the model file is broken' });
  assert.deepEqual(setup.failureMessage(9, 'text'), { type: 'failed', id: 9, name: 'Error', message: 'text' });
});

test('glueUrlMaker makes one URL, allows it through fetch once, and returns the same one again', () => {
  const allowed = [];
  let made = 0;
  const make = setup.glueUrlMaker({ allowGlue: (url) => allowed.push(url) }, () => `blob:x/${++made}`);
  assert.equal(make(), 'blob:x/1');
  assert.equal(make(), 'blob:x/1');
  assert.deepEqual(allowed, ['blob:x/1']);
  assert.equal(made, 1);
});

test('the worker loads the pipeline with the dtype of the model entry (index-store D1)', async () => {
  const calls = [];
  const posted = [];
  const scope = { postMessage: (message) => posted.push(message), onmessage: null };
  globalThis.self = scope;
  try {
    loadSource('adapters/embedding/worker/index.ts', {
      '@huggingface/transformers': {
        env: {},
        pipeline: async (task, id, options) => {
          calls.push({ task, id, options });
          return async () => ({ dims: [1, 384] });
        },
      },
      '../idb-model-store': { IdbModelStore: class {} },
      './setup': {
        assertSimd: () => {},
        configureRuntime: () => ({}),
        decideThreads: () => ({ choice: { threads: 1, reason: 'one-core' }, info: {} }),
        forwardConsole: () => {},
        glueUrlMaker: () => () => '',
        provideWasm: async () => {},
        loadWithThreads: async (env, choice, post, run) => { await run(); return choice; },
        failureMessage: (id, error) => ({ type: 'failed', id, error: String(error) }),
      },
    });
    scope.onmessage({ data: { type: 'load', id: 1, model: { ...DEFAULT_MODEL, dtype: 'from-the-entry' }, wasm: {} } });
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(calls.map((call) => call.options), [{ dtype: 'from-the-entry', device: 'wasm' }]);
    assert.equal(posted.at(-1).type, 'loaded');
  } finally {
    delete globalThis.self;
  }
});
