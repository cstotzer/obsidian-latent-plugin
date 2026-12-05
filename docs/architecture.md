# Architecture

How Latent is built. Parts marked **exists** are in the repo; the rest is the **target**, and each change that builds a part replaces "target" with what exists and updates this file in the same change. Why it is built this way is in `adr/`.

Today (the `scaffold` change): an empty plugin that loads and unloads, the build, the lint rules, the tests and the CI setup. No capability code yet.

## Runtime model

Latent runs inside Obsidian (renderer process on desktop, the app's web view on mobile). It reads notes through Obsidian's vault and metadata cache, embeds sections on the device with transformers.js in a Web Worker, keeps the index in memory and on disk, and answers queries from three surfaces: the public API (other plugins), the MCP endpoint (desktop, agents outside Obsidian) and the query view (the user). All three use the same core services, and the query view and the MCP endpoint use only what the public API offers.

```mermaid
flowchart LR
  subgraph Obsidian
    V[Vault + metadataCache] --> S[index sync]
    S --> C[chunker]
    C --> W[embedding worker<br/>transformers.js]
    W --> I[(index store<br/>vectors + BM25)]
    I --> R[retrieval<br/>search · related · links · readSection]
    R --> API[public API v1]
    API --> Q[query view]
    API --> M[MCP endpoint<br/>desktop only]
    API --> P[other plugins<br/>e.g. Copilot Agents]
  end
  D[model files<br/>requestUrl + SHA-256] --> W
```

## Layers (the rules exist; the folders appear with the changes that need them)

Hexagonal, like Copilot Agents (its ADR 0011). **Exists:** ESLint enforces the import rules per folder from the `scaffold` change on, [ADR 0001](adr/0001-layers-and-node-only-in-the-desktop-adapter.md): one block per folder in `eslint.config.mjs`, the local rule `eslint-rules/folder-boundaries.mjs` (relative imports resolved against the importing file) and package bans through `@typescript-eslint/no-restricted-imports`. `tests/architecture-rules.test.cjs` proves every rule on fixtures under `tests/fixtures/architecture/`, which mirror every folder below. A new folder under `src/` gets a lint block and a fixture in the change that adds it; the build, the tests and `main.ts` are in the next sections.

| Folder | Holds | May import |
|---|---|---|
| `src/core/` | Domain: scope rules, chunking, ranking and fusion, filters, index model, sync logic, settings sections, ports | nothing outside `src/core/` (no Obsidian, no Node, no transformers.js) |
| `src/adapters/obsidian/` | Vault, metadata cache, `requestUrl`, plugin data, events | `obsidian`, `src/core/` |
| `src/adapters/embedding/` | Worker host and worker (transformers.js), model cache | `@huggingface/transformers`, `src/core/` |
| `src/adapters/desktop/` | MCP HTTP server, file log sink, other Node/Electron code; loaded only behind `Platform.isDesktop` | Node built-ins, `electron`, `@modelcontextprotocol/sdk`, `src/core/` |
| `src/api/` | The public API object (`api.v1`), envelopes, errors, events; maps core results to the contract types | `src/core/`, `packages/obsidian-latent` types |
| `src/ui/` | Settings tab, query view, status bar | `obsidian`, `src/api/` (the query view uses only the public API), `src/core/` |
| `src/main.ts` | Wiring | everything, except static imports of Node built-ins and `electron` (the desktop adapter is loaded lazily) |
| `packages/obsidian-latent/` | The npm types package: contract types, `getAPI`, `whenReady`, `isLatentError`, the fake (`createFakeLatent`) and the conformance suite | nothing from `src/` |

Which folders exist today: `src/main.ts` (an empty plugin: `onload` and `onunload` do nothing) and `packages/obsidian-latent/src/index.ts` (private skeleton, no exports; an npm workspace, so one `package-lock.json` covers both). The other `src/` folders get no placeholder: the lint blocks match by glob and apply as soon as a file appears.

Node built-ins (every name in `node:module`'s `builtinModules`, with and without `node:`) and `electron` are loaded only in `src/adapters/desktop/`, lazily behind `Platform.isDesktop`. `no-console` is an error in `src/` and `packages/`.

## Build

`build.js` bundles `src/main.ts` with esbuild to `dist/main.js`: format `cjs` (Obsidian loads `main.js` as CommonJS everywhere), `platform: 'browser'`, target `es2018`, a metafile for the tests. `obsidian`, `electron`, `@codemirror/*`, `@lezer/*` and every Node built-in are external: Obsidian provides the first four, and the built-ins stay external so a desktop-only adapter can load them lazily. `npm run build:release` minifies and writes no source map; `npm run build` and `npm run dev` keep an inline source map and copy into the local dev vault (`copy-to-obsidian.sh`, git-ignored, from `copy-to-obsidian.sh.sample`).

`platform: 'browser'` is the target environment, **not** a guard: with every built-in external, esbuild never rejects one. The mobile-safe bundle rests on three guards: lint (the folder rules and package bans), `tsconfig.json`'s `types: []` (no Node globals such as `process` or `Buffer` in plugin code) and `tests/bundle.test.cjs`, which builds in memory and fails if any input imports a Node built-in or `electron`, or if the output requires anything but `obsidian`. The last check on a phone is by hand ("(human, mobile)") with a BRAT pre-release.

## Tests

`node --test tests/` (`npm test`), also in CI on Windows, macOS and Linux. `tests/helpers/load-source.cjs` transpiles a `src/` file with TypeScript to CommonJS, resolves relative imports to `src/` and takes modules named in `mocks` (for example `obsidian`) from the mocks; `tests/helpers/obsidian-stub.cjs` holds only what the code under test imports. Tests build paths with `node:path` and never depend on line endings.

## Libraries (L0 chose the first block; the rest is proposed and confirmed per change)

Chosen in the `scaffold` change, all development dependencies:

| Need | Library | Why |
|---|---|---|
| Bundler | `esbuild` | One dependency, fast; the Obsidian sample plugin and Copilot Agents use it |
| Language | `typescript` `~6.0`, `strict` | typescript-eslint 8 supports `<6.1.0`; Dependabot ignores `>=6.1.0` until it supports the next line |
| Lint | `eslint` 10, `typescript-eslint` 8, `@eslint/js`, `globals`, `eslint-plugin-obsidianmd` (recommended config, type-checked) | Obsidian's own guideline rules next to the layer rules. `eslint-plugin-obsidianmd` does not declare ESLint 10 for three bundled plugins: `npm install` prints `ERESOLVE overriding peer dependency` warnings and `npm ls` exits non-zero; linting works |
| Obsidian types | `obsidian` (exact `1.16.0`), `minAppVersion` `1.15.1` | `obsidianmd/no-unsupported-api` reports any API newer than `minAppVersion` |
| Node types | `@types/node` `^24` | Build scripts and tests only; `types: []` keeps them out of `src/` |
| Tests | `node:test` | Built in; same as Copilot Agents |

Proposed for later changes:

| Need | Library | Why |
|---|---|---|
| Embeddings on device (desktop and mobile) | `@huggingface/transformers` (transformers.js), WASM backend, in a Web Worker | The common stack in Obsidian (Seeker, Similar Notes); runs ONNX models without native modules |
| Default model | `onnx-community/granite-embedding-97m-multilingual-r2-ONNX`, `onnx/model_quantized.onnx` (98 MB, 384 dims) | Apache-2.0, multilingual retrieval, small enough for phones (to verify) |
| Keyword search (BM25) | `minisearch` | MIT, small, used by Omnisearch and Seeker, serializable index |
| Vector search | none: flat `Float32Array`, cosine on normalized vectors | Fast enough for tens of thousands of sections; no WASM index needed in v1 |
| Fusion | none: reciprocal rank fusion in core | A few lines |
| MCP endpoint | `@modelcontextprotocol/sdk` (Streamable HTTP server transport) on Node `http` | Official TypeScript SDK |
| Logging | as Copilot Agents: one logger with named sources; desktop file sink with `rotating-file-stream` 3.2.x | Same behaviour and settings as the main plugin |
| API report | `@microsoft/api-extractor` | Fails CI on unplanned API changes |
| Glob matching for scope rules | `picomatch` | Small, no Node dependency in its browser build (to verify) |

## Data identity

A note is its vault path (with extension). A section is the path plus its heading path; line ranges are hints that `readSection` re-resolves. Internal chunk ids and vectors never leave `src/core/` and the index store.
