// Builds the plugin: src/main.ts -> dist/main.js with esbuild (design.md Decision 2 of the
// scaffold change).
//
//   node build.js                build, not minified, inline source map
//   node build.js --production   build for a release: minified, no source map
//   node build.js --watch        rebuild on every change; after each successful rebuild, run
//                                copy-to-obsidian.sh when it exists (the local dev vault)
//
// The bundle must load on desktop and on mobile. esbuild's `platform: 'browser'` only sets the
// target environment; it is not a guard, because every Node built-in is external. The guards are
// lint (ADR 0001, ADR 0002), tsconfig's `types: []` and tests/bundle.test.cjs.
const esbuild = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');
const { builtinModules } = require('node:module');
const { spawnSync } = require('node:child_process');

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

// Every Node built-in with and without the `node:` prefix, so a mistaken import fails in the
// bundle test, not at load time on a phone. Only the desktop adapter loads them, lazily (ADR 0002).
const nodeBuiltins = [
  ...new Set(builtinModules.flatMap((name) => (name.startsWith('node:') ? [name, name.slice(5)] : [name, `node:${name}`]))),
].sort();

/**
 * Not bundled. Obsidian provides `obsidian`, `electron`, the CodeMirror and Lezer packages (one
 * instance each); Node built-ins stay external so a desktop-only adapter can load them lazily.
 */
const EXTERNALS = ['obsidian', 'electron', '@codemirror/*', '@lezer/*', ...nodeBuiltins];

/**
 * The esbuild options of the embedding worker (embedding-runtime design D3): a second entry,
 * built first and put into main.js as a string. No externals: any Node built-in or `obsidian`
 * reached from the worker fails the build. transformers.js imports ONNX Runtime's WebGPU build;
 * the alias swaps it for the WebAssembly-only build of the same package (a 14 MB `.wasm` instead
 * of 27 MB). target es2020: BigInt literals in transformers.js and ONNX Runtime.
 */
/**
 * Obsidian desktop starts Web Workers with Node integration: `process` (with `release.name`
 * "node"), `require` and the other Node globals exist in the worker. transformers.js and ONNX
 * Runtime's glue would then take their Node paths (device list without "wasm", `fs`, Node's own
 * network). The worker bundle runs inside a function whose parameters shadow those globals with
 * `undefined`, so it sees the environment of a browser or a phone (embedding-runtime 7.2, ADR 0003).
 */
const WORKER_HIDDEN_GLOBALS = ['process', 'require', 'module', 'exports', 'global', 'Buffer', '__dirname', '__filename', 'setImmediate'];
const WORKER_WRAPPER = {
  banner: `(function (${WORKER_HIDDEN_GLOBALS.join(', ')}) {`,
  footer: '})();',
};

/**
 * ONNX Runtime starts each thread as a module worker from its glue's own address, and the standalone
 * glue takes its Node path when `globalThis.process?.versions?.node` is truthy, as it is in an
 * Obsidian desktop worker (embedding-threads D2). Shadowing `process` with a wrapper cannot help: the
 * glue is an ES module that reads `globalThis`. transformers.js patches the same text the same way
 * for Deno (`cacheWasm.js`). Throws, naming the file and the count, unless exactly two occurrences
 * were replaced and none is left.
 */
const THREAD_GLUE_NODE_CHECK = 'globalThis.process?.versions?.node';
function patchThreadGlue(text, file = 'ort-wasm-simd-threaded.mjs') {
  const count = text.split(THREAD_GLUE_NODE_CHECK).length - 1;
  if (count !== 2) {
    throw new Error(`${file}: expected 2 occurrences of ${THREAD_GLUE_NODE_CHECK}, found ${count}; re-check patchThreadGlue after the onnxruntime-web update`);
  }
  const patched = text.split(THREAD_GLUE_NODE_CHECK).join('false');
  if (patched.includes(THREAD_GLUE_NODE_CHECK)) throw new Error(`${file}: ${THREAD_GLUE_NODE_CHECK} is still there after the patch`);
  return patched;
}

/** ONNX Runtime's standalone glue file (the one `ort-wasm-simd-threaded.wasm` belongs to), read from the installed package. */
function threadGluePath() {
  // The package exports no package.json; its `wasm` entry is in the same dist folder as the glue.
  return path.join(path.dirname(require.resolve('onnxruntime-web/wasm')), 'ort-wasm-simd-threaded.mjs');
}

/** The patched glue text, the value of `__LATENT_ORT_THREAD_GLUE__` in the worker. */
function readThreadGlue() {
  const file = threadGluePath();
  return patchThreadGlue(fs.readFileSync(file, 'utf8'), path.relative(__dirname, file).split(path.sep).join('/'));
}

function workerBuildOptions(isProduction = production) {
  return {
    define: { __LATENT_ORT_THREAD_GLUE__: JSON.stringify(readThreadGlue()) },
    banner: { js: WORKER_WRAPPER.banner },
    footer: { js: WORKER_WRAPPER.footer },
    entryPoints: ['src/adapters/embedding/worker/index.ts'],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    outfile: 'dist/embedding-worker.js',
    write: false,
    sourcemap: false,
    minify: isProduction,
    alias: { 'onnxruntime-web/webgpu': 'onnxruntime-web/wasm' },
    metafile: true,
    logLevel: 'info',
  };
}

/** The esbuild options of the plugin bundle; tests build with them in memory. `workerCode` is the worker's source, the value of `__LATENT_EMBEDDING_WORKER__`. */
function buildOptions(isProduction = production, workerCode = '') {
  return {
    entryPoints: ['src/main.ts'],
    bundle: true,
    external: EXTERNALS,
    format: 'cjs',
    platform: 'browser',
    target: 'es2018',
    outfile: 'dist/main.js',
    sourcemap: isProduction ? false : 'inline',
    minify: isProduction,
    // Licence notices of bundled code that carries no /*! comment for esbuild to keep.
    banner: {
      js: [
        '/*! rotating-file-stream — MIT License — Copyright (c) 2015 Daniele Ricci — https://github.com/iccicci/rotating-file-stream/blob/master/LICENSE */',
        '/*! minisearch — MIT License — Copyright 2022 Luca Ongaro */',
      ].join('\n'),
    },
    define: { __LATENT_EMBEDDING_WORKER__: JSON.stringify(workerCode) },
    metafile: true,
    logLevel: 'info',
  };
}

/** Builds the worker, then the plugin with the worker's code inside; returns both results. */
async function buildAll(isProduction = production, overrides = {}) {
  const worker = await esbuild.build({ ...workerBuildOptions(isProduction), ...overrides.worker });
  const workerCode = worker.outputFiles[0].text;
  const main = await esbuild.build({ ...buildOptions(isProduction, workerCode), ...overrides.main });
  return { worker, main, workerCode };
}

// Runs the local copy script after a successful rebuild (watch mode); a no-op without it.
const copyAfterBuild = {
  name: 'copy-to-obsidian',
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length > 0) return;
      const script = path.join(__dirname, 'copy-to-obsidian.sh');
      if (!fs.existsSync(script)) return;
      const run = spawnSync('bash', [script], { stdio: 'inherit' });
      if (run.status !== 0) console.error('copy-to-obsidian.sh failed');
    });
  },
};

async function main() {
  try {
    if (watch) {
      // The worker's code is a build-time constant of main.js, so a rebuilt worker means a new main
      // context; main.ts's own changes are rebuilt by the current one.
      let mainContext = null;
      const startMain = async (workerCode) => {
        await mainContext?.dispose();
        mainContext = await esbuild.context({ ...buildOptions(false, workerCode), plugins: [copyAfterBuild] });
        await mainContext.rebuild().catch(() => undefined);
        await mainContext.watch();
      };
      const rebuildMain = {
        name: 'rebuild-main-on-worker-change',
        setup(build) {
          build.onEnd(async (result) => {
            if (result.errors.length > 0 || !result.outputFiles) return;
            await startMain(result.outputFiles[0].text);
          });
        },
      };
      const workerContext = await esbuild.context({ ...workerBuildOptions(false), plugins: [rebuildMain] });
      await workerContext.watch();
      console.log('Watching for changes…');
      return;
    }
    await buildAll();
    console.log('✓ Build complete');
  } catch (error) {
    console.error('Build failed:', error);
    process.exit(1);
  }
}

// Run only as a script; tests require this file for EXTERNALS and buildOptions.
if (require.main === module) main();

module.exports = { EXTERNALS, WORKER_HIDDEN_GLOBALS, WORKER_WRAPPER, patchThreadGlue, readThreadGlue, threadGluePath, buildOptions, workerBuildOptions, buildAll };
