# Architecture

How Latent is built. Parts marked **exists** are in the repo; the rest is the **target**, and each change that builds a part replaces "target" with what exists and updates this file in the same change. Why it is built this way is in `adr/`.

Today (`scaffold`, `settings-and-logging` and `embedding-runtime`): the build, the lint rules, the tests and the CI setup, the settings store and tab (`plugin-settings`), the diagnostic log (`diagnostics-logging`) and the embedding runtime (`embedding-model`: pinned model files, download and cache, the embedding worker, the self-test command). No index code yet.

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
  D[model files<br/>requestUrl + SHA-256<br/>IndexedDB] --> W
```

## Layers (the rules exist; the folders appear with the changes that need them)

Hexagonal, like Copilot Agents (its ADR 0011). **Exists:** ESLint enforces the import rules per folder from the `scaffold` change on, [ADR 0001](adr/0001-layers-and-node-only-in-the-desktop-adapter.md) (and [ADR 0002](adr/0002-settings-and-logging-follow-copilot-agents.md) for the desktop adapter): one block per folder in `eslint.config.mjs`, the local rule `eslint-rules/folder-boundaries.mjs` (relative imports resolved against the importing file) and package bans through `@typescript-eslint/no-restricted-imports`. `tests/architecture-rules.test.cjs` proves every rule on fixtures under `tests/fixtures/architecture/`, which mirror every folder below. A new folder under `src/` gets a lint block and a fixture in the change that adds it; the build, the tests and `main.ts` are in the next sections.

| Folder | Holds | May import |
|---|---|---|
| `src/core/` | Domain: scope rules, chunking, ranking and fusion, filters, index model, sync logic, settings sections, ports. **Exists:** `events/`, `settings/`, `diagnostics/`, `ports/`, `embedding/` | nothing outside `src/core/` (no Obsidian, no Node, no transformers.js, no ONNX Runtime) |
| `src/adapters/obsidian/` | Vault, metadata cache, `requestUrl`, plugin data, events. **Exists:** `settings-storage.ts`, `vault-log-sink.ts`, `copy-log.ts`, `request-url-fetcher.ts` | `obsidian`, `src/core/` |
| `src/adapters/embedding/` | **Exists:** the worker host (`worker-host.ts`, `protocol.ts`), the model cache (`idb-model-store.ts`), the incremental SHA-256 (`sha256.ts`) and, in `worker/`, the worker itself (`index.ts`, `setup.ts`). Main thread and worker; **no `obsidian`** ([ADR 0003](adr/0003-model-files-come-only-through-requesturl.md)) | `idb`, `@noble/hashes`, `src/core/`; `@huggingface/transformers` and `onnxruntime-web` **only in `worker/`** ([ADR 0003](adr/0003-model-files-come-only-through-requesturl.md), narrowing [ADR 0001](adr/0001-layers-and-node-only-in-the-desktop-adapter.md)) |
| `src/adapters/desktop/` | MCP HTTP server, file log sink, other Node/Electron code; loaded only behind `Platform.isDesktopApp`; does not import `obsidian` ([ADR 0002](adr/0002-settings-and-logging-follow-copilot-agents.md)). **Exists:** `index.ts` (the one module `main.ts` loads), `file-log-sink.ts`, `log-paths.ts`, `shell.ts` | Node built-ins, `electron`, `rotating-file-stream`, `@modelcontextprotocol/sdk`, `src/core/` |
| `src/api/` | The public API object (`api.v1`), envelopes, errors, events; maps core results to the contract types | `src/core/`, `packages/obsidian-latent` types |
| `src/ui/` | Settings tab, query view, status bar. **Exists:** `settings/` (`settings-tab.ts`, `context.ts`, `diagnostics-group.ts`) | `obsidian`, `src/api/` (the query view uses only the public API), `src/core/` |
| `src/main.ts` | Wiring. **Exists:** logger, store, diagnostics service, settings tab, the embedding model's ports, host and command | everything, except static imports of Node built-ins, `electron`, `@huggingface/transformers` and `onnxruntime-web` (the desktop adapter is loaded lazily; the runtime reaches `main.js` only as the worker's source text) |
| `packages/obsidian-latent/` | The npm types package: contract types, `getAPI`, `whenReady`, `isLatentError`, the fake (`createFakeLatent`) and the conformance suite | nothing from `src/` |

Which folders exist today: `src/core/`, `src/adapters/obsidian/`, `src/adapters/desktop/`, `src/adapters/embedding/` (with `worker/`), `src/ui/settings/`, `src/main.ts` and `packages/obsidian-latent/src/index.ts` (private skeleton, no exports; an npm workspace, so one `package-lock.json` covers both). The other `src/` folder (`src/api/`) gets no placeholder: the lint blocks match by glob and apply as soon as a file appears.

`@huggingface/transformers` and `onnxruntime-web` (also `onnxruntime-common`, `onnxruntime-node`, and their subpaths) are banned everywhere except `src/adapters/embedding/worker/` (ESLint kinds `transformers` and `onnxruntime`); `src/adapters/embedding/` bans `obsidian` (message naming ADR 0003). Node built-ins (every name in `node:module`'s `builtinModules`, with and without `node:`) and `electron` are loaded only in `src/adapters/desktop/`, lazily behind `Platform.isDesktopApp` (the Electron app; `Platform.isDesktop` is the UI mode, not the runtime). `no-console` is an error in `src/` and `packages/`, except in `src/core/diagnostics/console-sink.ts`. `no-restricted-globals` bans the Node globals `process`, `Buffer`, `global`, `__dirname`, `__filename` and `setImmediate` in `src/` outside `src/adapters/desktop/`.

## Build

`build.js` first builds the embedding worker (see "Embedding runtime" below), then bundles `src/main.ts` with esbuild to `dist/main.js`: format `cjs` (Obsidian loads `main.js` as CommonJS everywhere), `platform: 'browser'`, target `es2018`, a metafile for the tests. `obsidian`, `electron`, `@codemirror/*`, `@lezer/*` and every Node built-in are external: Obsidian provides the first four, and the built-ins stay external so a desktop-only adapter can load them lazily. `npm run build:release` minifies and writes no source map; `npm run build` and `npm run dev` keep an inline source map and copy into the local dev vault (`copy-to-obsidian.sh`, git-ignored, from `copy-to-obsidian.sh.sample`).

`platform: 'browser'` is the target environment, **not** a guard: with every built-in external, esbuild never rejects one. The mobile-safe bundle rests on three guards: lint (the folder rules, package bans and `no-restricted-globals`), `tsconfig.json`'s `types: []` for plugin code (the desktop files start with `/// <reference types="node" />`, which brings Node's types into the whole type program, so lint is the guard for Node globals in shared code) and `tests/bundle.test.cjs`, which builds in memory and checks three things: (1) static reach from `src/main.ts` finds no Node built-in or `electron`, and every edge into `src/adapters/desktop/` is a dynamic import from `src/main.ts`; (2) only `src/adapters/desktop/` and packages reached only from it import them; (3) the release bundle loads in a `node:vm` sandbox whose `require` knows only `obsidian`, as on a phone. The desktop adapter and the ESM build of `rotating-file-stream` are wrapped by esbuild in `__esm` init wrappers, so their `require()` calls run only when `main.ts` imports the adapter. `rotating-file-stream`'s MIT notice is a banner in `build.js`. The worker is a second entry (`workerBuildOptions()`: `src/adapters/embedding/worker/index.ts`, `iife`, `platform: 'browser'`, target `es2020` for BigInt literals, **no externals** so any Node built-in or `obsidian` reached from it fails the build, a wrapper function whose parameters shadow the Node globals (`WORKER_HIDDEN_GLOBALS`: Obsidian desktop starts workers with Node integration, and transformers.js would otherwise take its Node path), alias `onnxruntime-web/webgpu` to `onnxruntime-web/wasm` so ONNX Runtime's WebAssembly-only build (`ort.wasm.bundle.min.mjs`, a 14 MB `.wasm` instead of 27 MB) is the one bundled); `buildAll()` builds it in memory first and `main.js` gets its code as the define `__LATENT_EMBEDDING_WORKER__` (`src/main.ts` is the only file that reads it). Two more checks in `tests/bundle.test.cjs`: (4) the worker bundle runs inside that wrapper (code in it sees none of the Node globals in a `node:vm` context that has them), holds `ort.wasm.bundle.min.mjs` and `transformers.web.js`, no WebGPU build, `onnxruntime-node` or `sharp`, and no `require(` call; (5) `main.js`'s own module graph holds nothing under `@huggingface/` or `onnxruntime-*`, and the worker source is a string in it. In `--watch` mode a rebuilt worker restarts the `main.js` context. The last check on a phone is by hand ("(human, mobile)") with a BRAT pre-release.

## Settings

**Exists** (`plugin-settings`, [ADR 0002](adr/0002-settings-and-logging-follow-copilot-agents.md)). Settings live in `data.json` behind the `SettingsStorage` port (`src/core/ports/settings-storage.ts`; `ObsidianSettingsStorage` reads the file itself so invalid JSON rejects, and saves with `saveData`). `SettingsStore` (`src/core/settings/store.ts`) holds one live value per section and sends typed change events when a save is requested; a save reads the data again and writes the section's keys on top, so unknown keys stay, and saves run one after another. A **section** (`src/core/settings/section.ts`) is the part of the data one capability owns: `keys`, `read` (each field falls back on its own and `fellBack` names the fields that did) and `write`; sections never share a key. One `settingsVersion` (`src/core/settings/migrations.ts`, now 1, no steps; a missing or invalid version counts as 1) with forward migrations run in memory on load; data from a newer version or data that cannot be read is never written over, and the session says so with a notice (`issue-message.ts`) and a row at the top of the tab.

The **tab** (`src/ui/settings/settings-tab.ts`) uses Obsidian's declarative API (`getSettingDefinitions()`): one group per capability, ordered by core's `orderTabGroups()` (`src/core/settings/tab-groups.ts`: `order`, then `id`). A group module (`src/ui/settings/<capability>-group.ts`) exports `info` and `definitions(context)`; `getControlValue` and `setControlValue` go through the section that owns a control's key, so the store stays the only writer. Rows for one platform use `visible`, which also removes them from the settings search. `SettingsContext` (`context.ts`) is all a group may use: platform, a notice function and the actions behind its buttons. A new capability adds a section and a group and one line each in `main.ts`.

## Logging

**Exists** (`diagnostics-logging`, [ADR 0002](adr/0002-settings-and-logging-follow-copilot-agents.md)). Code logs through `logger.forSource('<capability>')` (`src/core/diagnostics/logger.ts`): filtering by level, formatting (`format.ts`) and redaction (`redact.ts`: tokens and credentials by key and by text pattern, registered secrets, and the values under note-content keys at every depth) happen before any sink sees a line. Until the first sink is attached, records wait in a startup buffer. Sinks implement the `LogSink` port: the console sink (core; errors and warnings, everything when the file cannot be written), the **desktop** rotating file (`src/adapters/desktop/file-log-sink.ts`, `rotating-file-stream` 3.2.10 in classical mode, 5 MB × 3, default in the OS log folder as `<vault>-<id>.log`, `log-paths.ts`) and the **mobile** file (`src/adapters/obsidian/vault-log-sink.ts`, `<plugin folder>/logs/latent.log`, 1 MB × 1, appended through the vault adapter at most once a second). `DiagnosticsService` (`service.ts`) applies the settings live (level at once, path one second after the last change), opens the platform's sink (possibly asynchronously), reports a file that cannot be written once and falls back to the console. `main.ts` loads the desktop adapter lazily behind `Platform.isDesktopApp` and passes it the plugin id, the vault name and the vault base path; the adapter reads the machine's platform, environment and home folder itself.

## Embedding runtime

**Exists** (`embedding-model`, [ADR 0003](adr/0003-model-files-come-only-through-requesturl.md)). Latent embeds on the device; nothing is downloaded or started until the command "Latent: Test the embedding model" (`test-embedding-model`, `main.ts`) runs.

- **Catalog** (`src/core/embedding/catalog.ts`): every file by exact size, SHA-256 and ordered list of addresses (one each: Hugging Face at commit `536a9f2…` for `onnx/model_quantized.onnx`, `tokenizer.json`, `tokenizer_config.json`, `config.json` of `onnx-community/granite-embedding-97m-multilingual-r2-ONNX`; jsDelivr at the exact ONNX Runtime version for the `.wasm`), `DEFAULT_MODEL` (384 dimensions, 512 tokens, CLS pooling, normalized, no prefixes), `RUNTIME_WASM`, `CHUNK_SIZE` (8 MiB). `tests/embedding-catalog.test.cjs` ties `RUNTIME_WASM` to the installed `onnxruntime-web`'s `.wasm`.
- **Download** (`src/core/embedding/model-files.ts`, `ensureModelFiles`): core logic over three ports (`range-fetcher.ts`, `model-file-store.ts`, `sha256.ts` in `src/core/ports/`). A cached file is not fetched; a missing one is requested in 8 MiB ranges from its addresses in order (`206` with a matching `Content-Range`, or a whole-file `200` to the first request), hashed incrementally, size- and checksum-checked and committed only then. An address that fails (status, network error, a part over 60 s, wrong length, checksum mismatch) is abandoned and its staged data discarded; no retry of the same address; all failing gives `ModelDownloadFailed` with every host and reason. Every byte goes through `RequestUrlFetcher` (`src/adapters/obsidian/request-url-fetcher.ts`, Obsidian's `requestUrl`: OS proxy and certificate store, no CORS). Hosts contacted: `huggingface.co`, its redirect target `us.aws.cdn.hf.co` and `cdn.jsdelivr.net`.
- **Cache** (`src/adapters/embedding/idb-model-store.ts`): IndexedDB `latent-model-cache` v1, stores `files` (key: SHA-256) and `chunks` (key `[sha256, index]`, Blob values). A file is complete only with its record and all chunks; an interrupted write is cleaned by the next `beginWrite`; a record with a missing chunk is removed. The same class has the read side the worker uses (`read(sha256)` returns one Blob over the chunks). Outside the vault and the plugin folder; one copy per device.
- **Worker host** (`src/adapters/embedding/worker-host.ts`, `WorkerEmbedder` implements the `Embedder` port): creates the worker lazily through `createWorker` (`main.ts`: a Blob URL over `__LATENT_EMBEDDING_WORKER__`), one request at a time, typed messages in `protocol.ts` (the texts travel under the key `text`, which log redaction treats as content), limits of 180 s for a load and 60 s for a batch, crash and timeout end every pending request with a named error (`src/core/embedding/errors.ts`) and the next request starts a new worker, `dispose()` on unload. Worker log lines are written by the host to the `embedding-model` source.
- **Worker** (`src/adapters/embedding/worker/index.ts`, setup in `setup.ts`): the only place transformers.js and ONNX Runtime are imported. `configureRuntime` turns off remote models, the browser and file caches and the `.wasm` cache, serves model files from IndexedDB through `env.customCache` (keys `latent-cache/<model id>/<path>`), answers `env.fetch` with 404 and replaces the global `fetch` with a function that rejects and logs "Blocked a network call from the embedding runtime"; `provideWasm` passes the `.wasm` as `wasmBinary`, clears `wasmPaths`, one thread, no proxy; a SIMD probe fails with a clear message; the pipeline is `feature-extraction` with `dtype: 'q8'`, `device: 'wasm'`, CLS pooling and normalize; the token cap is set per request (`setTokenCap`: transformers.js 4.3.2's `model_max_length` is a read-only getter over `_tokenizerConfig`).
- **Self-test** (`src/core/embedding/self-test.ts` and friends): downloads what is missing (notices at start and end), loads, times 4 batches of 8 texts at 256 tokens (the first cold, three warm), embeds the fixed 20 sections and 10 queries (`self-test-fixture.ts`, 5 German and 5 English, CC0) and ranks by dot product (`smoke-test.ts`), then logs one line and shows a notice with the go criteria (load under 20 s, at least 5 sections/s, at least 8 of 10 in the top 3). One run at a time.
- **Opt-in real-model test** (`npm run test:model`, `tests-model/real-model.test.cjs`, not in CI): the pinned files from Hugging Face into `.models/` (git-ignored), transformers.js's Node build on them: dimensions, unit length, CLS pooling, the 512-token cut and the smoke-test ranking.

## Tests

`node --test tests/` (`npm test`), also in CI on Windows, macOS and Linux. `tests/helpers/load-source.cjs` transpiles a `src/` file with TypeScript to CommonJS, resolves relative imports to `src/` and takes modules named in `mocks` (for example `obsidian`) from the mocks; `tests/helpers/obsidian-stub.cjs` holds only what the code under test imports. Tests build paths with `node:path` and never depend on line endings. `tests/helpers/` also holds an in-memory Obsidian `DataAdapter` (`memory-adapter.cjs`), a recording `Log` (`recording-log.cjs`), a recording `Setting` for `render` rows (`setting-stub.cjs`), a real settings store on memory (`settings-store.cjs`) and manual timers (`fake-timers.cjs`); the obsidian stub has `Plugin`, `PluginSettingTab`, `Notice`, `Platform` and a recording `requestUrl`. For the embedding runtime: `fake-range-fetcher.cjs`, `memory-model-store.cjs` and `fake-worker.cjs`, and `fake-indexeddb` for the IndexedDB store and the worker setup. `npm run test:model` runs `tests-model/` (needs the model files, downloaded once into `.models/`).

## Libraries (L0 chose the first block; the rest is proposed and confirmed per change)

Chosen in the `scaffold` change, all development dependencies (and in `settings-and-logging`, below, one runtime dependency):

| Need | Library | Why |
|---|---|---|
| Bundler | `esbuild` | One dependency, fast; the Obsidian sample plugin and Copilot Agents use it |
| Language | `typescript` `~6.0`, `strict` | typescript-eslint 8 supports `<6.1.0`; Dependabot ignores `>=6.1.0` until it supports the next line |
| Lint | `eslint` 10, `typescript-eslint` 8, `@eslint/js`, `globals`, `eslint-plugin-obsidianmd` (recommended config, type-checked) | Obsidian's own guideline rules next to the layer rules. `eslint-plugin-obsidianmd` does not declare ESLint 10 for three bundled plugins: `npm install` prints `ERESOLVE overriding peer dependency` warnings and `npm ls` exits non-zero; linting works |
| Obsidian types | `obsidian` (exact `1.16.0`), `minAppVersion` `1.15.1` | `obsidianmd/no-unsupported-api` reports any API newer than `minAppVersion` |
| Node types | `@types/node` `^24` | Build scripts and tests only; `types: []` keeps them out of `src/` |
| Tests | `node:test` | Built in; same as Copilot Agents |

Chosen in `settings-and-logging` (runtime dependency, bundled):

| Need | Library | Why |
|---|---|---|
| Desktop log file with rotation | `rotating-file-stream` `3.2.10` (exact) | As Copilot Agents. 3.2.x needs Node ≥ 14; 4.x needs Node ≥ 22, newer than older Obsidian installers. Classical mode (`rotate: 3`) only: its `maxFiles` mode with an absolute path writes rotated files under the process's working directory |

Chosen in `embedding-runtime` (runtime dependencies, exact versions; ONNX Runtime comes through transformers.js):

| Need | Library | Why |
|---|---|---|
| Embeddings on device (desktop and mobile) | `@huggingface/transformers` `4.3.2` | The common stack in Obsidian (Seeker, Similar Notes); runs ONNX models in WebAssembly without native modules; tokenizer and pooling included. Only in `src/adapters/embedding/worker/` |
| ONNX Runtime | `onnxruntime-web` `1.31.0-dev.20260914-8d85527a0` (pinned by transformers.js; the build aliases its WebGPU import to the WebAssembly-only build) | No second copy; single-threaded, no WebGPU. `onnxruntime-node` and `sharp` install with transformers.js but never reach a bundle |
| Default model | `onnx-community/granite-embedding-97m-multilingual-r2-ONNX` at commit `536a9f2…`, `onnx/model_quantized.onnx` (int8, 97,858,099 bytes) with `tokenizer.json` (25,301,671 bytes), `tokenizer_config.json` and `config.json`; 384 dimensions, 512-token cap | Apache-2.0, multilingual retrieval; fetched once per device, not shipped |
| Incremental SHA-256 | `@noble/hashes` `2.4.0` | Web Crypto has no incremental digest; holding the assembled file to hash it doubles the phone's peak |
| IndexedDB | `idb` `8.0.4` | A tiny promise wrapper used on both threads |
| IndexedDB in tests | `fake-indexeddb` (dev) | In-memory IndexedDB for `node:test` |

Proposed for later changes:

| Need | Library | Why |
|---|---|---|
| Keyword search (BM25) | `minisearch` | MIT, small, used by Omnisearch and Seeker, serializable index |
| Vector search | none: flat `Float32Array`, cosine on normalized vectors | Fast enough for tens of thousands of sections; no WASM index needed in v1 |
| Fusion | none: reciprocal rank fusion in core | A few lines |
| MCP endpoint | `@modelcontextprotocol/sdk` (Streamable HTTP server transport) on Node `http` | Official TypeScript SDK |
| API report | `@microsoft/api-extractor` | Fails CI on unplanned API changes |
| Glob matching for scope rules | `picomatch` | Small, no Node dependency in its browser build (to verify) |

## Data identity

A note is its vault path (with extension). A section is the path plus its heading path; line ranges are hints that `readSection` re-resolves. Internal chunk ids and vectors never leave `src/core/` and the index store.
