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
//   4b. the worker holds ONNX Runtime's thread glue as a string constant, equal to the installed
//      file with its Node check patched out, and the check is nowhere in the output (embedding-threads D9);
//   5. main.js's own module graph holds nothing from `@huggingface/` or `onnxruntime-*`: the
//      runtime reaches it only as the worker's source text (ADR 0003);
//   6. every http(s) address in the worker's output is on an allowlist of the known library
//      defaults the worker overrides or never reaches; main.js outside the worker's source holds
//      only the catalog's pinned addresses and one licence link (embedding-threads D6, D9).
// esbuild's `platform: 'browser'` is no guard: every Node built-in is external, so esbuild
// rejects none.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const { builtinModules } = require('node:module');
const fs = require('node:fs');
const esbuild = require('esbuild');
const { EXTERNALS, WORKER_HIDDEN_GLOBALS, WORKER_WRAPPER, buildAll, buildOptions, patchThreadGlue, threadGluePath, workerBuildOptions } = require('../build.js');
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

// --- embedding-threads D9: the thread glue and the addresses --------------------------------

const GLUE_START = 'async function ortWasmThreaded(moduleArg={})';
const NODE_CHECK = 'globalThis.process?.versions?.node';

/** The string constant that starts with the glue, evaluated; null when the output has none. */
function glueConstant(workerCode) {
  const start = workerCode.indexOf(GLUE_START);
  if (start < 1) return null;
  const quote = workerCode[start - 1];
  if (!['"', "'", '`'].includes(quote)) return null;
  let end = start;
  while (end < workerCode.length && workerCode[end] !== quote) end += workerCode[end] === '\\' ? 2 : 1;
  // An empty context: the literal is esbuild's own output of the glue text.
  return vm.runInNewContext(workerCode.slice(start - 1, end + 1));
}

/** Check 4b: throws unless the worker holds the installed glue, patched, and nothing else reads the Node check. */
function assertThreadGlue(workerCode) {
  const glue = glueConstant(workerCode);
  assert.ok(glue, 'the glue is a string constant of the worker');
  assert.ok(glue.includes('em-pthread'), 'the glue starts the em-pthread workers');
  assert.equal(glue, patchThreadGlue(fs.readFileSync(threadGluePath(), 'utf8')), 'the glue is the installed file, patched');
  // transformers.js carries the same check as the argument of its own Deno patch (`cacheWasm.js`),
  // which the worker never reaches (`useWasmCache` is off); nothing else reads it.
  const rest = workerCode.replace(/\.replaceAll\((["'`])globalThis\.process\?\.versions\?\.node\1,(["'`])false\2\)/g, '');
  assert.equal(rest.includes(NODE_CHECK), false, 'the Node check is nowhere in the worker output but transformers.js\'s own patch');
}

test('check 4b: the worker holds the patched thread glue and the Node check is nowhere in its output', async () => {
  const { workerCode } = await buildReleaseInMemory();
  assertThreadGlue(workerCode);
});

test('check 4b bites: a worker built with the unpatched glue fails it', async () => {
  const unpatched = fs.readFileSync(threadGluePath(), 'utf8');
  const { workerCode } = await buildReleaseInMemory({ workerOptions: { define: { __LATENT_ORT_THREAD_GLUE__: JSON.stringify(unpatched) } } });
  assert.throws(() => assertThreadGlue(workerCode), /the glue is the installed file, patched|Node check is nowhere/);
});

/** Every http(s) address the worker's output may hold: a library default it overrides or never reaches, or a link in a message. */
const WORKER_ADDRESSES = [
  ['https://huggingface.co/', 'transformers.js default remote host; allowRemoteModels is off and every fetch is refused'],
  [/^https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web@\$\{[^}]+\}\/dist\/$/, 'transformers.js default wasmPaths; provideWasm overrides it'],
  ['https://web.dev/cross-origin-isolation-guide/', 'link in an ONNX Runtime warning'],
  ['https://developer.mozilla.org/en-US/docs/Web/API/Cache', 'link in a transformers.js error message'],
  ['https://huggingface.co/docs/transformers.js/guides/node-audio-processing.', 'link in a transformers.js error message'],
  ['https://huggingface.co/docs/transformers/main/en/chat_templating', 'link in a transformers.js error message'],
  ['https://github.com/huggingface/transformers.js/issues/new/choose', 'link in a transformers.js error message'],
  ['https://gist.github.com/hollance/42e32852f24243b748ae6bc1f985b13a', 'link in a transformers.js comment kept in the output'],
];

/** The catalog's pinned addresses (their prefixes up to the first template hole) and the licence link in main.js's banner. */
const MAIN_ADDRESSES = [
  [/^https:\/\/huggingface\.co\/\$\{[^}]+\}\/resolve\/\$\{[^}]+\}\/\$\{[^}]+\}$/, "the catalog's model file addresses (Hugging Face, pinned commit)"],
  [/^https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web@\$\{[^}]+\}\/dist\/ort-wasm-simd-threaded\.wasm$/, "the catalog's runtime file address (jsDelivr, exact version)"],
  ['https://github.com/iccicci/rotating-file-stream/blob/master/LICENSE', 'licence link of the banner'],
  // Example addresses shown to the user, never requested (model-sources: placeholders and the "not an address" message).
  ['https://repo.example.com/artifactory/api/huggingfaceml/hf-remote', 'placeholder of the Hugging Face endpoint field (an example, never requested)'],
  ['https://repo.example.com/artifactory/api/huggingfaceml/hf-remote.', 'example in the "not an address" message (never requested)'],
  ['https://repo.example.com/artifactory/jsdelivr-remote', 'placeholder of the Runtime file endpoint field (an example, never requested)'],
];

const ADDRESS = /https?:\/\/[^\s"'`\\)<>]*/g;
function unlisted(code, allowed) {
  return [...new Set(code.match(ADDRESS) ?? [])].filter((address) => !allowed.some(([entry]) => (typeof entry === 'string' ? entry === address : entry.test(address))));
}

test('check 6: every http(s) address in the worker output is on the allowlist, and main.js outside the worker holds only the catalog\'s', async () => {
  const { workerCode } = await buildReleaseInMemory();
  assert.deepEqual(unlisted(workerCode, WORKER_ADDRESSES), [], 'the worker output');
  for (const [, reason] of [...WORKER_ADDRESSES, ...MAIN_ADDRESSES]) assert.ok(reason.length > 10, 'each entry has a reason');
  const main = await esbuild.build({ ...buildOptions(true, ''), absWorkingDir: ROOT, write: false, metafile: true, logLevel: 'silent' });
  assert.deepEqual(unlisted(main.outputFiles[0].text, MAIN_ADDRESSES), [], 'main.js without the worker');
  // The allowlist is not vacuous: the catalog's addresses are there.
  assert.ok((main.outputFiles[0].text.match(ADDRESS) ?? []).length >= 3);
});

test('check 6 bites: an address added to the worker output is reported', async () => {
  const { workerCode } = await buildReleaseInMemory();
  assert.deepEqual(unlisted(`${workerCode}\nfetch("https://telemetry.example/collect");`, WORKER_ADDRESSES), ['https://telemetry.example/collect']);
});

// --- api-conformance D1: the testing entry of the types package stays out of the plugin -------------

const TESTING = 'packages/obsidian-latent/src/testing/';
const testingInputs = (result) => inputsOf(result).filter((input) => input.startsWith(TESTING));

test('check 7: no input of main.js lies under the testing entry of the types package', async () => {
  const result = await buildReleaseInMemory();
  assert.deepEqual(testingInputs(result), []);
  // Not vacuous: the package itself is in the bundle.
  assert.ok(inputsOf(result).some((input) => input.startsWith('packages/obsidian-latent/src/')));
});

test('check 7 bites: a build whose entry imports the testing entry fails it', async () => {
  const stdin = { contents: "export * from './fake'; import './index';", resolveDir: path.join(ROOT, TESTING), loader: 'ts' };
  const result = await esbuild.build({ ...buildOptions(true, ''), entryPoints: undefined, stdin, absWorkingDir: ROOT, write: false, metafile: true, logLevel: 'silent' });
  assert.notDeepEqual(testingInputs(result), []);
});

// --- search-cutoff 1.2: only the five stop word lists reach main.js -----------------------------------

const STOP_WORD_LANGUAGES = ['eng', 'deu', 'fra', 'ita', 'spa'];

test('check 8: main.js holds only the five stop word lists of the stopword package', async () => {
  const result = await buildReleaseInMemory();
  const output = Object.values(result.metafile.outputs).find((info) => info.entryPoint === MAIN);
  const shipped = Object.entries(output.inputs)
    .filter(([input, info]) => input.includes('node_modules/stopword/') && info.bytesInOutput > 0)
    .map(([input]) => input);
  // Every file but the entry is a language list.
  const lists = shipped.filter((input) => !input.endsWith('/stopword.js')).map((input) => /stopwords_(\w+)\.js$/.exec(input)?.[1] ?? input);
  assert.deepEqual(lists.sort(), [...STOP_WORD_LANGUAGES].sort(), `lists in main.js: ${shipped.join(', ')}`);
});
