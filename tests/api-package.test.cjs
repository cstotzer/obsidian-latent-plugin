// The packed API package (api-package design Q6): `npm pack` writes one file, an empty project installs
// it with no network, and both entries load, type-check and behave from the package's own files. A
// bundle that imports only the main entry holds no test code. Run it through `npm test` (it needs npm's
// own CLI to pack and install): outside npm it fails at once.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const ts = require('typescript');
const esbuild = require('esbuild');
const { loadSource } = require('./helpers/load-source.cjs');

const ROOT = path.join(__dirname, '..');
const MANIFEST_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')).version;

const EXPECTED_FILES = [
  'LICENSE',
  'README.md',
  'dist/index.d.ts',
  'dist/index.js',
  'dist/testing/index.d.ts',
  'dist/testing/index.js',
  'package.json',
];

let workDir;
let projectDir;
let tgz;
let requireFromProject;

function listFiles(dir, prefix = '') {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory() ? listFiles(path.join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`],
    )
    .sort();
}

function runNpm(args, cwd) {
  execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, stdio: 'pipe' });
}

function writeProjectFile(name, text) {
  fs.writeFileSync(path.join(projectDir, name), text);
  return path.join(projectDir, name);
}

const CHECK_TS = [
  "import { getAPI, isLatentError } from 'obsidian-latent';",
  "import type { LatentV1, Hit } from 'obsidian-latent';",
  "import { createFakeLatent } from 'obsidian-latent/testing';",
  "import type { FakeLatent } from 'obsidian-latent/testing';",
  'const fake: FakeLatent = createFakeLatent({ notes: {} });',
  'export const v1: LatentV1 = fake.v1;',
  'export const hit: Hit | undefined = undefined;',
  'export const used = [getAPI, isLatentError];',
  '',
].join('\n');

function diagnose(file, options) {
  const program = ts.createProgram([file], { noEmit: true, strict: true, types: [], ...options });
  return ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

test.before(async () => {
  assert.ok(
    process.env.npm_execpath,
    'tests/api-package.test.cjs packs and installs with npm: run it through `npm test` (or `npm run`), not with node alone',
  );
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'latent-api-package-'));
  projectDir = path.join(workDir, 'project');
  fs.mkdirSync(projectDir);
  fs.writeFileSync(path.join(projectDir, 'package.json'), '{"private": true}\n');
  const { buildPackage, packPackage } = await import(pathToFileURL(path.join(ROOT, 'packages/obsidian-latent/build.mjs')).href);
  await buildPackage();
  const packDir = path.join(workDir, 'packed');
  fs.mkdirSync(packDir);
  tgz = packPackage({ destination: packDir });
  runNpm(['install', tgz, '--offline', '--no-audit', '--no-fund', '--ignore-scripts', '--no-package-lock'], projectDir);
  requireFromProject = createRequire(path.join(projectDir, 'index.cjs'));
});

test.after(() => {
  if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
});

test('the installed package holds exactly the files it should', () => {
  const installed = path.join(projectDir, 'node_modules', 'obsidian-latent');
  assert.deepEqual(listFiles(installed), EXPECTED_FILES);
  assert.deepEqual(fs.readdirSync(path.join(projectDir, 'node_modules')).filter((name) => !name.startsWith('.')), ['obsidian-latent']);
});

test('the version is the plugin version and the file name says so', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(projectDir, 'node_modules/obsidian-latent/package.json'), 'utf8'));
  assert.equal(manifest.version, MANIFEST_VERSION);
  assert.equal(path.basename(tgz), `obsidian-latent-${MANIFEST_VERSION}.tgz`);
  assert.equal(manifest.dependencies, undefined);
  assert.equal(manifest.peerDependencies, undefined);
});

function runtimeNames(namespace) {
  return Object.keys(namespace)
    .filter((name) => name !== '__esModule' && name !== 'default')
    .sort();
}

test('the main entry loads by require and by import', async () => {
  const source = loadSource('../packages/obsidian-latent/src/index.ts');
  const required = requireFromProject('obsidian-latent');
  const imported = await import(pathToFileURL(requireFromProject.resolve('obsidian-latent')).href);
  for (const loaded of [required, imported]) {
    for (const name of ['getAPI', 'whenReady', 'isLatentError']) assert.equal(typeof loaded[name], 'function', name);
    assert.equal(typeof loaded.LATENT_API_READY_EVENT, 'string');
    assert.equal(loaded.getAPI({ plugins: {} }, 1), undefined);
    assert.deepEqual(runtimeNames(loaded), runtimeNames(source));
  }
});

test('the testing entry loads by require and by import', async () => {
  const source = loadSource('../packages/obsidian-latent/src/testing/index.ts');
  const required = requireFromProject('obsidian-latent/testing');
  const imported = await import(pathToFileURL(requireFromProject.resolve('obsidian-latent/testing')).href);
  for (const loaded of [required, imported]) {
    for (const name of ['createFakeLatent', 'runConformance']) assert.equal(typeof loaded[name], 'function', name);
    assert.deepEqual(runtimeNames(loaded), runtimeNames(source));
  }
});

test('the conformance suite passes on the installed fake', async (t) => {
  const { createFakeLatent, runConformance } = requireFromProject('obsidian-latent/testing');
  const cases = [];
  runConformance(
    'installed fake',
    (fixture) =>
      createFakeLatent({
        notes: fixture.notes,
        excluded: fixture.excluded,
        returnableProperties: fixture.returnableProperties,
        scopes: fixture.scopes,
        links: require('./helpers/fake-links.cjs').fakeLinksOf(fixture),
      }),
    { test: (name, fn) => cases.push(t.test(name, fn)) },
  );
  assert.ok(cases.length > 0, 'the suite registered no case');
  await Promise.all(cases);
});

test('both entries type-check from the package declarations', () => {
  const file = writeProjectFile('check.ts', CHECK_TS);
  const variants = {
    'esnext with bundler': { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler },
    'commonjs without moduleResolution': { module: ts.ModuleKind.CommonJS },
    nodenext: { module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext },
  };
  for (const [name, options] of Object.entries(variants)) {
    assert.deepEqual(diagnose(file, options), [], name);
  }
});

test('a path outside the exports map does not resolve', () => {
  const file = writeProjectFile('wrong.ts', "import { createFakeLatent } from 'obsidian-latent/testing/fake';\nexport const x = createFakeLatent;\n");
  const messages = diagnose(file, { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler });
  assert.ok(messages.length > 0, 'a deep import must be refused');
});

test('a bundle of the main entry alone holds no test code', async () => {
  writeProjectFile('main-only.ts', "import { getAPI, isLatentError } from 'obsidian-latent';\nexport const used = [getAPI, isLatentError];\n");
  const result = await esbuild.build({
    entryPoints: [path.join(projectDir, 'main-only.ts')],
    absWorkingDir: projectDir,
    bundle: true,
    format: 'cjs',
    platform: 'node',
    write: false,
    logLevel: 'silent',
  });
  const text = result.outputFiles[0].text;
  assert.match(text, /getAPI/);
  for (const name of ['createFakeLatent', 'runConformance', 'failNext', 'conformance']) {
    assert.ok(!text.includes(name), `the main-only bundle holds "${name}"`);
  }
});
