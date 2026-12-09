// Proves the layer rules of ADR 0001 in eslint.config.mjs fire (and only fire) where
// docs/architecture.md says they must. ESLint runs through its Node API with the repo's config
// on tests/fixtures/architecture/, which mirrors src/core, src/api, src/ui,
// src/adapters/{obsidian,embedding,index-db,desktop}, src/main.ts, a stray src/*.ts and
// packages/obsidian-latent/src. Paths are built with node:path and compared as relative,
// forward-slash paths, so the test runs the same on Windows, macOS and Linux.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ESLint } = require('eslint');

const REPO = path.join(__dirname, '..');
const FIXTURES = path.join(__dirname, 'fixtures', 'architecture');

// Rule ids that carry the architecture rules. General rules (unused vars and so on) also report
// in the fixtures; they are not what this test checks.
const ARCHITECTURE_RULES = new Set([
  'architecture/folder-boundaries',
  '@typescript-eslint/no-restricted-imports',
  'no-restricted-syntax',
  'no-console',
  'no-restricted-globals',
]);

// Every fixture file, by path relative to tests/fixtures/architecture/. `forbidden` lines must
// each be reported by an architecture rule, `allowed` lines must not; the fixture holds exactly
// these lines, forbidden first.
const FILES = {
  'src/core/forbidden.ts': {
    forbidden: [
      "import { Plugin } from 'obsidian';",
      "import type { App } from 'obsidian';",
      "import { EditorState } from '@codemirror/state';",
      "import type { EditorView } from '@codemirror/view';",
      "import { readFile } from 'node:fs';",
      "import { readFileSync } from 'fs';",
      "import { readdir } from 'fs/promises';",
      "import * as path from 'path';",
      "import { spawn } from 'child_process';",
      "import { createServer } from 'http';",
      "import { BrowserWindow } from 'electron';",
      "import { pipeline } from '@huggingface/transformers';",
      "import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';",
      "import { thing } from '../adapters/obsidian/allowed';",
      "import type { Thing } from '../adapters/obsidian/allowed';",
      "import { all } from '../adapters';",
      "import { view } from '../ui/allowed';",
      "import type { View } from '../ui';",
      "import { handle } from '../api/allowed';",
      "import { own } from '../../packages/obsidian-latent/src/allowed';",
      "export { Notice } from 'obsidian';",
      "export * from '../ui/allowed';",
      "import fsEquals = require('fs');",
      "type App2 = import('obsidian').App;",
      "const lazy = import('./other');",
      "const required = require('./other');",
      "console.log('not through the logger');",
      "import { main } from '../main';",
      "const env = process.env;",
    ],
    allowed: [
      "import type { Other } from './other';",
    ],
  },
  'src/core/allowed.ts': {
    forbidden: [],
    allowed: [
      "import { other } from './other';",
      "export const value = other;",
    ],
  },
  'src/core/other.ts': {
    forbidden: [],
    allowed: [
      "export type Other = number;",
      "export const other: Other = 1;",
    ],
  },
  'src/core/nested/forbidden.ts': {
    forbidden: [
      "import { Plugin } from 'obsidian';",
      "import { readFile } from 'node:fs';",
      "import { thing } from '../../adapters/obsidian/allowed';",
    ],
    allowed: [],
  },
  'src/api/forbidden.ts': {
    forbidden: [
      "import { Plugin } from 'obsidian';",
      "import { readFile } from 'node:fs';",
      "import { readFileSync } from 'fs';",
      "import { createServer } from 'http';",
      "import { BrowserWindow } from 'electron';",
      "import { pipeline } from '@huggingface/transformers';",
      "import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';",
      "import { thing } from '../adapters/obsidian/allowed';",
      "import { all } from '../adapters';",
      "import { view } from '../ui/allowed';",
      "export * from '../ui/allowed';",
      "type T = import('../adapters/obsidian/allowed').Thing;",
      "console.log('not through the logger');",
      "import { main } from '../main';",
      "import { createFakeLatent } from '../../packages/obsidian-latent/src/testing';",
      "import type { FakeControl } from '../../packages/obsidian-latent/src/testing/fake';",
    ],
    allowed: [],
  },
  'src/api/allowed.ts': {
    forbidden: [],
    allowed: [
      "import { value } from '../core/allowed';",
      "import type { Own } from '../../packages/obsidian-latent/src/allowed';",
      "import type { LatentV1 } from '../../packages/obsidian-latent/src';",
      "export const handle = (own: Own) => [value, own];",
    ],
  },
  'src/ui/forbidden.ts': {
    forbidden: [
      "import { readFile } from 'node:fs';",
      "import { createServer } from 'http';",
      "import { BrowserWindow } from 'electron';",
      "import { pipeline } from '@huggingface/transformers';",
      "import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';",
      "import { thing } from '../adapters/obsidian/allowed';",
      "import type { Thing } from '../adapters/obsidian/allowed';",
      "import { all } from '../adapters';",
      "export * from '../adapters/embedding/allowed';",
      "type T = import('../adapters/obsidian/allowed').Thing;",
      "console.log('not through the logger');",
      "import { main } from '../main';",
      "import { own } from '../../packages/obsidian-latent/src/allowed';",
    ],
    allowed: [],
  },
  'src/ui/allowed.ts': {
    forbidden: [],
    allowed: [
      "import { Plugin } from 'obsidian';",
      "import { EditorView } from '@codemirror/view';",
      "import { handle } from '../api/allowed';",
      "import { value } from '../core/allowed';",
      "export const view = [Plugin, EditorView, handle, value];",
    ],
  },
  'src/ui/nested/forbidden.ts': {
    forbidden: [
      "import { thing } from '../../adapters/obsidian/allowed';",
      "import { readFile } from 'node:fs';",
    ],
    allowed: [],
  },
  'src/api/contract.ts': {
    forbidden: [],
    allowed: [
      "export type Contract = { readonly apiVersion: string };",
      "export const isLatentError = (error: unknown): boolean => error !== null;",
    ],
  },
  'src/ui/search/open-hit.ts': {
    forbidden: [],
    allowed: [
      "export const openHit = (target: unknown): unknown => target;",
    ],
  },
  // The search panel uses only the public API (ADR 0010, decision 7): its own folder, the contract
  // re-export and openHit, plus packages such as obsidian; every other target under src/ is reported.
  'src/ui/query-view/forbidden.ts': {
    forbidden: [
      "import { readFile } from 'node:fs';",
      "import { value } from '../../core/allowed';",
      "import type { Other } from '../../core/other';",
      "import { thing } from '../../adapters/obsidian/allowed';",
      "import { handle } from '../../api/allowed';",
      "import { view } from '../allowed';",
      "import { nested } from '../nested/forbidden';",
      "import { own } from '../../../packages/obsidian-latent/src/allowed';",
      "import { main } from '../../main';",
      "export * from '../../core/allowed';",
      "const lazy = import('../../core/allowed');",
      "type T = import('../../api/allowed').Own;",
    ],
    allowed: [],
  },
  'src/ui/query-view/allowed.ts': {
    forbidden: [],
    allowed: [
      "import { Plugin } from 'obsidian';",
      "import type { Contract } from '../../api/contract';",
      "import { isLatentError } from '../../api/contract';",
      "import { openHit } from '../search/open-hit';",
      "import { sibling } from './own';",
      "export const panel = [Plugin, isLatentError, openHit, sibling] as const;",
      "export type Api = Contract;",
    ],
  },
  'src/ui/query-view/own.ts': {
    forbidden: [],
    allowed: [
      "export const sibling = 1;",
    ],
  },
  'src/adapters/obsidian/forbidden.ts': {
    forbidden: [
      "import { readFile } from 'node:fs';",
      "import { createServer } from 'http';",
      "import { BrowserWindow } from 'electron';",
      "import { pipeline } from '@huggingface/transformers';",
      "import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';",
      "import { view } from '../../ui/allowed';",
      "import type { View } from '../../ui/allowed';",
      "import { handle } from '../../api/allowed';",
      "import { other } from '../embedding/allowed';",
      "import type { Other } from '../embedding/allowed';",
      "import { all } from '..';",
      "export { other as again } from '../embedding/allowed';",
      "export * from '../../ui';",
      "const lazy = import('../embedding/allowed');",
      "type E = import('../embedding/allowed').Other;",
      "import { main } from '../../main';",
      "import { own } from '../../../packages/obsidian-latent/src/allowed';",
    ],
    allowed: [],
  },
  'src/adapters/obsidian/allowed.ts': {
    forbidden: [],
    allowed: [
      "import { Plugin } from 'obsidian';",
      "import { value } from '../../core/allowed';",
      "import { sibling } from './own';",
      "export const thing = [Plugin, value, sibling];",
    ],
  },
  'src/adapters/obsidian/own.ts': {
    forbidden: [],
    allowed: [
      "export const sibling = 1;",
    ],
  },
  'src/adapters/index-db/forbidden.ts': {
    forbidden: [
      "import { Plugin } from 'obsidian';",
      "import { readFile } from 'node:fs';",
      "import { createServer } from 'http';",
      "import { BrowserWindow } from 'electron';",
      "import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';",
      "import { pipeline } from '@huggingface/transformers';",
      "import * as ort from 'onnxruntime-web';",
      "import { thing } from '../obsidian/allowed';",
      "import { view } from '../../ui/allowed';",
      "import { handle } from '../../api/allowed';",
      "import { main } from '../../main';",
    ],
    allowed: [],
  },
  'src/adapters/index-db/allowed.ts': {
    forbidden: [],
    allowed: [
      "import { openDB } from 'idb';",
      "import { value } from '../../core/allowed';",
      "export const database = [openDB, value];",
    ],
  },
  'src/adapters/embedding/forbidden.ts': {
    forbidden: [
      "import { Plugin } from 'obsidian';",
      "import { readFile } from 'node:fs';",
      "import { createServer } from 'http';",
      "import { BrowserWindow } from 'electron';",
      "import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';",
      "import { thing } from '../obsidian/allowed';",
      "import { view } from '../../ui/allowed';",
      "import { handle } from '../../api/allowed';",
      "import { main } from '../../main';",
      "import { pipeline } from '@huggingface/transformers';",
      "import { env } from '@huggingface/transformers/src/env';",
      "import * as ort from 'onnxruntime-web';",
      "import * as ortWasm from 'onnxruntime-web/wasm';",
      "import { Tensor } from 'onnxruntime-common';",
    ],
    allowed: [],
  },
  'src/adapters/embedding/allowed.ts': {
    forbidden: [],
    allowed: [
      "import { value } from '../../core/allowed';",
      "import { sibling } from './worker/allowed';",
      "export type Other = typeof sibling;",
      "export const other = value;",
    ],
  },
  'src/adapters/embedding/worker/forbidden.ts': {
    forbidden: [
      "import { Plugin } from 'obsidian';",
      "import { readFile } from 'node:fs';",
      "import { thing } from '../../obsidian/allowed';",
      "import { main } from '../../../main';",
    ],
    allowed: [],
  },
  'src/adapters/embedding/worker/allowed.ts': {
    forbidden: [],
    allowed: [
      "import { pipeline } from '@huggingface/transformers';",
      "import * as ort from 'onnxruntime-web/wasm';",
      "import { value } from '../../../core/allowed';",
      "import { other } from '../allowed';",
      "export const sibling = [pipeline, ort, value, other];",
    ],
  },
  'src/adapters/desktop/forbidden.ts': {
    forbidden: [
      "import { Plugin } from 'obsidian';",
      "import { pipeline } from '@huggingface/transformers';",
      "import { thing } from '../obsidian/allowed';",
      "import { other } from '../embedding/allowed';",
      "import { view } from '../../ui/allowed';",
      "import { handle } from '../../api/allowed';",
      "import { main } from '../../main';",
    ],
    allowed: [],
  },
  'src/adapters/desktop/allowed.ts': {
    forbidden: [],
    allowed: [
      "import { readFile } from 'node:fs';",
      "import { readdir } from 'fs/promises';",
      "import { createServer } from 'http';",
      "import { BrowserWindow } from 'electron';",
      "import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';",
      "import { value } from '../../core/allowed';",
      "export const server = [readFile, readdir, createServer, BrowserWindow, McpServer, value];",
      "export const platform = process.platform;",
    ],
  },
  'src/main.ts': {
    forbidden: [
      "import { readFile } from 'node:fs';",
      "import { readFileSync } from 'fs';",
      "import { createServer } from 'http';",
      "import { BrowserWindow } from 'electron';",
      "import { pipeline } from '@huggingface/transformers';",
      "import * as ort from 'onnxruntime-web';",
      "import { own } from '../packages/obsidian-latent/src/allowed';",
    ],
    allowed: [
      "import { Plugin } from 'obsidian';",
      "import { value } from './core/allowed';",
      "import { handle } from './api/allowed';",
      "import { view } from './ui/allowed';",
      "import { thing } from './adapters/obsidian/allowed';",
      "import { other } from './adapters/embedding/allowed';",
      "export default class Main extends Plugin {",
      "  async onload() {",
      "    const desktop = await import('./adapters/desktop/allowed');",
      "    void [value, handle, view, thing, other, desktop];",
      "  }",
      "}",
    ],
  },
  'src/flat.ts': {
    forbidden: [
      "export const flat = 1;",
    ],
    allowed: [],
  },
  'packages/obsidian-latent/src/forbidden.ts': {
    forbidden: [
      "import { Plugin } from 'obsidian';",
      "import { readFile } from 'node:fs';",
      "import { createServer } from 'http';",
      "import { BrowserWindow } from 'electron';",
      "import { pipeline } from '@huggingface/transformers';",
      "import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';",
      "import { EditorState } from '@codemirror/state';",
      "import { value } from '../../../src/core/allowed';",
      "import type { Handle } from '../../../src/api/allowed';",
      "export * from '../../../src/ui/allowed';",
      "import { main } from '../../../src/main';",
      "console.log('not through the logger');",
    ],
    allowed: [
      "import { own } from './allowed';",
    ],
  },
  'packages/obsidian-latent/src/allowed.ts': {
    forbidden: [],
    allowed: [
      "export type Own = { readonly id: string };",
      "export const own = 1;",
    ],
  },
};

let results; // relative file path -> { lines, fatal, errors: [{ line, ruleId, message }] }

before(async () => {
  const eslint = new ESLint({
    cwd: FIXTURES,
    overrideConfigFile: path.join(REPO, 'eslint.config.mjs'),
  });
  results = {};
  for (const r of await eslint.lintFiles(['src', 'packages'])) {
    const rel = path.relative(FIXTURES, r.filePath).split(path.sep).join('/');
    results[rel] = {
      lines: fs.readFileSync(r.filePath, 'utf8').split(/\r?\n/),
      fatal: r.messages.filter((m) => m.fatal),
      errors: r.messages.filter((m) => m.severity === 2 && ARCHITECTURE_RULES.has(m.ruleId)),
    };
  }
});

const lineOf = (r, text) => r.lines.indexOf(text) + 1;

test('ESLint lints every fixture file without parse errors', () => {
  assert.deepEqual(Object.keys(results).sort(), Object.keys(FILES).sort());
  for (const [file, r] of Object.entries(results)) assert.deepEqual(r.fatal, [], file);
});

for (const [file, { forbidden, allowed }] of Object.entries(FILES)) {
  test(`${file}: the fixture holds exactly the listed lines`, () => {
    const lines = results[file].lines.filter((l) => l.trim() !== '');
    assert.deepEqual(lines, [...forbidden, ...allowed]);
  });

  test(`${file}: every forbidden line is reported`, () => {
    const r = results[file];
    for (const text of forbidden) {
      const errors = r.errors.filter((e) => e.line === lineOf(r, text));
      assert.ok(errors.length > 0, `not reported: ${text}`);
    }
  });

  test(`${file}: no architecture errors on other lines`, () => {
    const r = results[file];
    const forbiddenLines = new Set(forbidden.map((text) => lineOf(r, text)));
    assert.deepEqual(r.errors.filter((e) => !forbiddenLines.has(e.line)), []);
  });
}

test('Node built-ins and electron are allowed in src/adapters/desktop/ and nowhere else', () => {
  const nodeImport = /from '(node:fs|fs\/promises|http|electron)'/;
  for (const [file, { forbidden, allowed }] of Object.entries(FILES)) {
    const desktopAllowed = file === 'src/adapters/desktop/allowed.ts';
    assert.equal(allowed.some((l) => nodeImport.test(l)), desktopAllowed, `${file}: allowed lines`);
    // Every layer but the desktop adapter has a forbidden Node import in its fixtures.
    const layer = /^(src\/(?:core|api|ui|main\.ts|adapters\/(?:obsidian|embedding)))|^packages\//.exec(file);
    if ((layer && file.endsWith('forbidden.ts')) || file === 'src/main.ts') {
      assert.ok(forbidden.some((l) => nodeImport.test(l)), `${file}: forbidden lines include a Node or electron import`);
    }
  }
});

test('core: an import type, node:fs and bare fs are reported by the package ban', () => {
  const r = results['src/core/forbidden.ts'];
  for (const text of ["import type { App } from 'obsidian';", "import { readFile } from 'node:fs';", "import { readFileSync } from 'fs';"]) {
    const rules = r.errors.filter((e) => e.line === lineOf(r, text)).map((e) => e.ruleId);
    assert.ok(rules.includes('@typescript-eslint/no-restricted-imports'), text);
  }
});

test('core: type imports, dynamic import() and require() are reported by no-restricted-syntax', () => {
  const r = results['src/core/forbidden.ts'];
  for (const text of ["type App2 = import('obsidian').App;", "const lazy = import('./other');", "const required = require('./other');"]) {
    const rules = r.errors.filter((e) => e.line === lineOf(r, text)).map((e) => e.ruleId);
    assert.ok(rules.includes('no-restricted-syntax'), text);
  }
});

test('adapters: an import from another adapter names both folders', () => {
  const r = results['src/adapters/obsidian/forbidden.ts'];
  const [error] = r.errors.filter((e) => e.line === lineOf(r, "import { other } from '../embedding/allowed';"));
  assert.equal(error.ruleId, 'architecture/folder-boundaries');
  assert.match(error.message, /src\/adapters\/obsidian\/ must not import from src\/adapters\/embedding\//);
});

test('the types package: an import from src/ names both folders', () => {
  const r = results['packages/obsidian-latent/src/forbidden.ts'];
  const [error] = r.errors.filter((e) => e.line === lineOf(r, "import { value } from '../../../src/core/allowed';"));
  assert.equal(error.ruleId, 'architecture/folder-boundaries');
  assert.match(error.message, /packages\/obsidian-latent\/ must not import from src\/core\//);
});

test('src and packages: console.* is reported by no-console', () => {
  for (const file of ['src/core/forbidden.ts', 'packages/obsidian-latent/src/forbidden.ts']) {
    const r = results[file];
    const line = lineOf(r, "console.log('not through the logger');");
    assert.ok(r.errors.some((e) => e.line === line && e.ruleId === 'no-console'), file);
  }
});

test('Node globals are reported by no-restricted-globals outside src/adapters/desktop/ and allowed inside it', () => {
  const core = results['src/core/forbidden.ts'];
  const line = lineOf(core, 'const env = process.env;');
  assert.ok(core.errors.some((e) => e.line === line && e.ruleId === 'no-restricted-globals'));
  const desktop = results['src/adapters/desktop/allowed.ts'];
  assert.ok(desktop.lines.includes('export const platform = process.platform;'));
  assert.deepEqual(desktop.errors.filter((e) => e.ruleId === 'no-restricted-globals'), []);
});

test('the desktop adapter must not import obsidian', () => {
  const r = results['src/adapters/desktop/forbidden.ts'];
  const errors = r.errors.filter((e) => e.line === lineOf(r, "import { Plugin } from 'obsidian';"));
  assert.ok(errors.some((e) => e.ruleId === '@typescript-eslint/no-restricted-imports' && /ADR 0002/.test(e.message)));
});

test('the embedding adapter must not import obsidian, and the error names ADR 0003', () => {
  for (const file of ['src/adapters/embedding/forbidden.ts', 'src/adapters/embedding/worker/forbidden.ts']) {
    const r = results[file];
    const errors = r.errors.filter((e) => e.line === lineOf(r, "import { Plugin } from 'obsidian';"));
    assert.ok(errors.some((e) => e.ruleId === '@typescript-eslint/no-restricted-imports' && /ADR 0003/.test(e.message)), file);
  }
});

test('transformers.js and onnxruntime-web are allowed only in src/adapters/embedding/worker/', () => {
  const runtime = /from '(@huggingface\/transformers|onnxruntime-web[^']*|onnxruntime-common)'/;
  for (const [file, { allowed }] of Object.entries(FILES)) {
    const inWorker = file === 'src/adapters/embedding/worker/allowed.ts';
    assert.equal(allowed.some((l) => runtime.test(l)), inWorker, `${file}: allowed lines`);
  }
  for (const file of ['src/main.ts', 'src/adapters/embedding/forbidden.ts', 'src/adapters/desktop/forbidden.ts']) {
    assert.ok(FILES[file].forbidden.some((l) => runtime.test(l)), `${file}: a forbidden runtime import`);
  }
});

test('src/flat.ts: a file directly in src/ is reported', () => {
  const r = results['src/flat.ts'];
  assert.ok(r.errors.some((e) => e.ruleId === 'no-restricted-syntax' && /Only src\/main\.ts/.test(e.message)));
});

test('only src/api/ imports the types package, and the error names the ADR 0001 amendment', () => {
  const cases = {
    'src/ui/forbidden.ts': "import { own } from '../../packages/obsidian-latent/src/allowed';",
    'src/adapters/obsidian/forbidden.ts': "import { own } from '../../../packages/obsidian-latent/src/allowed';",
    'src/main.ts': "import { own } from '../packages/obsidian-latent/src/allowed';",
  };
  for (const [file, text] of Object.entries(cases)) {
    const r = results[file];
    const errors = r.errors.filter((e) => e.line === lineOf(r, text));
    assert.ok(errors.some((e) => e.ruleId === 'architecture/folder-boundaries' && /ADR 0001's amendment/.test(e.message)), file);
  }
  assert.deepEqual(results['src/api/allowed.ts'].errors, []);
});

test('nothing in src/, not even src/api/, imports the testing entry, and the error names it', () => {
  const r = results['src/api/forbidden.ts'];
  for (const text of ["import { createFakeLatent } from '../../packages/obsidian-latent/src/testing';", "import type { FakeControl } from '../../packages/obsidian-latent/src/testing/fake';"]) {
    const errors = r.errors.filter((e) => e.line === lineOf(r, text));
    assert.ok(errors.some((e) => e.ruleId === 'architecture/folder-boundaries' && /testing entry/.test(e.message)), text);
  }
});
