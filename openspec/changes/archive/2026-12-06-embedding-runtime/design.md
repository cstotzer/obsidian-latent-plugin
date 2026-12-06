# Design: embedding-runtime

## Context

See `proposal.md` (Why). Latent today (`scaffold`, `settings-and-logging`) has the settings store and tab, the logger with the mobile and desktop sinks, the layer lint of [ADR 0001](../../../docs/adr/0001-layers-and-node-only-in-the-desktop-adapter.md) and [ADR 0002](../../../docs/adr/0002-settings-and-logging-follow-copilot-agents.md), and a bundle test that proves `main.js` loads where only `obsidian` can be required. No file under `src/adapters/embedding/` exists; its lint block (`eslint.config.mjs`) allows `@huggingface/transformers` and, through the generic adapters block, also `obsidian` (known gap L-4), and the `src/main.ts` block allows transformers.js (L-5). `main.js` is 37 KB. `minAppVersion` is 1.15.1; `tsconfig.json` has `types: []` and `lib: ["ES2022", "DOM"]` (no `WebWorker` lib).

The cross-capability decisions of this change are in **[ADR 0003](../../../docs/adr/0003-model-files-come-only-through-requesturl.md) (accepted by Christoph on 2026-12-05)**: files only through `requestUrl`, upstream addresses in order, pinned checksums, IndexedDB, the worker never touches the network, and the layer rules for `obsidian`, transformers.js and ONNX Runtime. This file does not repeat them; below are the decisions inside this change.

### Accepted picks

Christoph, 2026-12-05, embedding-runtime BRIEF thread (23:14Z: "go" on all nine as recommended). Status of each: **Accepted**. Each was re-checked against the live packages and hosts on 2026-12-06; where a fact behind a pick no longer holds, the "Re-check" column says so. At gate P (embedding-runtime REVIEW thread) Christoph changed A4 (2026-12-05, 23:38Z) and accepted the decisions that follow from the re-checks (23:39Z, "go, accept everything").

| # | Pick | Re-check (2026-12-06) |
|---|---|---|
| A1 | L2 includes a basic download: `requestUrl` in 8 MB range chunks (whole file if the server ignores `Range`), SHA-256, cache. L3 keeps progress UI, resume, retry, offline import, mirror URL setting, model setting and switching, proxy hints, "delete the downloaded model"; L2 reports progress only to the log and the self-test notices | holds (D4) |
| A2 | `@huggingface/transformers` 4.3.2 exact; its `onnxruntime-web/webgpu` import aliased to `onnxruntime-web/wasm` (`ort-wasm-simd-threaded.wasm`, 14 MB) instead of the WebGPU bundle's asyncify `.wasm` (27 MB); single-threaded; no WebGPU | holds: 4.3.2 is `latest` (`npm view`); `dist/transformers.web.js` line 8493 imports `onnxruntime-web/webgpu`; transformers.js pins `onnxruntime-web` `1.31.0-dev.20260914-8d85527a0`, whose `ort-wasm-simd-threaded.wasm` is 14,264,838 bytes (asyncify: 27 MB) (D2, D3) |
| A3 | Every byte through `requestUrl` on the main thread; never Node `http`/`https` or worker `fetch`; transformers.js and ONNX Runtime never fetch; SHA-256 and size pinned in code; a mismatch deletes the file and fails clearly | holds (ADR 0003, D2, D4) |
| A4 | Hosts: **upstream only**, Hugging Face at commit `536a9f2…` for the model files and the `.wasm` from jsDelivr at the exact version; README states the network use. **Changed by Christoph on 2026-12-05, embedding-runtime gate P:** the original pick (a Latent GitHub release mirror first, upstream second, `scripts/mirror-assets.mjs` printing the `gh release create` command) is dropped: "I want Latent to be community driven - so hosting on my github isn't and ideal. And at least at my company huggingface is accessibel" | the npm registry serves only package tarballs (`registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-<v>.tgz`), not single files. The file CDN for npm packages is jsDelivr (`cdn.jsdelivr.net/npm/onnxruntime-web@<v>/dist/ort-wasm-simd-threaded.wasm`, 200, 14,264,838 bytes; it ignores `Range` and sends the whole file), which is also what transformers.js uses by default: jsDelivr is the `.wasm`'s host, accepted by Christoph on 2026-12-05 (D5). Hugging Face's `resolve/<sha>/…` answers large files with a 302 to `us.aws.cdn.hf.co` (Xet bridge), a second host a firewall may block (D4) |
| A5 | Cache: IndexedDB on every platform | holds (D6) |
| A6 | Default model `onnx-community/granite-embedding-97m-multilingual-r2-ONNX`, `onnx/model_quantized.onnx` (int8, 97,858,099 bytes) plus `tokenizer.json` (25,301,671 bytes); 384 dimensions; 512-token cap; fallback `Xenova/multilingual-e5-small`; go criteria: phone loads < 20 s, ≥ 5 sections/s at 256 tokens, no crash; DE/EN smoke test ≥ 8 of 10 in top 3 | holds: the Hugging Face API at commit `536a9f241cb3f02a9c5995a1e708c784bd274859` lists both sizes, LFS SHA-256 `704c1ebc…5022e22` and `51947676…829d1592a`, `library_name: transformers.js`, `license: apache-2.0`. Pooling is **CLS**, then normalize, no prompts: the upstream model's `modules.json` (Transformer → Pooling → Normalize), `1_Pooling/config.json` (`pooling_mode_cls_token: true`), `config_sentence_transformers.json` (`"prompts": {"query": "", "document": ""}`) and the model card ("granite-embedding-97m-multilingual-r2 uses CLS Pooling", then `normalize`). The research note's "no prefixes" holds. The card now says 60.3 on Multilingual MTEB Retrieval (the research quoted 59.6) |
| A7 | One Blob-URL worker, its code a second esbuild entry bundled as a string into `main.js`; lazy start, terminate on unload; crash or hang reported as an error | holds (D7, D8); the worker bundle needs target `es2020` (transformers.js uses BigInt literals) |
| A8 | Command "Latent: Test the embedding model", kept in releases; 10 query→note pairs from the dev vault (5 German, 5 English), shipped as a fixture | **partly no longer holds:** the dev vault `/Users/chrigu/Projects/data-engineering-wiki-latent` has no German notes (all 214 notes outside `.trash/` and `.obsidian/` are English; a scan for common German words found none). Accepted by Christoph on 2026-12-05: the 5 German queries target 5 German renderings of dev-vault sections written for the fixture (the vault is CC0-1.0, its README); Christoph reads them at VERIFY (D9) |
| A9 | Proposed ADR 0003; `src/adapters/embedding/` does not import `obsidian` (L-4, embedding half); transformers.js and `onnxruntime-web` banned everywhere except `src/adapters/embedding/`, including `src/main.ts` (L-5, transformers half); lint blocks, fixtures and test lines | holds; this design narrows "except `src/adapters/embedding/`" to "except `src/adapters/embedding/worker/`" (D1, accepted by Christoph on 2026-12-05); ADR 0003 accepted by Christoph on 2026-12-05 |

## Goals / Non-Goals

**Goals:**
- Real numbers for the go/no-go: load time, speed and retrieval quality of the default model in Obsidian on desktop and on a phone, from one command.
- One download path for desktop and mobile that works behind TLS-inspecting proxies and verifies every byte.
- A runtime that cannot download anything by itself and cannot freeze the editor.
- A `main.js` that still loads on a phone with only `obsidian`, and whose own module graph holds no runtime code.

**Non-Goals:**
- Retry, resume, a progress bar, offline import, a model setting (L3).
- A memory figure from inside WebAssembly: browsers do not expose it (`performance.memory` is Chromium-only and main-thread only). "No crash" is the phone criterion; desktop logs `performance.memory` where it exists.
- Making the fixture a quality benchmark; it is a smoke test that catches a broken pipeline (wrong pooling, wrong tokenizer, unnormalized vectors) and gross language failures.

## Decisions

D1 to D12 were accepted by Christoph on 2026-12-05 (embedding-runtime gate P, "go, accept everything"), D5 and D11 as changed by UPDATE-1 (no Latent mirror).

### D1. Ports and folders (Q1) — accepted by Christoph on 2026-12-05

| Where | What |
|---|---|
| `src/core/embedding/catalog.ts` | `ModelFile` (`id`, `path` in the upstream repo, `size`, `sha256`, `urls`: the ordered addresses, one per file in L2, so L3's mirror URL setting can add one in front), `ModelEntry` (`id`, `label`, `dimensions` 384, `maxTokens` 512, `pooling` `'cls'`, `normalize` true, `queryPrefix`/`passagePrefix` `''`, `files`), `RUNTIME_WASM` (a `ModelFile`), `DEFAULT_MODEL`, `CHUNK_SIZE` (8 MiB) |
| `src/core/embedding/model-files.ts` | `ensureModelFiles(entry, ports, log, onProgress)`: cache check, download from hosts in order, chunking, size and checksum, discard on failure (D4) |
| `src/core/embedding/self-test.ts`, `smoke-test.ts`, `self-test-fixture.ts`, `self-test-message.ts` | The self-test runner, scoring and go criteria, the fixed set, the notice texts (D9) |
| `src/core/ports/embedder.ts` | `Embedder`: `load(entry): Promise<LoadInfo>`, `embed(texts, { maxTokens? }): Promise<EmbedResult>` (`vectors: Float32Array[]`, `tokens: number[]`), `dispose(): void` |
| `src/core/ports/range-fetcher.ts` | `RangeFetcher.fetch(url, range?): Promise<RangeResponse>` (`status`, `body: ArrayBuffer`, `contentRange?` parsed, `host`) |
| `src/core/ports/model-file-store.ts` | `ModelFileStore`: `isComplete(file)`, `beginWrite(file)` → `{ append(chunk), commit(), abort() }`, `remove(file)`, `persist()` |
| `src/core/ports/sha256.ts` | `Sha256Factory`: `create()` → `{ update(bytes), hex() }` (incremental) |
| `src/adapters/obsidian/request-url-fetcher.ts` | `RangeFetcher` over `requestUrl` (D4) |
| `src/adapters/embedding/idb-model-store.ts` | `ModelFileStore` over IndexedDB, plus the read side the worker uses (D6) |
| `src/adapters/embedding/sha256.ts` | `Sha256Factory` over `@noble/hashes` (D4) |
| `src/adapters/embedding/protocol.ts` | The typed messages between host and worker (D8); no runtime imports |
| `src/adapters/embedding/worker-host.ts` | `WorkerEmbedder` implements `Embedder`: starts the worker from the source string, request ids, time limits, crash handling, log forwarding (D8) |
| `src/adapters/embedding/worker/index.ts` | The worker entry (second esbuild entry): message loop, transformers.js setup, the IndexedDB reads (D2) |
| `src/main.ts` | Wires the ports, creates `WorkerEmbedder` with the worker source (`__LATENT_EMBEDDING_WORKER__`, a build-time constant) and a `createWorker` factory, registers the command, disposes on unload |

- The download is core logic over three ports, so it is tested in `node:test` with fakes; `requestUrl` stays in `src/adapters/obsidian/` (ADR 0003). IndexedDB and SHA-256 are browser APIs, not Obsidian ones; they sit with the model cache in `src/adapters/embedding/` as `docs/architecture.md` already plans ("model cache").
- **Layer rule, narrowed:** `@huggingface/transformers` and `onnxruntime-web` are allowed only in `src/adapters/embedding/worker/`. The host and the store sit in the same adapter folder but on the main thread: if they imported transformers.js, esbuild would put the runtime into `main.js` and run its initialisation at plugin load. The lint and the bundle test (D7) make that impossible. This narrows pick A9 ("except `src/adapters/embedding/`"); it is in ADR 0003.
- `src/adapters/embedding/` (host and worker) does not import `obsidian` (ADR 0003): the worker cannot (Obsidian's module does not exist there), and the host needs nothing from it.
- Lint changes: a ban kind `onnxruntime` (`onnxruntime-web`, `onnxruntime-web/*`, `onnxruntime-common`, `onnxruntime-node`) added wherever `transformers` is banned; a ban `obsidianEmbedding` (message naming ADR 0003); the embedding block bans `obsidian`, `transformers`, `onnxruntime`; a new `src/adapters/embedding/worker/**` block allows `transformers` and `onnxruntime` and bans `obsidian`; the `src/main.ts` block adds `transformers` and `onnxruntime` (L-5). Fixtures: `import { Plugin } from 'obsidian';` and the transformers and onnxruntime imports become forbidden lines in `src/adapters/embedding/forbidden.ts`; the transformers import moves from `embedding/allowed.ts` to a new `src/adapters/embedding/worker/allowed.ts` (with an `onnxruntime-web` import); a new `worker/forbidden.ts` has `obsidian` and a Node import; `src/main.ts`'s fixture gets both runtime imports as forbidden lines.

### D2. How transformers.js gets its files (Q2) — accepted by Christoph on 2026-12-05

- **Model files: `customCache` over IndexedDB, plus a refusing `env.fetch`.** In the worker, before the first pipeline: `env.allowRemoteModels = false`; `env.allowLocalModels = true` with `env.localModelPath = 'latent-cache/'` (a non-URL prefix: transformers.js 4.3.2 throws "both local and remote models are disabled" when both are off, `src/utils/hub.js` `getModelFile`); `env.useBrowserCache = false`; `env.useFSCache = false` (unavailable anyway: the web build stubs `node:fs`); `env.useCustomCache = true` with `env.customCache = { match, put }`. `match(key)` maps the key (`latent-cache/<model id>/<path>`) to the catalog file, reads its chunks from IndexedDB and answers `new Response(new Blob(chunks))`; `put` does nothing (the host already wrote the verified file). `env.fetch` answers `404` for every request, so a file the cache does not hold fails as "file not found" (optional files, such as `generation_config.json`, are skipped by transformers.js on a 404). `globalThis.fetch` in the worker is also replaced by a function that rejects and posts a "blocked network call" log message with the target host (spec: the runtime never contacts the network). Checked in transformers.js 4.3.2 `src/utils/hub.js` `loadResourceFile`: the cache is asked first with the local path, then the local path is fetched through `env.fetch`.
- **Why not `env.fetch` alone:** it would work too, but `customCache` keeps one clear entry point that never looks like a network call; `env.fetch` remains the refusing fallback.
- **Why not `ArrayBuffer`s passed into the pipeline:** transformers.js 4.3.2 has no public API to construct a pipeline from buffers (tokenizer and config are loaded by name).
- **The `.wasm`: `wasmBinary`.** After importing transformers.js, the worker sets `env.backends.onnx.wasm.wasmBinary` to the `.wasm` bytes read from IndexedDB, **clears** `env.backends.onnx.wasm.wasmPaths` and sets `env.useWasmCache = false`, `numThreads = 1`, `proxy = false`. Reason: transformers.js sets `wasmPaths` at import to `cdn.jsdelivr.net/npm/onnxruntime-web@<v>/dist/…asyncify.{mjs,wasm}` (`src/backends/onnx.js`), and with `useWasmCache` on it fetches those URLs itself (`ensureWasmLoaded`). With `wasmBinary` set, no `mjs` path and one thread, ONNX Runtime's bundled build uses its embedded glue code and never fetches (checked in `ort.wasm.bundle.min.mjs`: the embedded factory is used when no `mjs` override is given and `wasmBinary` is set without threads). A Blob URL in `wasmPaths.wasm` is rejected: transformers.js skips Blob URLs in its cache step and ONNX Runtime would still need the `mjs` path logic; bytes are simpler.
- **Pooling and length:** `pipeline('feature-extraction', <model id>, { dtype: 'q8', device: 'wasm' })` (`q8` maps to `model_quantized.onnx`); each call passes `{ pooling: 'cls', normalize: true }`. The pipeline tokenizes with `truncation: true` but no `max_length`, and `tokenizer_config.json` says `model_max_length: 32768`, so after loading the worker sets `tokenizer.model_max_length` to the requested cap (512, or 256 for the benchmark). The opt-in real-model test (D11) checks that a long text gives the same vector as its first 512 tokens.
- `special_tokens_map.json` is not needed: transformers.js 4.3.2 loads `tokenizer.json` and `tokenizer_config.json` only (`src/tokenization_utils.js`). It is not in the catalog.

### D3. Build: alias, worker entry, what stays out of the bundle — carries out A2, A7; details accepted by Christoph on 2026-12-05

- `build.js` builds the worker first: entry `src/adapters/embedding/worker/index.ts`, `bundle`, `format: 'iife'`, `platform: 'browser'`, **no externals**, `target: 'es2020'` (BigInt literals in transformers.js and ONNX Runtime), minified in production, `alias: { 'onnxruntime-web/webgpu': 'onnxruntime-web/wasm' }`, `write: false`, a metafile. With `platform: 'browser'` the `import` condition resolves `onnxruntime-web/wasm` to `dist/ort.wasm.bundle.min.mjs` (73 KB, glue embedded). With no externals, any Node built-in reached from the worker fails the build: for this entry `platform: 'browser'` is a real guard.
- Then the main build as today, plus `define: { __LATENT_EMBEDDING_WORKER__: JSON.stringify(workerCode) }`; `src/main.ts` declares it (`declare const __LATENT_EMBEDDING_WORKER__: string;`) and is the only file that reads it; tests pass a source string instead. `buildOptions()` and a new `workerBuildOptions()` stay exported for the tests. Watch mode rebuilds both.
- **ONNX Runtime version in the bundle:** `onnxruntime-web@1.31.0-dev.20260914-8d85527a0` (transformers.js 4.3.2 pins it exactly). transformers.js also imports `onnxruntime-common` for its `Tensor` export; esbuild bundles whichever copy npm hoists (a second small copy next to the one inside the ORT bundle). That is harmless: ONNX Runtime checks feeds by shape, not by class (`InferenceSession.run` rejects only a feeds object that is itself a Tensor), and transformers.js recognises outputs with the ORT module's own `Tensor`.
- **`onnxruntime-node` and `sharp`:** install-time only. The web build replaces both with empty objects (`var onnx_node_default = {}`, `var sharp_default = {}` in `dist/transformers.web.js`, from its `ignore-modules` plugin), and esbuild's `platform: 'browser'` picks the `default` export condition (`./dist/transformers.web.js`), never `node`. They never reach the bundle; the bundle test checks the worker metafile has no input under `node_modules/onnxruntime-node/` or `node_modules/sharp/`. Their cost is install time and disk: `onnxruntime-node` 1.30.0 is about 300 MB unpacked and runs an install script; `sharp` pulls one prebuilt `@img/sharp-<os>-<arch>`. CI installs them three times (Windows, macOS, Linux). Task 1.1 records `npm ci`'s time before and after; no workaround is proposed (an `overrides` trick to replace them would be fragile and affect the opt-in Node test, D11).
- **Sizes:** `transformers.web.min.js` is 456 KB and `ort.wasm.bundle.min.mjs` 73 KB, so the worker bundle is estimated at about 0.55 MB minified, and `main.js` at about 0.6 MB (the worker as a JSON string plus `idb` and `@noble/hashes`). Task 3.3 records the real sizes.

### D4. Download details (Q3) — accepted by Christoph on 2026-12-05

- **Chunk size 8 MiB** (`CHUNK_SIZE`, one constant in core). `requestUrl` buffers each response whole and, on mobile, passes it across the native bridge (base64 in Capacitor), so a part stays small; 13 parts for the model.
- **Request:** `requestUrl({ url, method: 'GET', headers: { Range: 'bytes=<start>-<end>' }, throw: false })`. A `206` with a `Content-Range` whose start, end and total match the request and the pinned size is a part. A `200` to the first request is the whole file (jsDelivr does this). Anything else (another status, a total that differs from the pinned size, a body of the wrong length, a `200` for a later part) ends that host. `obsidian.d.ts` documents `requestUrl` as "similar to fetch … without any CORS restrictions" with `headers`, `throw` and an `arrayBuffer` body; it says nothing about proxies, redirects, `Range` or size limits. Hugging Face redirects: large (LFS) files answer `302` to `us.aws.cdn.hf.co`; small files answer `307` to a same-host `/api/resolve-cache/…` path (`curl -I`, 2026-12-06; Evidence). Whether `requestUrl` follows both, whether `Range` survives the `302`, and how large a body the mobile bridge takes are measured by the spike (manual checks 7.1 and "(human, mobile)"). `requestUrl` has no timeout; each part gets a 60 s limit (`Promise.race`), after which that host is abandoned (the request itself cannot be cancelled).
- **A failure ends the host, not the download.** No retry of the same host (L3). The core aborts the write (the store deletes what it staged), logs the host and reason at warn, and tries the next URL from byte 0. When all fail, it throws `ModelDownloadFailed` with every host's reason.
- **SHA-256 incrementally with `@noble/hashes`** (`sha256.create()`, `update(chunk)`, `digest()`): Web Crypto's `subtle.digest` needs the whole file in one buffer, so the phone would hold the assembled 98 MB plus the parts. Incrementally, the peak on the main thread is about two parts (16 MB) plus the bridge's copy, and each part goes to IndexedDB as soon as it is hashed. Hashing 98 MB in pure JS takes on the order of a second on desktop and a few seconds on a phone, in 8 MB steps between awaits, so the interface stays usable; the spike logs the time.
- **Size check** before the hash: the sum of parts equals the pinned size.
- **Storage persistence:** before the first download, `persist()` calls `navigator.storage.persist()` where it exists and logs the result (granted, denied, unsupported); nothing depends on it.
- **Progress:** debug line per part; info lines at start and end per file; the self-test shows a notice at the start (total size of the missing files) and at the end of the download (A1).

### D5. Hosts: upstream only — carries out A4 as changed by Christoph on 2026-12-05; accepted by Christoph on 2026-12-05

- **One address per file, its upstream source at an exact revision:** model files `https://huggingface.co/onnx-community/granite-embedding-97m-multilingual-r2-ONNX/resolve/536a9f241cb3f02a9c5995a1e708c784bd274859/<path>`; the runtime `https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/ort-wasm-simd-threaded.wasm` (A4 re-check). Hosts contacted: `huggingface.co`, `us.aws.cdn.hf.co` (redirect target of the large files, D4) and `cdn.jsdelivr.net`; the README and the proposal's network use name all three.
- **`urls` stays a list, and the core keeps "next address on failure".** In L2 each list has one entry, so a failure ends that file's download with its host and reason (spec "Every address fails"). L3's custom mirror URL setting puts a company's or community's own copy in front; the pinned sizes and checksums apply to every address, so a mirror or a TLS-inspecting proxy that swaps content is caught the same way. The unit tests of task 2.1 cover a two-address test catalog (the first fails, the second succeeds) and every address failing.
- **No Latent mirror** (Christoph, 2026-12-05, gate P): Latent is community-driven, so it does not rely on hosting owned by one maintainer, and Hugging Face is reachable in his company network (Scry installed from it after its TLS fix). The mirror script, the mirror tag and the BRAT check before the release are gone with it.
- **Why the BRAT concern disappeared, and what stays:** BRAT orders a repository's releases by a loose `semver.coerce` of the tag (`grabReleaseFromRepository` in `TfTHacker/obsidian42-brat`), so a non-plugin release with digits in its tag in the plugin repository (the planned `assets-granite-r2-v1` coerces to `2.0.0-v1`) would have been offered to BRAT users as the newest plugin version. This change creates no release. Any future release in this repository that is not a plugin release must avoid that (for example by living in another repository).
- **Licences:** the model is Apache-2.0 (Hugging Face card metadata; no LICENSE file in the ONNX repo), ONNX Runtime MIT (`package.json`). Latent does not redistribute either file; the README names each file's source and licence.

### D6. IndexedDB cache — carries out A5; details accepted by Christoph on 2026-12-05

- **Database `latent-model-cache`, version 1** (the format version; a later format raises it and its `upgrade` drops the old stores), with two object stores: `files` (key: the file's SHA-256 hex; value: `{ sha256, size, chunkCount, path, completedAt }`) and `chunks` (key: `[sha256, index]`; value: a `Blob` of up to 8 MiB). Keys by checksum make entries content-addressed: a new model or runtime version never collides with an old one, and two vaults share one copy.
- **Writes:** `beginWrite` deletes any chunks left under that key (an earlier interrupted download), `append` puts each part as `chunks[key, i]`, `commit` writes the `files` record only after the core's size and checksum checks passed, `abort` deletes the chunks. "Complete" means "has a `files` record and all its chunks". Two windows downloading the same file at once each write the same verified bytes; the second `commit` finds the record and does nothing.
- **Reads (worker):** `files[key]` then its chunks in order → `new Blob(chunks)`, which references the stored blobs without copying them into JS memory until transformers.js reads the body. A record with a missing chunk counts as not complete: it is removed and downloaded again.
- **Eviction:** browsers evict a whole origin's storage, not single records; the next `isComplete` is false and the files download again (spec). The spike checks that a phone keeps ~140 MB across an app restart.
- **Blob vs ArrayBuffer:** chunks are stored as `Blob` so Chromium keeps them on disk and the worker can assemble a file without holding it twice. If WebKit (iOS) refuses Blobs in IndexedDB in Obsidian's web view, the fallback is `ArrayBuffer` chunks (the store hides the difference); the "(human, mobile)" check shows which.
- **Library: `idb` 8.0.4** (Jake Archibald, ISC, no dependencies, about 1 KB): promise wrappers over the same API, used on both threads. Tests use `fake-indexeddb` (MIT) under `node:test`; core tests use a memory fake of `ModelFileStore`, so IndexedDB never reaches core.
- Not deleted in L2: entries whose checksum is no longer in the catalog stay until L3's "delete the downloaded model" (L3 scope, see "Findings").

### D7. Bundle guards — carries out A7; details accepted by Christoph on 2026-12-05

`tests/bundle.test.cjs` keeps its three checks for `main.js` and adds two:
- **Check 4 (worker):** the worker builds with no externals (so no Node built-in, `electron` or `obsidian` can be reached at all); its metafile has `onnxruntime-web/dist/ort.wasm.bundle.min.mjs` and no `ort.webgpu*`, `onnxruntime-node`, `sharp` input; its output contains no `require(` call.
- **Check 5 (main):** `main.js`'s metafile has no input under `node_modules/@huggingface/`, `node_modules/onnxruntime-*`; the worker source is present as the defined constant (its length is reported).
- Check 3 (the release `main.js` loads in a sandbox whose `require` knows only `obsidian`) must stay green: nothing at module top level touches `Worker`, `Blob`, `indexedDB` or `navigator`; the host creates the worker on the first `load`/`embed`.

### D8. Worker and protocol (Q4) — accepted by Christoph on 2026-12-05

- **Start:** `WorkerEmbedder` creates the worker lazily on the first `load()` or `embed()` through an injected `createWorker()`; in production `main.ts` passes `() => new Worker(URL.createObjectURL(new Blob([__LATENT_EMBEDDING_WORKER__], { type: 'text/javascript' })))` and revokes the URL after the worker started. A WebAssembly SIMD probe (`WebAssembly.validate` on a 30-byte SIMD module) runs in the worker before loading; without SIMD it fails with "this device's WebAssembly has no SIMD support" (spec).
- **Messages** (`protocol.ts`, every request has an `id`): host → worker `load { id, model, files }` (catalog entry and the checksums to read), `embed { id, text: string[], maxTokens }`, `dispose { id }`; worker → host `loaded { id, ms, dimensions }`, `embedded { id, vectors: ArrayBuffer[], tokens: number[], ms }` (vectors transferred, not copied), `failed { id, name, message }`, `log { level, message, details }`. The texts travel under the key `text`, which `redact.ts` treats as content, so an accidental log of a request is redacted.
- **Batch size 8** (the self-test's; callers may send other sizes; L5 decides its own). One request at a time inside the worker; the host queues.
- **Time limits:** load 180 s (the phone criterion is 20 s; the limit only catches a hang), each embed request 60 s. On a timeout the host terminates the worker, rejects every pending request with `EmbeddingTimeout`, logs a warning; the next request starts a new worker.
- **Crash:** `error` and `messageerror` events, or a worker that stops answering, reject all pending requests with `EmbeddingWorkerStopped` (reason from the event if any) and log an error; never an unhandled rejection (the host attaches handlers to every promise it creates).
- **Unload:** `dispose()` terminates the worker and rejects pending requests with `EmbeddingUnloaded`; `main.ts` calls it in `onunload`. There is no other cancellation in L2.
- **Logs from the worker** go through `log` messages and are written by the host to `forSource('embedding-model')`, so redaction applies.
- **Tests without a browser:** a fake `Worker` (`tests/helpers/fake-worker.cjs`: `postMessage` records, a `reply` helper, `crash()`, `terminate()` records) with the manual timers of `tests/helpers/fake-timers.cjs`; cases: lazy start, load, embed, ordering, crash, timeout, unload, restart after a crash, log forwarding. The worker's own setup (D2) is a function over an injected `env` object and store, tested with a plain object and `fake-indexeddb`; that it runs in a real Blob-URL worker with IndexedDB and WebAssembly is proven by the manual checks on desktop and the "(human, mobile)" check. **If a Blob-URL worker cannot open IndexedDB on iOS or Android**, the fallback is that the host reads the chunks and transfers them to the worker as `ArrayBuffer`s (transfer, not copy); the protocol's `load` would then carry the bytes.

### D9. Self-test (Q5) — accepted by Christoph on 2026-12-05

- **Command only**, id `test-embedding-model`, name "Test the embedding model" (Obsidian shows "Latent: Test the embedding model"), on all platforms. No settings group: L2 adds no setting, and ADR 0002's rule allows a group only for a capability that owns settings; L3's model group may add a "Test" button.
- **Steps:** (1) `ensureModelFiles` (notices at start with the total size and at the end); (2) `load` (timed); (3) benchmark: 32 texts of at least 256 tokens (pairs of fixture sections joined), `maxTokens` 256, 4 batches of 8; the first batch is reported as "cold", the other three as "warm"; sections per second = 24 / warm time; (4) smoke test; (5) result in the log (info) and a notice (summary and go criteria, spec); on failure, a notice naming the step and reason, details in the log at error. A run while one runs shows "A test of the embedding model is already running."
- **Fixed set** (`self-test-fixture.ts`, ids, texts): 20 sections, each one section of a dev-vault note shortened to at most ~200 words. The vault is the Data Engineering Wiki (CC0-1.0), so its text may ship. Pairs (query → expected section), accepted by Christoph on 2026-12-05 with A8; targets marked DE are German renderings of the named dev-vault sections, written for the fixture. Christoph reads the 5 German section texts and the 5 German queries at VERIFY (task 7.1 (f), human):

  | Id | Query | Expected section (note) |
  |---|---|---|
  | en-1 | How do I capture row-level changes from a database's transaction log? | Change Data Capture |
  | en-2 | Why should running the same pipeline twice give the same result? | Idempotence |
  | en-3 | bronze, silver and gold layers in a lakehouse | Medallion Architecture |
  | en-4 | store a large message payload outside the queue and pass only a reference | Claim Check Pattern |
  | en-5 | a distributed database can only guarantee two of consistency, availability and partition tolerance | CAP Theorem |
  | de-1 | Wie verteile ich eine große Tabelle auf mehrere Server? | Database Sharding (DE) |
  | de-2 | Hubs, Links und Satelliten im Data Warehouse | Data Vault Modeling (DE) |
  | de-3 | Redundanz in Tabellen mit Normalformen vermeiden | Normalization (DE) |
  | de-4 | Ereignisse laufend verarbeiten statt in nächtlichen Batches | Stream Data Processing (DE) |
  | de-5 | Vereinbarung zwischen Datenproduzent und Konsument über Schema und Qualität | Data Contract (DE) |

  Distractors (English, chosen to be close neighbours): Dimensional Modeling, Denormalization, Batch Data Processing, Delta Load, Full Load, Horizontal Scaling, Publisher-Subscriber Pattern, Event Sourcing Pattern, Lambda Architecture, Data Lake.
- **Scoring:** cosine similarity is the dot product (vectors are normalized; the self-test also reports the largest deviation of a vector's length from 1). For each query, the rank of its expected section among the 20; a hit is rank ≤ 3; pass is ≥ 8 hits. Logged per query as `{ id, rank }`, never texts.
- **Go criteria** (`smoke-test.ts`, pure): load < 20,000 ms, warm sections/s ≥ 5, hits ≥ 8. "No crash" is the run finishing at all. Desktop numbers are reported against the same criteria; the go/no-go is the maintainer's after VERIFY.
- **Platform** in the result: `ios`, `android`, `macos`, `windows`, `linux` from `Platform` (`main.ts` passes it), plus `navigator.hardwareConcurrency` and, on desktop, `performance.memory.usedJSHeapSize` of the main thread where present.
- **Fallback model:** not in the catalog (A6 Out); if the phone fails, the next step is a change that adds `Xenova/multilingual-e5-small` with its `query: `/`passage: ` prefixes and runs the same self-test.

### D10. ADR 0001 pointer — accepted by Christoph on 2026-12-05

ADR 0001 is Accepted and its decision is not edited. ADR 0003 is accepted (Christoph, 2026-12-05), so ADR 0001 gets one line under its bullet "`@huggingface/transformers` is used only in `src/adapters/embedding/`; …": "  - Which embedding files may import it (only `src/adapters/embedding/worker/`, also `onnxruntime-web`), and that `src/adapters/embedding/` does not import `obsidian`: see [0003](0003-model-files-come-only-through-requesturl.md)." Task 6.1 adds it.

### D11. Tests — accepted by Christoph on 2026-12-05

Under `node:test` with `tests/helpers/load-source.cjs` (new helpers: `fake-worker.cjs`, `memory-model-store.cjs`, `fake-range-fetcher.cjs`):
- catalog: pinned values; the `.wasm` entry's size and SHA-256 equal `node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm`'s and its jsDelivr URL names the installed version; every URL is `https`; every file has at least one address.
- download: hit (no fetch), miss, range response, whole-file response, a part of the wrong length; with a two-address test catalog, a 404 on the first address then success on the second and a checksum mismatch then success on the second; the default catalog's single address failing (the error names the file, host and reason); every address failing (error lists each); a part timing out, staging discarded, eviction (store empty → download again), log points.
- `request-url-fetcher`: `Range` header, `throw: false`, `Content-Range` parsing, host without query, with an `obsidian` stub that grows only by `requestUrl`.
- `idb-model-store` with `fake-indexeddb`: write, commit, `isComplete`, abort, interrupted write cleaned on the next `beginWrite`, missing chunk counts as incomplete, read side assembles in order.
- worker host with the fake worker (D8); worker setup with a plain `env` object (every flag of D2 set; `wasmPaths` cleared; `fetch` refused and logged).
- self-test with a fake `Embedder` and clock: scoring, go criteria, messages, "already running", failure per step, log points.
- lint fixtures and the bundle guards (D1, D7).
- each log point (D12) with the recording log: source, level, message, and that no detail holds text or vectors.
- **Opt-in real-model test** (`npm run test:model`, `tests-model/real-model.test.cjs`, not in CI): gets its files without any mirror: it downloads the four model files from Hugging Face at the pinned commit through the catalog's URLs (Node, dev only) into `.models/` (git-ignored), checks each against its pinned size and SHA-256 before use, or reuses them when present; skipped with a message when offline. It then runs transformers.js's Node build (`onnxruntime-node`, installed anyway) on them: 384 dimensions, unit length, CLS pooling (the vector equals the normalized first token of the raw output), the 512-token cut, and the smoke-test ranking with the real model. The hits and each query's rank are recorded in `tasks.md` as measured. A fixture section is changed only if it plainly does not answer its query (a fixture error), with the before and after ranks and the reason recorded; never to reach the threshold. The go/no-go stays Christoph's. Worth it: it validates the fixture and the pooling before anything runs on a phone, cheaply. It does not test the WebAssembly path; the self-test in Obsidian does.

### D12. Log points (source `embedding-model`) — accepted by Christoph on 2026-12-05

| Level | Message | Details | Where |
|---|---|---|---|
| info | Model file download started | `file`, `host`, `size` | core, per file and host |
| debug | Model file part downloaded | `file`, `part`, `of`, `ms` | core |
| info | Model file downloaded | `file`, `host`, `bytes`, `ms`, `hashMs` | core |
| warn | Model file download failed on a host | `file`, `host`, `status?`, `reason` | core |
| warn | Model file checksum mismatch | `file`, `host`, `expected`, `actual` | core |
| error | Model file could not be downloaded | `file`, `attempts: [{ host, reason }]` | core |
| debug / info | Model file cache hit / Model file cache miss | `file` | core |
| info | Model cache persistence | `persisted`: `granted` / `denied` / `unsupported` | adapter (store) |
| info | Embedding worker started / stopped | `reason` (stopped) | host |
| info | Embedding model loaded | `model`, `ms`, `dimensions` | host (from worker) |
| debug | Embedded a batch | `count`, `tokens`, `ms` | host |
| warn | Embedding request timed out | `kind`, `limitMs` | host |
| error | Embedding worker stopped unexpectedly | `reason` | host |
| warn | Blocked a network call from the embedding runtime | `host` | worker → host |
| info | Embedding self-test finished | `platform`, `downloaded`, `downloadMs`, `loadMs`, `coldBatchMs`, `warmBatchMs`, `msPerSection`, `sectionsPerSecond`, `smokeHits`, `ranks: [{ id, rank }]`, `maxNormDeviation`, `criteria` | core |
| error | Embedding self-test failed | `step`, `reason` | core |

Hosts are logged as hostnames only (no path, no query string: Hugging Face's redirect URLs carry signatures). Text never appears in a message or a detail; the only place texts travel is the worker request's `text` key (D8), which `redact.ts` replaces with its length if it is ever logged; vectors are never passed to the log.

### Libraries considered

| Need | Library (version to pin) | Decision | Reason |
|---|---|---|---|
| Embedding runtime | `@huggingface/transformers` `4.3.2` (exact) | chosen (A2) | The common stack in Obsidian plugins; runs ONNX models in WebAssembly; tokenizer and pooling included |
| ONNX runtime | `onnxruntime-web` `1.31.0-dev.20260914-8d85527a0` (through transformers.js, exact) | chosen, through the alias | No second copy: the alias picks the WASM-only build of the same package |
| Incremental SHA-256 | `@noble/hashes` `2.4.0` (exact, MIT, no dependencies, audited) | chosen | Web Crypto has no incremental digest; holding the assembled file to hash it doubles the phone's peak |
| SHA-256 | Web Crypto `subtle.digest` | rejected | Needs the whole file in one buffer (D4) |
| IndexedDB | `idb` `8.0.4` (exact, ISC) | chosen | Tiny, maintained promise wrapper; plain IndexedDB would mean hand-written request/transaction promises on two threads |
| IndexedDB in tests | `fake-indexeddb` (exact, dev only, MIT) | chosen | The standard in-memory IndexedDB for Node tests |
| Runtime without transformers.js | `onnxruntime-web` + `@huggingface/tokenizers` | rejected | Re-implements loading, tokenization, pooling and the dtype mapping that transformers.js already ships; more code to keep in step |
| Download in the worker | `fetch` | rejected | ADR 0003: CORS, not Obsidian's network path |
| Download on desktop | Node `https` | rejected | ADR 0003: own CA list fails behind TLS inspection; no mobile |
| Cache location | plugin folder or OS cache folder | rejected | ADR 0003: synced with the vault, or Node-only |
| `.wasm` delivery | inlined into `main.js` | rejected | ADR 0003: 14 MB on every load |

### Evidence

| Claim | Source (checked 2026-12-06) |
|---|---|
| transformers.js 4.3.2 is current; depends on `onnxruntime-web@1.31.0-dev.20260914-8d85527a0`, `onnxruntime-node@1.30.0`, `sharp@^0.35.4` | `npm view @huggingface/transformers` |
| Web build imports `onnxruntime-web/webgpu` and `onnxruntime-common`; stubs `node:fs`, `node:path`, `node:url`, `sharp`, `onnxruntime-node` | `npm pack`, `dist/transformers.web.js` |
| `allowRemoteModels`, `useBrowserCache`, `useFSCache`, `useCustomCache`/`customCache`, `useWasmCache`, `fetch` in `env`; both local and remote off throws | `src/env.js`, `src/utils/hub.js` |
| transformers.js sets `wasmPaths` to jsDelivr at import and fetches them when `useWasmCache` is on | `src/backends/onnx.js` |
| `onnxruntime-web/wasm` → `dist/ort.wasm.bundle.min.mjs` (import condition); `.wasm` 14,264,838 bytes, SHA-256 `06ba0577…46df9e3`; asyncify 27 MB | `npm pack onnxruntime-web@1.31.0-dev.20260914-8d85527a0`, `shasum -a 256` |
| Embedded ORT glue used with `wasmBinary` and one thread | `dist/ort.wasm.bundle.min.mjs` (minified source read) |
| Model files, sizes, SHA-256, licence, commit | `huggingface.co/api/models/onnx-community/granite-embedding-97m-multilingual-r2-ONNX` and `/tree/main?recursive=1` |
| CLS pooling, normalize, no prompts | `ibm-granite/granite-embedding-97m-multilingual-r2`: `modules.json`, `1_Pooling/config.json`, `config_sentence_transformers.json`; model card |
| HF `resolve` at the pinned commit: large LFS files → `302` to `us.aws.cdn.hf.co` (`accept-ranges: bytes`, 206 on a range); small files → `307` to a same-host `/api/resolve-cache/…` path; jsDelivr and unpkg ignore `Range` for the `.wasm` (200, full body); npm registry serves only tarballs | `curl -I`, `curl -r 0-1023` (re-checked 2026-12-06) |
| BRAT orders releases by a loose `semver.coerce` of the tag (`assets-granite-r2-v1` → `2.0.0-v1`) | `grabReleaseFromRepository` in `TfTHacker/obsidian42-brat` (gate P review) |
| `requestUrl` API (headers, `throw`, `arrayBuffer`; nothing on proxies, ranges, sizes) | `node_modules/obsidian/obsidian.d.ts` (1.16.0) |
| The dev vault has no German notes; it is CC0-1.0 | scan of `/Users/chrigu/Projects/data-engineering-wiki-latent`; its `README.md` (re-checked 2026-12-06) |

### Coverage: scenarios no automated test covers

| Spec scenario | Why no automated test | How it is checked |
|---|---|---|
| "Download behind a TLS-inspecting company proxy" | Needs a company network with TLS inspection | (human), after the merge: Christoph runs the self-test on his company machine behind its proxy and records the host that served each file and the result (`tasks.md`, Workflow follow-up) |
| "Mobile" (the cache survives an app restart) | Needs a phone and an app restart | "(human, mobile)" check in `tasks.md`, Workflow follow-up |
| UI responsiveness ("Embeddings are computed in the background") | Needs a running Obsidian | Manual check 7.1 (d) |
| The Blob-URL worker with IndexedDB and WebAssembly ("First request", "Second use of the model", "The device cannot run the runtime") | Node has no Blob-URL Web Worker with IndexedDB and WebAssembly; the unit tests cover the host and the worker setup with fakes (D8, D11) | Manual check 7.1 on desktop; "(human, mobile)" on a phone |

## Risks / Trade-offs

- [The phone runs out of memory: the 98 MB model is read into JS, copied into the WebAssembly heap, and the 25 MB `tokenizer.json` is parsed into JS objects (often several times its size)] → this is what the spike measures; "no crash" is a go criterion; the fallback model is smaller in tokenizer terms; Blob-backed chunks avoid an extra copy on read (D6).
- [WebAssembly SIMD is missing on older iOS (before 16.4)] → the SIMD probe fails clearly (D8); ONNX Runtime 1.31 ships no non-SIMD build.
- [`Range` dropped on a redirect, or the mobile bridge rejects 8 MB] → whole-file `200` is accepted; a failing host falls back; the spike records it; the chunk size is one constant.
- [WebKit refuses Blobs in IndexedDB, or a Blob-URL worker cannot open IndexedDB on a phone] → `ArrayBuffer` chunks; host-side reads with transfer (D6, D8).
- [A company firewall blocks `huggingface.co`, `us.aws.cdn.hf.co` or `cdn.jsdelivr.net`] → the download fails with each host and reason in the log and the notice; L3 adds the custom mirror URL setting and offline import; the human check behind Christoph's company proxy records how it behaves there (Coverage).
- [`onnxruntime-node` and `sharp` slow CI installs] → measured in task 1.1; accepted unless it is large; then a follow-up (see "Findings").
- [A `transformers.js` or ONNX Runtime update changes the `.wasm`] → the catalog test fails until the catalog's `.wasm` entry is updated (AGENTS.md pitfall).
- [Dev dependency of an exact pre-release ORT build] → pinned by transformers.js; recorded; the catalog test ties the pin to the installed file.
- [Pure-JS hashing blocks the main thread for a moment on a phone] → 8 MB steps between awaits; logged as `hashMs`.

## Migration Plan

No stored data changes. A user who updates gets the command; nothing is downloaded until they run it. Rollback: remove the version; the IndexedDB database stays on the device until L3 can delete it (harmless, outside the vault).

## Findings for later changes

None of these is left as an open gap in this change; each has a place:
- **Stale cache entries** (checksums no longer in the catalog) are not deleted in L2 → `model-download` (L3), with "delete the downloaded model".
- **Second upstream host for the model** (Hugging Face redirects to `*.cdn.hf.co`, a host a firewall may block separately) → L3's proxy hints should name both hosts.
- **CI install cost of `onnxruntime-node` and `sharp`** → measured in task 1.1; if CI time grows notably, a `chore` change to cache or skip their install scripts in CI (outside `.github/workflows/*` edits, which this change must not make).
- **The dev vault has no German notes** (A8 re-check) → German test notes in the dev vault are planned in the brief of the index change L5 (`vault-index`), recorded in the PM roadmap; no gap is left open here.
