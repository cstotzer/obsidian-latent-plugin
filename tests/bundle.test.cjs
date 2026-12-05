// The mobile-safe bundle (design.md Decisions 2 and 7 of the scaffold change): builds the release
// bundle in memory with build.js's options and checks it never reaches for Node or Electron.
// One of three guards, next to lint (ADR 0001) and tsconfig's `types: []`. esbuild's
// `platform: 'browser'` is no guard: every Node built-in is external, so esbuild rejects none.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { builtinModules } = require('node:module');
const esbuild = require('esbuild');
const { EXTERNALS, buildOptions } = require('../build.js');

const ROOT = path.join(__dirname, '..');

// Every Node built-in with and without the `node:` prefix.
function nodeBuiltinSpecifiers() {
  const bare = builtinModules.map((name) => (name.startsWith('node:') ? name.slice(5) : name));
  return [...new Set(bare.flatMap((name) => [name, `node:${name}`]))];
}

const isForbidden = (specifier) => specifier === 'electron' || nodeBuiltinSpecifiers().includes(specifier);

async function buildReleaseInMemory() {
  return esbuild.build({ ...buildOptions(true), absWorkingDir: ROOT, write: false, metafile: true, logLevel: 'silent' });
}

test('EXTERNALS: obsidian, electron, the CodeMirror and Lezer packages, every Node built-in', () => {
  assert.deepEqual(
    [...EXTERNALS].sort(),
    ['obsidian', 'electron', '@codemirror/*', '@lezer/*', ...nodeBuiltinSpecifiers()].sort(),
  );
  assert.equal(new Set(EXTERNALS).size, EXTERNALS.length, 'no duplicates');
});

test('the release bundle: no input imports a Node built-in or electron', async () => {
  const { metafile } = await buildReleaseInMemory();
  const offenders = [];
  for (const [input, info] of Object.entries(metafile.inputs)) {
    for (const imported of info.imports) {
      if (isForbidden(imported.path)) offenders.push(`${input} imports ${imported.path} (${imported.kind})`);
    }
  }
  // L0 has no desktop adapter, so nothing may import them. L11 allows lazy loads under
  // src/adapters/desktop/ only, and changes this test and ADR 0001 together.
  assert.deepEqual(offenders, []);
});

test('the release bundle: the only require() in the output is obsidian', async () => {
  const result = await buildReleaseInMemory();
  const js = result.outputFiles.find((file) => file.path.endsWith('main.js')).text;
  const required = [...js.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(required)], ['obsidian']);
});
