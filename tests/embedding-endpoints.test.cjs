// Mirror endpoints (model-sources design D1; embedding-model "Mirror endpoints are tried first",
// "Endpoints are checked before use"): the checks, the messages and the exact addresses.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { DEFAULT_MODEL, RUNTIME_WASM, RUNTIME_VERSION, allFiles } = loadSource('core/embedding/catalog.ts');
const { parseEndpoint, endpointMessage, addressesFor } = loadSource('core/embedding/endpoints.ts');

const NONE = { huggingFaceEndpoint: '', runtimeEndpoint: '' };
const MODEL = 'onnx-community/granite-embedding-97m-multilingual-r2-ONNX';
const COMMIT = '536a9f241cb3f02a9c5995a1e708c784bd274859';
const PATHS = ['onnx/model_quantized.onnx', 'tokenizer.json', 'tokenizer_config.json', 'config.json'];
const ARTIFACTORY = 'https://company.jfrog.io/artifactory/api/huggingfaceml/hf-remote';
const NEXUS = 'https://nexus.example.com/repository/hf-proxy';
const JSDELIVR_REMOTE = 'https://company.jfrog.io/artifactory/jsdelivr-remote';

test('both endpoints empty: every file keeps its own addresses, no endpoint host', () => {
  for (const file of allFiles(DEFAULT_MODEL)) {
    assert.deepEqual(addressesFor(file, NONE), { urls: file.urls });
  }
});

test('an Artifactory endpoint: the exact address for each of the four Hugging Face files, upstream second; the runtime is unchanged', () => {
  const endpoints = { ...NONE, huggingFaceEndpoint: ARTIFACTORY };
  DEFAULT_MODEL.files.forEach((file, index) => {
    const result = addressesFor(file, endpoints);
    assert.deepEqual(result.urls, [`${ARTIFACTORY}/${MODEL}/resolve/${COMMIT}/${PATHS[index]}`, ...file.urls]);
    assert.equal(result.endpointHost, 'company.jfrog.io');
  });
  assert.deepEqual(addressesFor(RUNTIME_WASM, endpoints), { urls: RUNTIME_WASM.urls });
});

test('a Nexus endpoint gives the same layout under its own base', () => {
  const file = DEFAULT_MODEL.files[0];
  const result = addressesFor(file, { ...NONE, huggingFaceEndpoint: NEXUS });
  assert.deepEqual(result.urls, [`${NEXUS}/${MODEL}/resolve/${COMMIT}/onnx/model_quantized.onnx`, ...file.urls]);
  assert.equal(result.endpointHost, 'nexus.example.com');
});

test('a jsDelivr-remote endpoint serves the runtime file only', () => {
  const endpoints = { ...NONE, runtimeEndpoint: JSDELIVR_REMOTE };
  const result = addressesFor(RUNTIME_WASM, endpoints);
  assert.deepEqual(result.urls, [
    `${JSDELIVR_REMOTE}/npm/onnxruntime-web@${RUNTIME_VERSION}/dist/ort-wasm-simd-threaded.wasm`,
    ...RUNTIME_WASM.urls,
  ]);
  assert.equal(result.endpointHost, 'company.jfrog.io');
  for (const file of DEFAULT_MODEL.files) assert.deepEqual(addressesFor(file, endpoints), { urls: file.urls });
});

test('one or two trailing slashes (and spaces around the value) give the same addresses', () => {
  const file = DEFAULT_MODEL.files[1];
  const plain = addressesFor(file, { ...NONE, huggingFaceEndpoint: NEXUS });
  assert.deepEqual(addressesFor(file, { ...NONE, huggingFaceEndpoint: `${NEXUS}/` }), plain);
  assert.deepEqual(addressesFor(file, { ...NONE, huggingFaceEndpoint: `${NEXUS}//` }), plain);
  assert.deepEqual(addressesFor(file, { ...NONE, huggingFaceEndpoint: `  ${NEXUS}/  ` }), plain);
});

test('the upstream hosts as endpoints give one address per file', () => {
  const endpoints = { huggingFaceEndpoint: 'https://huggingface.co', runtimeEndpoint: 'https://cdn.jsdelivr.net' };
  for (const file of allFiles(DEFAULT_MODEL)) assert.deepEqual(addressesFor(file, endpoints).urls, file.urls);
});

test('both endpoints at once: each file is served by its own', () => {
  const endpoints = { huggingFaceEndpoint: NEXUS, runtimeEndpoint: JSDELIVR_REMOTE };
  assert.ok(addressesFor(DEFAULT_MODEL.files[0], endpoints).urls[0].startsWith(NEXUS));
  assert.ok(addressesFor(RUNTIME_WASM, endpoints).urls[0].startsWith(JSDELIVR_REMOTE));
});

test('each refusal, with its reason', () => {
  const refused = (value) => parseEndpoint(value);
  assert.deepEqual(refused('http://repo.example.com/hf'), { kind: 'refused', reason: 'not-https' });
  assert.deepEqual(refused('https://u:p@h.example/'), { kind: 'refused', reason: 'credentials' });
  assert.deepEqual(refused('https://tok@h.example/'), { kind: 'refused', reason: 'credentials' });
  assert.deepEqual(refused('http://u:p@h.example/'), { kind: 'refused', reason: 'credentials' }, 'credentials come before the scheme');
  assert.deepEqual(refused('https://h.example/hf?x=1'), { kind: 'refused', reason: 'query-or-fragment' });
  assert.deepEqual(refused('https://h.example/hf?'), { kind: 'refused', reason: 'query-or-fragment' });
  assert.deepEqual(refused('https://h.example/hf#a'), { kind: 'refused', reason: 'query-or-fragment' });
  assert.deepEqual(refused('https://h.example/hf#'), { kind: 'refused', reason: 'query-or-fragment' });
  assert.deepEqual(refused('repo.example.com'), { kind: 'refused', reason: 'not-an-address' });
  assert.deepEqual(refused('not a url'), { kind: 'refused', reason: 'not-an-address' });
});

test('empty and blank values are "empty"; a usable one gives its base and host', () => {
  assert.deepEqual(parseEndpoint(''), { kind: 'empty' });
  assert.deepEqual(parseEndpoint('   '), { kind: 'empty' });
  assert.deepEqual(parseEndpoint('https://Repo.Example.com:8443/a/b//'), { kind: 'usable', base: 'https://repo.example.com:8443/a/b', host: 'repo.example.com' });
});

test('a refused endpoint adds nothing', () => {
  const file = DEFAULT_MODEL.files[0];
  for (const bad of ['http://repo.example.com', 'https://u:p@repo.example.com', 'https://h/?x', 'nope']) {
    assert.deepEqual(addressesFor(file, { ...NONE, huggingFaceEndpoint: bad }), { urls: file.urls }, bad);
  }
});

test('the four messages name their reason and none holds a value', () => {
  assert.match(endpointMessage('not-an-address'), /Not a valid address/);
  assert.equal(endpointMessage('not-https'), 'Only https addresses are used.');
  assert.match(endpointMessage('credentials'), /user name or password/);
  assert.match(endpointMessage('query-or-fragment'), /query \(\?\) or a fragment \(#\)/);
});
