// Loads a module from src/ for tests: transpiles the TypeScript to CommonJS and resolves
// imports from `mocks` first (stubs for obsidian and for modules that touch it). A relative
// import that is not in `mocks` loads the real module from src/ the same way
// (`<path>.ts`, then `<path>/index.ts`; a relative `.cjs` file is required as is), with the
// same mocks; each module loads once per loadSource call. Anything else comes from
// node_modules. The mocks object is read at require time, so entries added after creating it
// still apply.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const SRC = path.join(__dirname, '../../src');

function resolveRelative(fromFile, id) {
  const base = path.resolve(path.dirname(fromFile), id);
  for (const candidate of [`${base}.ts`, path.join(base, 'index.ts')]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`load-source: cannot resolve '${id}' from ${path.relative(SRC, fromFile)}`);
}

function loadFile(file, mocks, cache) {
  if (cache.has(file)) return cache.get(file).exports;
  const source = fs.readFileSync(file, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const moduleStub = { exports: {} };
  cache.set(file, moduleStub);
  const requireFor = (id) => {
    if (id in mocks) return mocks[id];
    if (id.startsWith('.') && id.endsWith('.cjs')) return require(path.resolve(path.dirname(file), id));
    if (id.startsWith('.')) return loadFile(resolveRelative(file, id), mocks, cache);
    return require(id);
  };
  vm.compileFunction(compiled, ['require', 'module', 'exports'], { filename: file })(requireFor, moduleStub, moduleStub.exports);
  return moduleStub.exports;
}

function loadSource(file, mocks = {}) {
  return loadFile(path.join(SRC, file), mocks, new Map());
}

module.exports = { loadSource };
