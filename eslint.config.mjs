// ESLint flat config. Two jobs:
// 1. General rules: eslint-plugin-obsidianmd's recommended config (Obsidian's own guideline
//    rules, ESLint core and typescript-eslint's type-checked sets), plus no-console.
// 2. The layer rules of ADR 0001, one block per folder (added with the architecture rules).
// Run from the repo root: the recommended config also lints package.json, manifest.json and
// LICENSE by name.
import { defineConfig, globalIgnores } from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores(['dist/', 'main.js', 'node_modules/', 'tests/fixtures/']),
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

  // Node scripts (the build, the tests, the local ESLint rules, the CI scripts) are not plugin
  // code and in no tsconfig: Node globals, no type information.
  {
    files: ['build.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
  },
  {
    // The plugin's rule sets exempt tests and tools by name (`tests/`, `scripts/`, `esbuild.*`),
    // not a script called build.js: it runs in Node, logs, and has top-level functions.
    files: ['build.js'],
    rules: {
      'obsidianmd/no-nodejs-modules': 'off',
      'obsidianmd/rule-custom-message': 'off',
      'no-implicit-globals': 'off',
    },
  },
  {
    // The plugin's config already treats .cjs as CommonJS; sourceType commonjs here would
    // make no-redeclare report a stub's `Plugin` class against the browser global.
    files: ['tests/**/*.cjs'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['eslint-rules/**/*.mjs', '.github/scripts/**/*.mjs'],
    languageOptions: { sourceType: 'module', globals: globals.node },
  },
  {
    files: ['build.js', 'tests/**/*.cjs', 'eslint-rules/**/*.mjs', '.github/scripts/**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { parserOptions: { projectService: false } },
  },
]);
