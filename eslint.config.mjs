// ESLint flat config. Two jobs:
// 1. General rules: eslint-plugin-obsidianmd's recommended config (Obsidian's own guideline
//    rules, ESLint core and typescript-eslint's type-checked sets), plus no-console.
// 2. The layer rules of ADR 0001 (docs/architecture.md, Layers), one block per folder. A new
//    folder under src/ needs its own block here and a case in tests/architecture-rules.test.cjs.
// Run from the repo root: the recommended config also lints package.json, manifest.json and
// LICENSE by name.
import { builtinModules } from 'node:module';
import { defineConfig, globalIgnores } from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';
// The recommended config's own bans (HTTP libraries, moment): the blocks below replace the
// @typescript-eslint/no-restricted-imports options of their folders, so they repeat these (and
// the no-restricted-globals options, which the block for src/ extends).
import { restrictedGlobalsOptions, restrictedImportsOptions } from 'eslint-plugin-obsidianmd/dist/lib/ruleOptions.js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import folderBoundaries from './eslint-rules/folder-boundaries.mjs';

const architecture = { rules: { 'folder-boundaries': folderBoundaries } };

// Bare names of every Node built-in (fs, fs/promises, path, child_process, ...); `node:*` is a
// pattern. The same set the bundle test and build.js treat as Node.
const nodeBuiltins = builtinModules.filter((name) => !name.startsWith('node:') && !name.startsWith('_'));

const message = {
  obsidian: 'This layer must not import obsidian (ADR 0001): define a port in src/core/ and implement it in src/adapters/obsidian/.',
  obsidianDesktop: 'src/adapters/desktop/ must not import obsidian (ADR 0002): main.ts passes the facts it needs.',
  node: 'Node built-ins do not exist on mobile (ADR 0001). Only src/adapters/desktop/ loads them, lazily behind Platform.isDesktopApp (ADR 0002).',
  electron: 'electron does not exist on mobile (ADR 0001). Only src/adapters/desktop/ may use it.',
  transformers: '@huggingface/transformers is used only in src/adapters/embedding/worker/ (ADR 0001, ADR 0003).',
  onnxruntime: 'onnxruntime-web is used only in src/adapters/embedding/worker/ (ADR 0003).',
  obsidianEmbedding: 'src/adapters/embedding/ must not import obsidian (ADR 0003): the worker cannot, and the host gets what it needs through ports wired in main.ts.',
  obsidianIndexDb: 'src/adapters/index-db/ must not import obsidian (ADR 0006): it only stores the index in IndexedDB; the vault id comes through a port wired in main.ts.',
  mcp: '@modelcontextprotocol/sdk is used only in src/adapters/desktop/ (ADR 0001).',
  codemirror: '@codemirror/* is not available in this layer (ADR 0001).',
};

const ban = {
  obsidian: [{ name: 'obsidian', message: message.obsidian }],
  obsidianDesktop: [{ name: 'obsidian', message: message.obsidianDesktop }],
  node: nodeBuiltins.map((name) => ({ name, message: message.node })),
  electron: [{ name: 'electron', message: message.electron }],
  obsidianEmbedding: [{ name: 'obsidian', message: message.obsidianEmbedding }],
  obsidianIndexDb: [{ name: 'obsidian', message: message.obsidianIndexDb }],
  transformers: [{ name: '@huggingface/transformers', message: message.transformers }],
  onnxruntime: ['onnxruntime-web', 'onnxruntime-common', 'onnxruntime-node'].map((name) => ({ name, message: message.onnxruntime })),
  mcp: [{ name: '@modelcontextprotocol/sdk', message: message.mcp }],
};
const banPatterns = {
  node: { group: ['node:*'], message: message.node },
  transformers: { group: ['@huggingface/transformers/*'], message: message.transformers },
  onnxruntime: { group: ['onnxruntime-web/*', 'onnxruntime-common/*', 'onnxruntime-node/*'], message: message.onnxruntime },
  mcp: { group: ['@modelcontextprotocol/sdk/*'], message: message.mcp },
  codemirror: { group: ['@codemirror/*'], message: message.codemirror },
};

/** `@typescript-eslint/no-restricted-imports` for a folder that must not import `kinds`. */
function restrict(...kinds) {
  return [
    'error',
    {
      paths: [...restrictedImportsOptions, ...kinds.flatMap((kind) => ban[kind] ?? [])],
      patterns: kinds.flatMap((kind) => banPatterns[kind] ?? []),
    },
  ];
}

const coreMessage = 'src/core/ must not depend on outside systems, not even for types (ADR 0001). Define a port instead.';

export default defineConfig([
  globalIgnores(['dist/', 'main.js', 'node_modules/', 'tests/fixtures/', 'packages/obsidian-latent/dist-types/', 'packages/obsidian-latent/dist/', 'packages/obsidian-latent/packed/']),
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['eslint.config.mjs'],
        },
      },
    },
  },

  // Nothing logs before the logger exists (L1); after that, everything logs through it.
  {
    files: ['src/**/*.ts', 'packages/**/*.ts'],
    rules: { 'no-console': 'error' },
  },

  // The developer console sink is the one place in src/ that calls console.* (ADR 0002).
  {
    files: ['src/core/diagnostics/console-sink.ts'],
    rules: { 'no-console': 'off' },
  },

  // Node globals do not exist on mobile. With the desktop adapter's `/// <reference types="node" />`
  // the type program knows them everywhere, so lint is the guard (ADR 0002, design D8).
  {
    files: ['src/**/*.ts'],
    ignores: ['src/adapters/desktop/**'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...restrictedGlobalsOptions,
        ...['process', 'Buffer', 'global', '__dirname', '__filename', 'setImmediate'].map((name) => ({
          name,
          message: `${name} is a Node global and does not exist on mobile. Only src/adapters/desktop/ may use it (ADR 0002).`,
        })),
      ],
    },
  },

  // --- Layer rules (ADR 0001) ----------------------------------------------
  {
    files: ['src/core/**/*.ts'],
    plugins: { architecture },
    rules: {
      'architecture/folder-boundaries': 'error',
      '@typescript-eslint/no-restricted-imports': restrict('obsidian', 'node', 'electron', 'transformers', 'onnxruntime', 'mcp', 'codemirror'),
      // Not covered by no-restricted-imports: import('obsidian').App types, dynamic import()
      // and require(). Core has no use for any of them.
      'no-restricted-syntax': [
        'error',
        { selector: 'TSImportType', message: `Use a static import in src/core/. ${coreMessage}` },
        { selector: 'ImportExpression', message: `No dynamic import() in src/core/. ${coreMessage}` },
        { selector: "CallExpression[callee.name='require']", message: `No require() in src/core/. ${coreMessage}` },
      ],
    },
  },
  {
    // A new adapter system gets the strictest rules until its block below says otherwise.
    files: ['src/adapters/**/*.ts'],
    plugins: { architecture },
    rules: {
      'architecture/folder-boundaries': 'error',
      '@typescript-eslint/no-restricted-imports': restrict('node', 'electron', 'transformers', 'onnxruntime', 'mcp'),
    },
  },
  {
    // The worker host and the model cache run on the main thread: no obsidian (ADR 0003) and no
    // runtime libraries, which would put the runtime into main.js's module graph.
    files: ['src/adapters/embedding/**/*.ts'],
    rules: { '@typescript-eslint/no-restricted-imports': restrict('obsidianEmbedding', 'node', 'electron', 'transformers', 'onnxruntime', 'mcp') },
  },
  {
    // The worker's code is the one place the runtime libraries are imported (ADR 0003).
    files: ['src/adapters/embedding/worker/**/*.ts'],
    rules: { '@typescript-eslint/no-restricted-imports': restrict('obsidianEmbedding', 'node', 'electron', 'mcp') },
  },
  {
    // The saved index's database (ADR 0006): no obsidian, so it runs on fake-indexeddb alone.
    files: ['src/adapters/index-db/**/*.ts'],
    rules: { '@typescript-eslint/no-restricted-imports': restrict('obsidianIndexDb', 'node', 'electron', 'transformers', 'onnxruntime', 'mcp') },
  },
  {
    // The desktop adapter loads Node built-ins and electron, so the Node rule of the
    // recommended config is off here (the folder rule and tests/bundle.test.cjs guard it), and it
    // does not import obsidian (ADR 0002).
    files: ['src/adapters/desktop/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': restrict('obsidianDesktop', 'transformers', 'onnxruntime'),
      'obsidianmd/no-nodejs-modules': 'off',
    },
  },
  {
    files: ['src/api/**/*.ts'],
    plugins: { architecture },
    rules: {
      'architecture/folder-boundaries': 'error',
      '@typescript-eslint/no-restricted-imports': restrict('obsidian', 'node', 'electron', 'transformers', 'onnxruntime', 'mcp'),
    },
  },
  {
    files: ['src/ui/**/*.ts'],
    plugins: { architecture },
    rules: {
      'architecture/folder-boundaries': 'error',
      '@typescript-eslint/no-restricted-imports': restrict('node', 'electron', 'transformers', 'onnxruntime', 'mcp'),
    },
  },
  {
    // The composition root imports everything, but never a Node built-in or electron
    // statically (the desktop adapter is loaded lazily behind Platform.isDesktopApp), and never the
    // embedding runtime (it reaches main.js only as the worker's source text, ADR 0003).
    files: ['src/main.ts'],
    plugins: { architecture },
    rules: {
      // For the one folder rule of the entry point: it reaches the types package only through src/api/.
      'architecture/folder-boundaries': 'error',
      '@typescript-eslint/no-restricted-imports': restrict('node', 'electron', 'transformers', 'onnxruntime'),
    },
  },
  {
    // The only .ts file that may sit directly in src/ is main.ts; the folder-boundaries rule
    // also keeps every other folder from importing it.
    files: ['src/*.ts'],
    ignores: ['src/main.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Program',
          message: 'Only src/main.ts may sit directly in src/. Put this file in src/core/ (no outside systems), src/api/, src/ui/ or src/adapters/<system>/ (ADR 0001).',
        },
      ],
    },
  },
  {
    files: ['packages/obsidian-latent/**/*.ts'],
    plugins: { architecture },
    rules: {
      'architecture/folder-boundaries': 'error',
      '@typescript-eslint/no-restricted-imports': restrict('obsidian', 'node', 'electron', 'transformers', 'onnxruntime', 'mcp', 'codemirror'),
    },
  },

  // Node scripts (the build, the tests, the local ESLint rules, the CI scripts) are not plugin
  // code and in no tsconfig: Node globals, no type information.
  {
    files: ['build.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
  },
  {
    files: ['packages/obsidian-latent/build.mjs'],
    languageOptions: { sourceType: 'module', globals: globals.node },
  },
  {
    // The plugin's rule sets exempt tests and tools by name (`tests/`, `scripts/`, `esbuild.*`),
    // not build.js or the local rules: they run in Node, log, and have top-level functions.
    files: ['build.js', 'packages/obsidian-latent/build.mjs', 'eslint-rules/**/*.mjs'],
    rules: {
      'obsidianmd/no-nodejs-modules': 'off',
      'obsidianmd/rule-custom-message': 'off',
      'no-implicit-globals': 'off',
    },
  },
  {
    // The opt-in real-model test runs in Node (not in the plugin): it downloads with fetch and loads
    // the ESM build of transformers.js by a dynamic import of a path it resolved itself.
    files: ['tests-model/**/*.cjs'],
    rules: {
      'obsidianmd/no-nodejs-modules': 'off',
      'no-restricted-globals': 'off',
      'no-unsanitized/method': 'off',
    },
  },
  {
    // The install check imports the entries of the package it just packed and installed, by a file URL
    // it resolved itself; the package's build script is a Node script whose dependencies are the
    // repo's dev dependencies (it sits in a workspace with its own package.json).
    files: ['tests/api-package.test.cjs'],
    rules: { 'no-unsanitized/method': 'off' },
  },
  {
    files: ['packages/obsidian-latent/build.mjs'],
    rules: { 'import/no-extraneous-dependencies': 'off' },
  },
  {
    // The plugin's config already treats .cjs as CommonJS; sourceType commonjs here would
    // make no-redeclare report a stub's `Plugin` class against the browser global.
    files: ['tests/**/*.cjs', 'tests-model/**/*.cjs'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['eslint-rules/**/*.mjs', '.github/scripts/**/*.mjs'],
    languageOptions: { sourceType: 'module', globals: globals.node },
  },
  {
    files: ['build.js', 'packages/obsidian-latent/build.mjs', 'tests/**/*.cjs', 'tests-model/**/*.cjs', 'eslint-rules/**/*.mjs', '.github/scripts/**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { parserOptions: { projectService: false } },
  },
]);
