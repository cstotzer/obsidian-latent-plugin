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

/** The esbuild options of the plugin bundle; tests build with them in memory. */
function buildOptions(isProduction = production) {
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
      js: '/*! rotating-file-stream — MIT License — Copyright (c) 2015 Daniele Ricci — https://github.com/iccicci/rotating-file-stream/blob/master/LICENSE */',
    },
    metafile: true,
    logLevel: 'info',
  };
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
      const context = await esbuild.context({ ...buildOptions(false), plugins: [copyAfterBuild] });
      await context.watch();
      console.log('Watching for changes…');
      return;
    }
    await esbuild.build(buildOptions());
    console.log('✓ Build complete');
  } catch (error) {
    console.error('Build failed:', error);
    process.exit(1);
  }
}

// Run only as a script; tests require this file for EXTERNALS and buildOptions.
if (require.main === module) main();

module.exports = { EXTERNALS, buildOptions };
