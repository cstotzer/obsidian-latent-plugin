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
