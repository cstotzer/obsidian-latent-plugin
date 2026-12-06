# Proposal: embedding-threads

## Why

The embedding-runtime change measured 2.5 sections per second at 256 tokens on desktop (macOS arm64, M2 Pro, 12 cores), against a go criterion of 5. A speed investigation after it (2026-12-06) found the number honest (the same in Node's ONNX Runtime Web and in a separate Obsidian worker; batch size 1, 8 or 32 changes nothing) and the cause single-threaded WebAssembly: one WebAssembly thread is about five times slower than one native thread (native, one thread: 12.5/s). Measured in the dev Obsidian (Electron 39, granite q8, 256 tokens, batch 8):

```
crossOriginIsolated false, but SharedArrayBuffer present (Obsidian launches with --enable-features=SharedArrayBuffer)
wasm q8   t1: 2.61/s   t4: 9.44/s   t6: 12.77/s   t8: 16.74/s
wasm q8   t4 at 128 tokens: 19.96/s
wasm fp32 t4: 9.65/s   (fp32 gains nothing on WASM)
webgpu fp32 (Apple metal-3): 68.5/s at b8   webgpu q8: 2.69/s   webgpu fp16: fails to load (ORT 1.31)
```

The first full index is what this costs: 5,000 sections take about 33 minutes at 2.5/s and about 9 minutes at 4 threads (derived, not measured on a vault). Incremental sync (`index-sync`) re-embeds only changed sections, so the first index is the case that matters. The model go/no-go from embedding-runtime waits for this change's numbers, on desktop and on a phone.

## What Changes

- **ONNX Runtime's WebAssembly runs on several threads in the embedding worker where the device allows it.** The thread count is automatic: half the logical cores, at least 1, at most 4 (no setting). Threads are used only when `SharedArrayBuffer` exists and a WebAssembly threads probe passes; otherwise the worker runs on one thread exactly as today, and the reason is logged. Phones are expected to stay at one thread (their webviews usually need cross-origin isolation for `SharedArrayBuffer`).
- **The same `.wasm` and model.** `ort-wasm-simd-threaded.wasm` already serves one and several threads: no new download, no new file, sizes and checksums unchanged. ONNX Runtime's thread workers receive the compiled module from the embedding worker; they never fetch (ADR 0003 holds).
- **ONNX Runtime's thread workers see a browser.** Obsidian desktop starts workers with Node integration, and ONNX Runtime's threads would take their Node path (`Failed to resolve module specifier 'worker_threads'`). The build embeds ONNX Runtime's own glue script (`ort-wasm-simd-threaded.mjs`, 24 KB) into the worker with its Node detection patched out, the same patch transformers.js applies for Deno; the worker hands it to ONNX Runtime as a Blob URL, and the thread workers start from it. The build fails if the patch stops matching.
- **Same vectors on every device.** An opt-in real-model test proves that vectors from 1 thread and 4 threads match, so an index built on desktop and queried on a phone stays compatible.
- **Self-test.** It reports the thread count and, when it is 1, the reason, with the platform; the go criteria still use 256 tokens. It also reports sections per second at 128 tokens, for information only. The notice shows threads and sections per second.
- **Logging** under `embedding-model`: the thread count chosen with the facts it was chosen from, the fallback reason, a thread start that failed; ONNX Runtime's own console warnings and errors inside the worker reach Latent's log instead of the developer console.
- **Docs:** `docs/architecture.md` (threads, the thread workers' script, ONNX Runtime no longer single-threaded), `AGENTS.md` (the worker pitfall with threads and what to re-check after a transformers.js or ONNX Runtime update; this also brings the docs in step with the code where the archived embedding-runtime design lagged, its accepted warning W1), `README.md` where it states speed or threading.

Out of scope:
- WebGPU (about 68/s, only with the 390 MB fp32 model whose vectors differ from q8): a later decision.
- Model, dtype or token-cap changes; the chunker's section length (`section-index`, L5).
- A thread setting; everything `model-download` (L3) owns: progress UI, resume, retry, offline import, mirror URL setting, model setting, proxy hints.
- The company proxy check (open from embedding-runtime, by hand) and the phone run itself (after the merge, with one BRAT pre-release the maintainer cuts from `main`).
- Latent's own `dev:obsidian` script (known gaps L-6, L-7); a version bump; cutting a release; edits to `.github/workflows/*`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `embedding-model`: embeddings use several threads where the device allows it, with a one-thread fallback; vectors do not depend on the thread count; the self-test measures and reports threads and the 128-token speed. Requirements added: "Embeddings use several threads where the device allows", "Vectors do not depend on the thread count". Requirements changed: "The self-test measures speed", "The user can test the embedding model" (the notice).

## Impact

- **Settings (`plugin-settings`):** none added or changed.
- **Log output (`diagnostics-logging`):** new log points under the source `embedding-model` (design D7); no content, no vectors.
- **Public API (`public-api`):** unchanged (no API exists yet).
- **Code:** `src/core/embedding/threads.ts` (new, the thread choice as a pure function), `src/adapters/embedding/worker/setup.ts` and `index.ts`, `src/adapters/embedding/protocol.ts` (the `loaded` answer carries the thread facts), `src/core/ports/embedder.ts` (`LoadInfo` grows), `src/adapters/embedding/worker-host.ts`, `src/core/embedding/self-test.ts` and `self-test-message.ts`, `build.js` (the patched glue as a worker constant), `tests/bundle.test.cjs`, a new opt-in test in `tests-model/`.
- **Dependencies:** none added. `onnxruntime-web` stays at the version transformers.js 4.3.2 pins (`1.31.0-dev.20260914-8d85527a0`).
- **Bundle:** the worker string grows by the patched glue, about 25 KB; `main.js` grows by about the same.
- **ADRs:** none new; ADR 0003 unchanged (design D6 says how the thread workers keep it).
- **Known gaps** (register kept outside this repo): none fixed; L-6 and L-7 (borrowed dev instance) unchanged and shape the manual checks. No new gap: findings are listed in `design.md` with where they belong.
