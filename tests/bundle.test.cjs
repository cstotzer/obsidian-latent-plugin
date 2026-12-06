// The mobile-safe bundle (design D7 of settings-and-logging, ADR 0002): builds the release bundle
// in memory with build.js's options and checks that nothing on the path a phone takes reaches for
// Node or Electron. Five checks, next to lint (ADR 0001, ADR 0002, ADR 0003) and tsconfig's `types: []`:
//   1. static reach from src/main.ts finds no Node built-in or `electron`, and the desktop
//      adapter is reached by a dynamic import from src/main.ts only;
//   2. only src/adapters/desktop/ and the packages reached only from it import them;
//   3. the bundle loads in a sandbox whose `require` knows only `obsidian`;
//   4. the embedding worker (a second entry, design D3/D7 of embedding-runtime) builds with no
//      externals, holds ONNX Runtime's WebAssembly-only build and no WebGPU build,
//      `onnxruntime-node` or `sharp`, and its output has no `require(` call;
//      Its code runs inside a wrapper that hides Node's globals: Obsidian desktop starts workers
//      with Node integration, and transformers.js would take its Node path (embedding-runtime 7.2);
//   5. main.js's own module graph holds nothing from `@huggingface/` or `onnxruntime-*`: the
//      runtime reaches it only as the worker's source text (ADR 0003).
// esbuild's `platform: 'browser'` is no guard: every Node built-in is external, so esbuild
// rejects none.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const { builtinModules } = require('node:module');
const { EXTERNALS, WORKER_HIDDEN_GLOBALS, WORKER_WRAPPER, buildAll, workerBuildOptions } = require('../build.js');
const obsidianStub = require('./helpers/obsidian-stub.cjs');

const ROOT = path.join(__dirname, '..');
const MAIN = 'src/main.ts';
const DESKTOP = 'src/adapters/desktop/';

// Every Node built-in with and without the `node:` prefix.
function nodeBuiltinSpecifiers() {
  const bare = builtinModules.map((name) => (name.startsWith('node:') ? name.slice(5) : name));
  return [...new Set(bare.flatMap((name) => [name, `node:${name}`]))];
}

const isForbidden = (specifier) => specifier === 'electron' || nodeBuiltinSpecifiers().includes(specifier);
const inDesktop = (input) => input.startsWith(DESKTOP);
const STATIC_KINDS = new Set(['import-statement', 'require-call']);

// Builds the worker, then main.js with the worker inside, in memory; returns main.js's result with
// `workerResult` and `workerCode` added. `mainOptions` and `workerOptions` override esbuild options.
async function buildReleaseInMemory({ mainOptions = {}, workerOptions = {} } = {}) {
  const quiet = { absWorkingDir: ROOT, write: false, metafile: true, logLevel: 'silent' };
  const { main, worker, workerCode } = await buildAll(true, { main: { ...quiet, ...mainOptions }, worker: { ...quiet, ...workerOptions } });
  return Object.assign(main, { workerResult: worker, workerCode });
}

test('EXTERNALS: obsidian, electron, the CodeMirror and Lezer packages, every Node built-in', () => {
  assert.deepEqual(
    [...EXTERNALS].sort(),
    ['obsidian', 'electron', '@codemirror/*', '@lezer/*', ...nodeBuiltinSpecifiers()].sort(),
  );
  assert.equal(new Set(EXTERNALS).size, EXTERNALS.length, 'no duplicates');
});

test('check 1: static reach from main.ts finds no Node or electron; the desktop adapter is a dynamic import from main.ts only', async () => {
  const { metafile } = await buildReleaseInMemory();
  const offenders = [];
  const seen = new Set([MAIN]);
  const queue = [MAIN];
  while (queue.length > 0) {
    const input = queue.shift();
    for (const imported of metafile.inputs[input].imports) {
      if (!STATIC_KINDS.has(imported.kind)) continue;
      if (isForbidden(imported.path)) offenders.push(`${input} statically imports ${imported.path}`);
      else if (metafile.inputs[imported.path] && !seen.has(imported.path)) {
        seen.add(imported.path);
        queue.push(imported.path);
      }
    }
  }
  // Every edge into the desktop folder from outside it is a dynamic import, and from main.ts.
  for (const [input, info] of Object.entries(metafile.inputs)) {
    if (inDesktop(input)) continue;
    for (const imported of info.imports) {
      if (!inDesktop(imported.path)) continue;
      if (imported.kind !== 'dynamic-import') offenders.push(`${input} imports ${imported.path} (${imported.kind}), not dynamically`);
      else if (input !== MAIN) offenders.push(`${input} imports ${imported.path} dynamically; only ${MAIN} may`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('check 2: only src/adapters/desktop/ and packages reached only from it import a Node built-in or electron', async () => {
  const { metafile } = await buildReleaseInMemory();
  // Everything reachable from main.ts without entering the desktop folder is shared code.
  const shared = new Set([MAIN]);
  const queue = [MAIN];
  while (queue.length > 0) {
    const input = queue.shift();
    for (const imported of metafile.inputs[input].imports) {
      const target = metafile.inputs[imported.path] ? imported.path : null;
      if (!target || inDesktop(target) || shared.has(target)) continue;
      shared.add(target);
      queue.push(target);
    }
  }
  const offenders = [];
  for (const input of shared) {
    for (const imported of metafile.inputs[input].imports) {
      if (isForbidden(imported.path)) offenders.push(`${input} imports ${imported.path} (${imported.kind})`);
    }
  }
  assert.deepEqual(offenders, []);
  // The test sees the desktop adapter and its library at all: they are in the bundle, and they
  // import Node built-ins, so the checks above are not vacuous.
  const importers = Object.entries(metafile.inputs)
    .filter(([, info]) => info.imports.some((imported) => isForbidden(imported.path)))
    .map(([input]) => input);
  for (const input of importers) assert.ok(!shared.has(input), input);
});

test('check 3: the release bundle loads where only obsidian can be required, as on a phone', async () => {
  const result = await buildReleaseInMemory();
  const js = result.outputFiles.find((file) => file.path.endsWith('main.js')).text;
  const required = [];
  const sandboxRequire = (id) => {
    required.push(id);
    if (id === 'obsidian') return obsidianStub;
    throw new Error(`require('${id}') at load: not available on mobile`);
  };
  const module = { exports: {} };
  const sandbox = vm.createContext({ module, exports: module.exports, require: sandboxRequire, TextEncoder, console });
  new vm.Script(js, { filename: 'main.js' }).runInContext(sandbox);
  assert.deepEqual([...new Set(required)], ['obsidian']);
  assert.equal(typeof module.exports.default, 'function', 'module.exports.default is the plugin class');
  assert.equal(module.exports.default.prototype instanceof obsidianStub.Plugin, true);
});

// The worker's inputs, by path relative to the repo root (esbuild reports them that way).
const inputsOf = (result) => Object.keys(result.metafile.inputs);

test('check 4: the worker builds with no externals, holds the WebAssembly-only ONNX Runtime and no WebGPU build, onnxruntime-node or sharp, and has no require() call', async () => {
  const { workerResult, workerCode } = await buildReleaseInMemory();
  const inputs = inputsOf(workerResult);
  assert.ok(inputs.some((input) => input.endsWith('onnxruntime-web/dist/ort.wasm.bundle.min.mjs')), 'ort.wasm.bundle.min.mjs is bundled');
  assert.ok(inputs.some((input) => input.endsWith('@huggingface/transformers/dist/transformers.web.js')), 'the web build of transformers.js is bundled');
  assert.deepEqual(inputs.filter((input) => /ort\.webgpu|ort\.jsep|ort\.bundle\.min\.mjs|\.jsep\.|\.asyncify\./.test(input)), [], 'no WebGPU build');
  assert.deepEqual(inputs.filter((input) => /node_modules\/(onnxruntime-node|sharp|@img)\//.test(input)), [], 'no install-time-only packages');
  assert.deepEqual(inputs.filter((input) => !input.startsWith('node_modules/') && !input.startsWith('src/')), [], 'only sources and packages');
  // The thread glue is a string constant of the worker, with Node-only branches that read `require(`
  // (dead after the patch: check 4b); the rest of the output has no require() call.
  const withoutGlue = await buildReleaseInMemory({ workerOptions: { define: { __LATENT_ORT_THREAD_GLUE__: '""' } } });
  assert.deepEqual(withoutGlue.workerCode.match(/\brequire\(/g) ?? [], [], 'no require() call in the output');
  // No externals: a Node built-in or `obsidian` reached from the worker fails its build.
  assert.equal(workerBuildOptions(true).external, undefined);
  assert.equal(workerBuildOptions(true).platform, 'browser');
  assert.ok(workerCode.length > 100_000, 'the worker bundle is real');
});

test('check 4: the worker runs inside a wrapper that hides Node globals, as Obsidian desktop workers have them', async () => {
  const { workerCode } = await buildReleaseInMemory();
  const code = workerCode.trim();
  assert.ok(code.startsWith(WORKER_WRAPPER.banner), 'the worker starts with the wrapper');
  assert.ok(code.endsWith(WORKER_WRAPPER.footer), 'the worker ends with the wrapper');
  for (const name of ['process', 'require', 'module', 'global', 'Buffer']) assert.ok(WORKER_HIDDEN_GLOBALS.includes(name), name);
  // A context like an Obsidian desktop worker: the Node globals exist.
  const context = vm.createContext({ result: null, process: { release: { name: 'node' } }, require: () => ({}), module: {}, exports: {}, global: {}, Buffer: {}, __dirname: '/', __filename: '/x', setImmediate: () => undefined });
  const probe = `result = [${WORKER_HIDDEN_GLOBALS.map((name) => `typeof ${name}`).join(', ')}];`;
  vm.runInContext(`${WORKER_WRAPPER.banner}\n${probe}\n${WORKER_WRAPPER.footer}`, context);
  assert.deepEqual([...context.result], WORKER_HIDDEN_GLOBALS.map(() => 'undefined'));
});

test('check 5: main.js holds nothing from @huggingface/ or onnxruntime-*', async () => {
  const result = await buildReleaseInMemory();
  const offenders = inputsOf(result).filter((input) => /node_modules\/(@huggingface\/|onnxruntime-)/.test(input));
  assert.deepEqual(offenders, []);
  // The worker is in main.js as the defined constant: its text, not its modules.
  const js = result.outputFiles.find((file) => file.path.endsWith('main.js')).text;
  assert.ok(js.includes('Blocked a network call from the embedding runtime'), "the worker's source is a string in main.js");
  assert.ok(js.length > result.workerCode.length, 'main.js holds the worker source');
  console.log(`worker source ${result.workerCode.length} bytes, main.js ${js.length} bytes`);
});
