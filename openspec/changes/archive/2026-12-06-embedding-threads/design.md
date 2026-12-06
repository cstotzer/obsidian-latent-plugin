# Design: embedding-threads

## Context

The embedding worker (`src/adapters/embedding/worker/`, archived change `2026-12-06-embedding-runtime`, design D2, D3, D8) is an IIFE bundle started from a Blob URL. `provideWasm` (`worker/setup.ts`) hands ONNX Runtime the `.wasm` as `wasmBinary`, clears `wasmPaths`, and sets `numThreads = 1`, `proxy = false`. `build.js` aliases `onnxruntime-web/webgpu` to `onnxruntime-web/wasm`, whose `import` default is `dist/ort.wasm.bundle.min.mjs`: ONNX Runtime with its Emscripten glue embedded. The bundle runs inside `WORKER_WRAPPER`, a function whose parameters shadow Node's globals, because Obsidian desktop starts workers with Node integration (embedding-runtime 7.2).

What the installed ONNX Runtime (`onnxruntime-web` `1.31.0-dev.20260914-8d85527a0`, read in `node_modules/` on 2026-12-06) does with `numThreads > 1`:

1. `initializeWebAssembly` probes threads itself (`SharedArrayBuffer`, a `MessageChannel` post of one, and `WebAssembly.validate` of a module with an atomic instruction). When the probe fails it calls `console.warn` twice ("env.wasm.numThreads is set to …, but this will not work unless you enable crossOriginIsolated mode …" when not isolated, then "WebAssembly multi-threading is not supported in the current environment. Falling back to single-threading.") and sets `env.wasm.numThreads = 1`.
2. It then needs a script URL for the glue, because each thread is a module worker started from the glue's own URL: `new Worker(new URL(import.meta.url), {type: "module", name: "em-pthread"})`. In Latent's IIFE bundle `import.meta.url` is gone (esbuild replaces `import.meta` with `{}` outside ESM). Without `wasmPaths.mjs` and with `numThreads > 1`, ONNX Runtime throws "cannot determine the script source URL."; with one thread it uses the embedded glue, which is today's path.
3. With `wasmPaths.mjs` set to `l`, it imports the glue with `import(l)`; when `l` is not same-origin with `location.origin`, it first `fetch`es `l` and imports a Blob URL of the response. With `wasmBinary` set, it passes the bytes and an identity `locateFile`; the glue compiles the module once and posts the compiled `WebAssembly.Module` and the shared memory to each thread worker ("load" message). The thread workers fetch nothing.
4. The standalone glue `dist/ort-wasm-simd-threaded.mjs` (24,381 bytes) detects Node with `globalThis.process?.versions?.node` (twice: at the top of the factory and in the thread start-up at its end). In an Obsidian worker that is true and `process.type` is `"worker"`, so a thread worker takes the Node branch: `await import("worker_threads")`, which fails with "Failed to resolve module specifier 'worker_threads'". Shadowing by a function wrapper does not help here: the glue is an ES module and reads `globalThis.process`, not a free `process`.
5. transformers.js 4.3.2 (`src/backends/utils/cacheWasm.js`, `loadWasmFactory`) already patches the glue text for Deno: `code.replaceAll('globalThis.process?.versions?.node', 'false')`, then imports it from a Blob URL. transformers.js sets no `numThreads`; it sets `proxy = false` and a jsDelivr `wasmPaths` default that `provideWasm` overrides (and the worker's refusing `fetch` would block).

The speed investigation's figures are in `proposal.md`. The facts the BRIEF task checked on 2026-12-06 hold on this branch (base `main` at `59f5c91`): the `.wasm` Latent pins (`RUNTIME_WASM`) is `dist/ort-wasm-simd-threaded.wasm`, which serves one and several threads; ONNX Runtime starts thread workers from `import.meta.url` as module workers; it reads `env.wasm.wasmPaths.mjs` (a string or an object with `href`); it falls back to one thread with `console.warn`. One refinement of the brief's facts: the bundle (`ort.wasm.bundle.min.mjs`) starts thread workers from `import.meta.url`, but once `wasmPaths.mjs` is set, the threads start from the imported glue's own URL, so the glue Blob URL is the thread workers' script (item 3).

## Goals / Non-Goals

**Goals:**
- Several WebAssembly threads in the embedding worker where `SharedArrayBuffer` and a threads probe allow it; one thread, with today's exact code path, everywhere else.
- No new download, file, checksum or network call; ADR 0003 holds for the thread workers too.
- Vectors that do not depend on the thread count, proven on the real model.
- The thread count, its reason and the 128-token speed in the self-test and the log.

**Non-Goals:**
- WebGPU, another model or dtype, a different token cap, a thread setting (see `proposal.md`, Out of scope).
- Making phones multi-threaded (cross-origin isolation is not Latent's to set).

## Accepted picks

Christoph accepted these ten picks on 2026-12-06 ("GO as recommended"; Christoph, 2026-12-06, embedding-threads BRIEF thread). Status: **Accepted**.

- **A1. Scope and size.** Threads in the worker with a fallback to one thread, the same `.wasm` and model (no new download, checksums unchanged), the self-test reports the thread count; branch `feat/embedding-threads`, about 10 to 13 tasks, a delta on `embedding-model`.
- **A2. Thread count.** Half the logical cores (`navigator.hardwareConcurrency`), at least 1, at most 4 (4 threads measured 9.4/s and leave CPU for Obsidian). Pinned in core as a pure function, tested.
- **A3. No setting.** The count is automatic. A thread setting is a later decision (with `index-sync`'s pause and resume, if indexing competes with Obsidian).
- **A4. Node globals hidden in ONNX Runtime's thread workers**, libraries first: ONNX Runtime's own `numThreads` and its built-in fallback; `wasm-feature-detect`'s `threads()` or the existing probe pattern (D3 says which).
- **A5. Fallback and mobile.** Threads only when `SharedArrayBuffer` exists and the threads probe passes; otherwise one thread, with the reason logged. Phones are expected to stay at one thread and must load and run exactly as today. After the merge one BRAT pre-release from `main` also covers embedding-runtime's open phone test and the go/no-go numbers.
- **A6. Same vectors on every device.** A test proves that vectors from 1 thread and 4 threads match (cosine at least 0.9999 per text; D8 gives the measured minimum once measured). It needs the real model: opt-in, not in CI (D8).
- **A7. Token length.** 256 tokens stays the go measure. The 128-token cut belongs to `section-index`'s chunker (L5). The self-test also reports sections per second at 128 tokens, for information only.
- **A8. Logging** under `embedding-model` (ADR 0002): at info the thread count, `hardwareConcurrency`, whether `SharedArrayBuffer` exists, `crossOriginIsolated` and the fallback reason; at warn a thread start that failed and fell back. ONNX Runtime's own `console.warn`/`console.error` inside the worker reach Latent's log over the existing `log` message. Never text, never vectors.
- **A9. No new ADR** unless "one index never mixes backends or dtypes" must bind future changes now (D10: it need not). The Node-hiding rule goes into `AGENTS.md` and `docs/architecture.md`. ADR 0003 stays as it is (D6).
- **A10. Out:** WebGPU, model or token-cap changes, the company proxy check, a version bump and cutting the release.

## Decisions

Christoph accepted D1 to D12, as changed by UPDATE-1, at gate P on 2026-12-06: "Go UPDATE-1" (09:27:01Z, embedding-threads REVIEW thread, as recorded in `runs/embedding-threads.md` of the planning repo). No ADR (D10).

### D1. Thread count: a pure function in core

Status: **accepted by Christoph on 2026-12-06, embedding-threads gate P.**

`src/core/embedding/threads.ts` exports `MAX_THREADS = 4` and

```ts
interface ThreadFacts { hardwareConcurrency?: number; sharedArrayBuffer: boolean; threadsProbe: boolean; crossOriginIsolated?: boolean }
type ThreadReason = 'threads' | 'no-shared-array-buffer' | 'no-wasm-threads' | 'one-core' | 'runtime-fallback';
function chooseThreads(facts: ThreadFacts): { threads: number; reason: ThreadReason }
```

`threads = clamp(floor(hardwareConcurrency / 2), 1, 4)`; a missing, zero, negative or non-finite `hardwareConcurrency` counts as 1 core. Without `SharedArrayBuffer` the result is 1 with `no-shared-array-buffer`; with it but a failing probe, 1 with `no-wasm-threads`; when the clamp gives 1 (one to three cores), 1 with `one-core`. `crossOriginIsolated` is logged, not decided on: Obsidian desktop has `SharedArrayBuffer` without isolation, and that is what counts. `runtime-fallback` is set by the worker when ONNX Runtime fell back after all (D4). Core imports nothing from the worker; the worker imports this module (core is allowed there).

### D2. The thread workers' script (Q1): the patched glue as a Blob URL

Status: **accepted by Christoph on 2026-12-06, embedding-threads gate P.**

**Pick:** `build.js` reads `node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs`, applies transformers.js's own patch (`globalThis.process?.versions?.node` → `false`), checks that exactly two occurrences were replaced and none is left (the build fails otherwise, naming the file and the count), and puts the result into the worker as the build-time constant `__LATENT_ORT_THREAD_GLUE__` (`define` in `workerBuildOptions()`, declared in a `.d.ts`). The patch is a named, exported function `patchThreadGlue(text)` in `build.js`, so a test can feed it other text. When the worker uses threads, it creates `URL.createObjectURL(new Blob([glue], {type: 'text/javascript'}))` and sets `env.backends.onnx.wasm.wasmPaths = { mjs: blobUrl }` (no `wasm` key: `wasmBinary` is set). ONNX Runtime imports the glue from that URL, and each thread worker is a module worker started from the same Blob URL, running the same patched text, so it takes the browser path. The Blob URL lives as long as the embedding worker (it is not revoked: ONNX Runtime may start a thread later).

With one thread, `wasmPaths` stays `undefined` and the embedded glue runs as today: the phone path does not change at all.

Why this:
- It is the patch the library itself uses (transformers.js, Deno), on the exact glue that matches the bundled ONNX Runtime and the pinned `.wasm` (same package, same version).
- It does not touch the embedding worker's own format or wrapper.

Rejected:
- **Switching the worker to the non-bundled `ort.wasm.min.mjs` entry** (`onnxruntime-web-use-extern-wasm`): it removes the embedded glue, so the one-thread phone path would change too, and the glue would still need a URL and the same patch.
- **`mainScriptUrlOrBlob`** (Emscripten): ONNX Runtime does not pass it through from `env.wasm`, and the threads are started by the glue's own `new URL(import.meta.url)`.
- **A module prologue that hides `process`** (`delete globalThis.process` in the thread worker): it changes the thread worker's global object, depends on Electron's property being configurable, and still leaves the main worker's import of the glue in the Node branch. The text patch covers both.
- **`proxy: true`** (ONNX Runtime's own proxy worker): a second worker layer inside a worker; it also needs a script URL, and gains nothing.

**Module workers from a Blob URL.** Desktop: Electron 39 (Chromium) supports module workers and `import()` of a Blob URL in a classic worker; the speed investigation ran module thread workers from a Blob URL in the dev Obsidian. iOS and Android: not reached, because they are expected to stay at one thread (A5); if a phone ever passes the probe, the same path applies (WebKit supports module workers since Safari 15, Android WebView is Chromium). A spike (task 2.1, no code kept) proves the desktop path in the dev Obsidian before anything is built on it: a classic worker started from a Blob URL `import()`s a Blob URL of the patched glue text and starts one module worker named `em-pthread` from that module's `import.meta.url`. If that `import()` fails, the stop is to ask Christoph whether to make the embedding worker a module worker (a format change of D3 of embedding-runtime), before task 2.2, not to work around it silently. Task 2.8 is the full check on the built plugin.

**How `wasmBinary` reaches the thread workers:** it does not travel as bytes. The glue compiles it once in the embedding worker and posts the compiled `WebAssembly.Module` with the shared `WebAssembly.Memory` to each thread worker. No second download, no fetch.

### D3. Detecting threads (Q2): in the worker, before ONNX Runtime starts

Status: **accepted by Christoph on 2026-12-06, embedding-threads gate P.**

The decision is made in the embedding worker, in `provideWasm`, before `env.backends.onnx.wasm` is set (the first `pipeline()` call starts ONNX Runtime). The worker reads `navigator.hardwareConcurrency`, `typeof SharedArrayBuffer`, `self.crossOriginIsolated`, and runs a threads probe: `probeThreads(validate)` in `worker/setup.ts`, the same pattern as `assertSimd`, with the minimal module that uses an atomic instruction copied from `wasm-feature-detect` 1.10.1 (`threads()`: a `MessageChannel` post of a `SharedArrayBuffer`, then `WebAssembly.validate`), the same bytes ONNX Runtime's own probe uses. A pure function gets these facts (D1) and returns the count and reason.

Why the copied probe and not `wasm-feature-detect` as a dependency: `assertSimd` already copies one of its probes; the threads probe is about ten lines; the library's functions are async and the worker would bundle the whole module for one check. The source and version are named in the code comment, as for the SIMD probe.

The reason travels in the `loaded` answer: `{ type: 'loaded', id, ms, dimensions, threads: { count, reason, hardwareConcurrency, sharedArrayBuffer, crossOriginIsolated } }`. `LoadInfo` (core port `embedder.ts`) grows by `threads` with the same fields. The host logs it (D7) and the self-test reads it from `load()`.

### D4. Fallback inside ONNX Runtime

Status: **accepted by Christoph on 2026-12-06, embedding-threads gate P.**

If ONNX Runtime falls back after Latent chose threads (its own probe fails), it sets `env.backends.onnx.wasm.numThreads` to 1 and warns. After the model loads, the worker reads `numThreads` back; when it is 1 while Latent asked for more, the reason becomes `runtime-fallback` and a warn is logged ("Embedding threads fell back to one thread").

**A threaded load that fails is retried once, in a fresh worker, with one thread.** ONNX Runtime refuses a second initialization in the same worker (Evidence): when the glue's factory fails it sets a flag and every later `initializeWebAssembly()` throws "previous call to 'initializeWebAssembly()' failed."; `initWasm()` keeps its own "previous call to 'initWasm()' failed."; and when the glue `import()` itself fails, the "in progress" flag is never cleared, so a retry throws "multiple calls to 'initializeWebAssembly()' detected.". So:

- When a threaded load fails (the glue import, a thread start or the session creation), the worker answers with an error that names the thread start.
- The host (`worker-host.ts`) terminates that worker, starts a fresh one and sends `load` with `threads: 1` (a protocol flag: the worker then skips the facts and the choice and loads exactly as today). One retry only.
- The `loaded` answer of the retry carries reason `runtime-fallback`, and the host logs the warn of D7 with the first error's message.
- A failure of the one-thread load fails the request as today.

A thread start that hangs is not retried: the existing load limit (embedding-runtime D8: 180 s) stops the worker and its threads, and the request fails with a timeout. A second 180 s wait is worse than a clear error; the next request starts a fresh worker and chooses again.

### D5. Worker lifetime

Status: **accepted by Christoph on 2026-12-06, embedding-threads gate P.**

Thread workers are nested dedicated workers of the embedding worker. By the HTML standard a dedicated worker's own workers are closed when their owner is terminated, so `WorkerEmbedder.dispose()` (`worker.terminate()` on unload, timeout or crash) ends them. Proof in the dev Obsidian (task 6.1): the list of the page's workers (Playwright's `page.workers()` through `browser_run_code_unsafe`) before the self-test, during it (the embedding worker and 3 thread workers named `em-pthread` at 4 threads: the glue starts `numThreads - 1` thread workers up front, and the embedding worker itself is the fourth thread), and after "Reload" (none of Latent's); as a second measure the renderer's OS thread count (`ps -M <pid>`) before and after. Node tests cannot prove this.

The glue starts a further thread worker lazily only when its pool is empty, from its own `import.meta.url`. With Latent's glue Blob URL, which is never revoked (D2), that still works. If ONNX Runtime took its fetch-and-copy path instead (Context item 3: the Blob URL's origin differs from `location.origin`), the glue runs from ONNX Runtime's copy, which ONNX Runtime revokes after the initialization, and a lazy start would fail. Task 2.8 therefore records which path was taken (the refusing `fetch`'s pass-through log line, D6) and the worker count.

### D6. ADR 0003 holds

Status: **accepted by Christoph on 2026-12-06, embedding-threads gate P.**

- The thread workers fetch nothing: they get the compiled module by message (D2). The glue's two `fetch` calls (streaming compile of the `.wasm`) are not reached with `wasmBinary` and the identity `locateFile`.
- The embedding worker's refusing global `fetch` stays. It lets through exactly one address: the Blob URL the worker created for the glue (compared as a string), because ONNX Runtime reads the glue's URL with `fetch` before importing a copy when that URL's origin differs from `location.origin` (Context item 3; Evidence). That pass-through is logged at debug (`Embedding thread glue read through fetch`), so the manual check can tell which path ONNX Runtime took (D5). Every other address is refused and logged, `blob:` URLs included: `http:`/`https:` as today, and any other scheme. A wider `blob:` rule would let through memory the worker did not create for this purpose, for no gain.
- `wasmPaths` is either `undefined` (one thread) or exactly `{ mjs: <the worker's own Blob URL> }` (threads), never transformers.js's jsDelivr default; a setup test proves both.
- The bundle test (D9) lists every `http(s)://` literal in the worker output against an allowlist of the known library defaults that the worker overrides (transformers.js's Hugging Face host and jsDelivr prefix, ONNX Runtime's documentation links). A new hard-coded address fails the test until someone looks at it.

ADR 0003's decision is unchanged; no edit to it.

### D7. Log points

Status: **accepted by Christoph on 2026-12-06, embedding-threads gate P.**

All under source `embedding-model` (`logger.forSource`, ADR 0002); details only, no text, no vectors.

| Where | Level | Message | Details |
|---|---|---|---|
| host, on `loaded` | info | `Embedding threads` | `count`, `reason`, `hardwareConcurrency`, `sharedArrayBuffer`, `crossOriginIsolated` |
| worker (posted as `log`) | warn | `Embedding threads fell back to one thread` | `reason` (`runtime-fallback`), `error` (message only, when a start failed; logged by the host after the fresh-worker retry, D4) |
| worker (posted as `log`) | warn / error | `ONNX Runtime: <first line of its message>` | `source: 'onnxruntime'` |
| worker (posted as `log`) | debug | `Embedding thread glue read through fetch` | none (D6) |
| self-test result | info | `Embedding self-test finished` (existing line) | adds `threads`, `threadReason`, `sectionsPerSecond128`, `warmBatchMs128` |

ONNX Runtime's console: the worker replaces `console.warn` and `console.error` of its own scope with functions that post a `log` message (level warn or error) through `setup.ts`'s `forwardConsole(scopeConsole, post)`, which takes the console object as a parameter, so `src/` has no `console.*` call and the function is tested with a fake. Arguments are joined as strings, cut at 500 characters; objects and errors contribute only their `message`. ONNX Runtime's messages carry no input text. `console.log`/`info`/`debug` are left alone (transformers.js logs nothing at its default level). Thread workers' own console is not forwarded (they have no channel to the host); Emscripten sends their errors to the embedding worker, which reports them through the failed load (D4).

The host's existing line `Embedding model loaded` is unchanged. Tests use the recording log (`tests/helpers/recording-log.cjs`) for each row.

### D8. Same vectors (Q3, A6): an opt-in test with ONNX Runtime Web in Node

Status: **accepted by Christoph on 2026-12-06, embedding-threads gate P.**

`tests-model/threads.test.cjs`, run by `npm run test:model` (not in CI), next to `real-model.test.cjs` and reusing its file download and checks (moved into `tests-model/helpers.cjs`). It loads `onnxruntime-web` (the same installed version, its Node-capable `require` entry `dist/ort.wasm.min.js`, which runs threads on `worker_threads` in Node), creates one session with `numThreads = 1` and one with `numThreads = 4` on the pinned `onnx/model_quantized.onnx`, tokenizes the self-test's fixture sections and benchmark texts with transformers.js's tokenizer at a 256-token cap, applies CLS pooling and normalization as the worker does, and asserts per text that the cosine of the two vectors is at least 0.9999. It records the measured minimum in tasks.md. It also checks that the 4-thread session reports 4 threads where the machine has them (skip with a message otherwise). Why Node: it is the same ONNX Runtime Web code and `.wasm` as the worker; threads in WebAssembly use the same kernels with a different split of work, so this proves the numbers, while the dev Obsidian proves the worker path (6.1).

What runs in `node:test` (CI): `chooseThreads` for every reason and core count (D1); `probeThreads` with a fake `validate` and with `SharedArrayBuffer` and `MessageChannel` missing; `provideWasm` with threads and without (the exact flags, the Blob URL, `wasmPaths` undefined with one thread); the refusing `fetch` with the glue's own Blob URL (passed through, logged at debug), another `blob:` URL, `http:`, `https:` and `data:` inputs (refused and logged); `forwardConsole`; the reading back of `numThreads` (D4); the host's retry (a threaded load that fails is retried once in a new worker with `threads: 1`, and a second failure fails the request); `patchThreadGlue` on the real glue and on text without a match (the build fails); the host's `Embedding threads` log line; the self-test's new fields and notice; the bundle checks (D9). What only the dev Obsidian proves: speed, the thread workers start, no `worker_threads` error, no stray workers (D5).

### D9. Bundle guards

Status: **accepted by Christoph on 2026-12-06, embedding-threads gate P.**

`tests/bundle.test.cjs` gains:
- **check 4b:** the worker output contains the patched glue (a marker from it, for example `em-pthread`, appears inside the `__LATENT_ORT_THREAD_GLUE__` string) and nowhere `globalThis.process?.versions?.node` (neither in the glue string nor in the rest of the bundle, which never had it); and the glue string is the patched text of the installed package's file (equal after the same patch).
- **check 6:** every `http://` and `https://` literal in the worker output is in an allowlist (the known defaults of transformers.js and ONNX Runtime that the worker overrides or never reaches, each with a one-line reason); `main.js` outside the worker string has only the catalog's pinned addresses.
- checks 1 to 5 stay green, including check 4's wrapper.

### D10. No new ADR

Status: **accepted by Christoph on 2026-12-06, embedding-threads gate P.**

"One index never mixes backends or dtypes" (q8 vs fp32 vectors reach a cosine of only about 0.957) does not need to bind anything now: this change keeps the backend (WebAssembly) and the dtype (q8), and thread counts do not change vectors (D8). It belongs to `index-sync` (L6, which stores the model and runtime identity with the index) and to the later WebGPU decision; it is listed under Findings. The Node-hiding rule for the worker and its thread workers is a build fact, documented in `AGENTS.md` and `docs/architecture.md`.

### D11. Spec delta (Q4)

Status: **accepted by Christoph on 2026-12-06, embedding-threads gate P.**

- **Added:** "Embeddings use several threads where the device allows" (threads on a capable desktop, one thread without `SharedArrayBuffer`, one thread on a device with few cores, threads that fail to start or a runtime fallback, a thread start that hangs, mobile, unload ends the threads, no network from the threads).
- **Added:** "Vectors do not depend on the thread count".
- **Modified:** "The self-test measures speed" (the thread count and reason, sections per second at 128 tokens for information).
- **Modified:** "The user can test the embedding model" (the end notice shows the thread count).
- "The self-test states the go criteria" is unchanged (256 tokens). Exact values (the cap of 4, half the cores, the cosine threshold) stay here in design.md, not in the spec, as in embedding-runtime.

### D12. Self-test

Status: **accepted by Christoph on 2026-12-06, embedding-threads gate P.**

After the four 256-token batches, the self-test runs four more batches of 8 at 128 tokens (the same texts, cut at 128) and reports `sectionsPerSecond128` from the three warm ones. The go criteria compare only the 256-token number. `SelfTestResult` gains `threads`, `threadReason`, `warmBatchMs128`, `sectionsPerSecond128`; the end notice reads, for example: "Latent embedding test on macos: 4 threads, load 0.9 s, 9.4 sections/s at 256 tokens (19.9 at 128), smoke test 9 of 10." With one thread it says "1 thread (<reason in words>)". The 128-token run adds about 1 to 4 seconds to the test.

### Libraries considered

| Library | Version | Status | Reason |
|---|---|---|---|
| ONNX Runtime Web `numThreads` and its own fallback | `1.31.0-dev.20260914-8d85527a0` (pinned by transformers.js 4.3.2) | chosen | Already installed; the same `.wasm` serves threads; its fallback is kept and read back (D4). |
| transformers.js's glue patch (`loadWasmFactory`) | 4.3.2 | pattern reused at build time | The library's own way to hide Node from the glue; applied in `build.js` because the worker must not fetch the glue (D2). |
| `wasm-feature-detect` | 1.10.1 | probe copied, not a dependency | Ten lines, one probe, same pattern as `assertSimd` (D3). |
| WebGPU execution provider | — | rejected now | Needs the 390 MB fp32 model with different vectors; a later decision (A10). |
| ONNX Runtime `proxy: true` | — | rejected | A second worker layer inside the worker; needs a script URL too (D2). |
| A worker pool of Latent's own (several embedding workers) | — | rejected | Several model copies in memory (about 100 MB each) and its own scheduling; WebAssembly threads share one model. |

### Platform differences

- **macOS, Windows, Linux (desktop):** `SharedArrayBuffer` exists (Obsidian's flag), so threads are used with `min(4, cores / 2)`. Windows and Linux are not measured by this change; the log line records what they choose.
- **iOS, Android:** expected one thread with `no-shared-array-buffer`; the code path is exactly today's (D2). Measured after the merge by Christoph (human, mobile).

## Risks / Trade-offs

- **`import()` of a Blob URL inside the classic IIFE worker** might fail in Electron → the spike (task 2.1) proves it before any code is written; the fallback (a module worker) is a stop for Christoph (D2).
- **A failed thread start costs a second worker start** (D4: ONNX Runtime allows no second initialization in the same worker) → only on that failure, and once; the warn says so.
- **The glue patch can stop matching after an ONNX Runtime update** → the build fails with a message (D2); `AGENTS.md` names it in the re-check list.
- **Four threads compete with Obsidian** during a long first index → the cap of 4 leaves cores on a typical desktop; a setting or pause is `index-sync`'s decision (A3).
- **Memory:** threads share the model; each thread worker adds a few MB of stack and glue. Recorded with the self-test's `usedJSHeapSize` (main thread only; the worker's memory is not visible there).

## Findings for later changes

- **One index never mixes backends or dtypes** (q8 vs fp32 cosine about 0.957): `index-sync` (L6) stores the model, dtype and backend with the index and re-embeds on a change; the WebGPU decision must respect it. Not a gap now (no index exists).
- **Thread setting or pause while indexing:** `index-sync` (L6), if the first index makes Obsidian sluggish (A3).
- **128-token sections** (about twice as fast): `section-index` (L5)'s chunker (A7).
- **Windows and Linux numbers:** not measured here; the self-test reports them when someone runs it there (no gap: the behaviour is specified, only the number is unknown).

## Migration Plan

None: no stored data, no setting. A plugin update takes effect on the next worker start.

## Evidence

### Facts the decisions rest on

| Claim | Source (read 2026-12-06, `onnxruntime-web` `1.31.0-dev.20260914-8d85527a0` and `@huggingface/transformers` 4.3.2 in `node_modules/`) |
|---|---|
| The standalone glue detects Node twice, each time as `globalThis.process?.versions?.node` combined with `process.type != "renderer"`; an Obsidian worker has `process.type` `"worker"`, so both checks take the Node path (Context item 4, D2) | `dist/ort-wasm-simd-threaded.mjs` |
| The glue embedded in the bundle has no Node check, which is why the one-thread path works today | `dist/ort.wasm.bundle.min.mjs` (minified source read) |
| ONNX Runtime takes the glue URL from `wasmPaths.mjs` (`no`), tests it against `location.origin` (`on`), and when the origins differ `fetch`es it and imports a Blob copy (`eo`) that it revokes after the initialization (Context item 3, D5, D6) | `dist/ort.wasm.bundle.min.mjs`, functions `no`, `on`, `eo` |
| No second initialization in the same worker: a failed factory sets a flag ("previous call to 'initializeWebAssembly()' failed."), `initWasm()` keeps its own ("previous call to 'initWasm()' failed."), and a failed glue `import()` leaves the "in progress" flag set ("multiple calls to 'initializeWebAssembly()' detected.") (D4) | `dist/ort.wasm.bundle.min.mjs`, functions `mt`, `mo` |
| The glue starts `numThreads - 1` thread workers up front (`for (a = h.numThreads - 1; a--;) cd()`) and one more lazily from its own `import.meta.url` when the pool is empty (D5) | `dist/ort-wasm-simd-threaded.mjs` |
| transformers.js patches the glue for Deno with `code.replaceAll('globalThis.process?.versions?.node', 'false')` (D2) | `src/backends/utils/cacheWasm.js:94` |

### Measurement (gate P review, outside the repo)

ONNX Runtime Web's `require` entry in Node 26.13.1 on the pinned `model_quantized.onnx`, batch 8 × 256 tokens, dummy ids: `numThreads` 1 gives 2.39 sections/s, 4 gives 9.34/s, and `numThreads` reads back 4 (no fallback). This also shows that D8's test path (ONNX Runtime Web with threads in Node) works.

### Requirement → test

| Spec scenario | Automated test | How else it is checked |
|---|---|---|
| "A desktop that supports threads" | `tests/embedding-threads.test.cjs` (choice), `tests/embedding-worker-host.test.cjs` (`Embedding threads` line) | 6.1 (b) |
| "No shared memory", "Few cores" | `tests/embedding-threads.test.cjs`, `tests/embedding-worker-setup.test.cjs` (one-thread flags) | — |
| "Threads fail to start" | `tests/embedding-worker-host.test.cjs` (retry in a new worker, second failure), the `numThreads` read-back | — |
| "Thread start hangs" | `tests/embedding-worker-host.test.cjs` (the existing load time limit) | — |
| "Mobile" | none: needs a phone | "(human, mobile)" follow-up in `tasks.md` |
| "Plugin unloads with threads running" (thread workers start and end) | none: Node has no nested Web Workers | 6.1 (a), (c), (e) |
| "Threads do not reach the network" | `tests/embedding-worker-setup.test.cjs` (refusing `fetch`), `tests/bundle.test.cjs` check 6 | 6.1 (d) |
| "Runtime messages go to the log" | `tests/embedding-worker-setup.test.cjs` (`forwardConsole`) | 6.1 (d) |
| "One thread and several threads" (vectors) | `tests-model/threads.test.cjs` (opt-in, not in CI) | — |
| Self-test and notice scenarios | `tests/embedding-self-test.test.cjs`, notice tests | 6.1 (b) |
| Obsidian stays responsive | none: needs a running Obsidian | 6.1 (f) |

## Open Questions

None. D4 is settled by reading ONNX Runtime (Evidence); D2's `import()` of a Blob URL in the classic worker is proven by the spike (task 2.1), with its stop named.

## Post-archive fix

CI's typecheck failed with `Cannot find name '__LATENT_ORT_THREAD_GLUE__'`: the declaration lived in `src/adapters/embedding/worker/globals.d.ts`, which `.gitignore` (`*.d.ts`) kept out of the repository, so only the local checkout had it. The declaration now sits in `worker/index.ts`, next to its only use, as `main.ts` does for `__LATENT_EMBEDDING_WORKER__`. No behaviour change; a clean clone with `npm ci` typechecks.
