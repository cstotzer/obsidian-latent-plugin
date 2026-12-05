# Proposal: embedding-runtime

## Why

Everything Latent does later (the section index in `section-index`, sync in `index-sync`, search in `hybrid-search`) stands on embeddings computed on the device, on desktop and on mobile. The riskiest assumption is that a ~100 MB multilingual model runs inside Obsidian on a phone at a usable speed and memory, so it is tested first, before anything is built on top of it. This change is spike-first: it builds the smallest real runtime, measures it on desktop and on a phone, and ends with a go/no-go on the default model.

The model must reach the device in company networks: proxies, firewalls that block AI and CDN hosts, and TLS interception with the company's own root certificate. The maintainer's words: "Corporate firewalls and MITM SSL termination are the hard part for model downloads." Without a download in this change the model could not reach a phone, and the go/no-go would wait for the next change, so a basic download is in scope; its comfort features stay with `model-download` (L3).

## What Changes

- **Embedding runtime in a Web Worker.** transformers.js (`@huggingface/transformers` 4.3.2, exact) with ONNX Runtime's WebAssembly build, single-threaded, in one Web Worker started from a Blob URL on the first request and stopped when the plugin unloads. A core port `Embedder` with `embed(batch)` returns one normalized 384-dimension vector per text; input is capped at 512 tokens. A crash or a hung call reaches the caller as an error.
- **Basic model download.** Every model file and the ONNX Runtime `.wasm` are fetched once through Obsidian's `requestUrl` (the operating system's proxy and certificate store), in 8 MB range chunks, from a Latent GitHub release mirror first and the upstream hosts second (Hugging Face at a pinned commit, jsDelivr for the `.wasm`). Each file's size and SHA-256 are pinned in code; a mismatch discards the file and fails with a clear error. transformers.js and ONNX Runtime never fetch anything themselves.
- **Cache on the device.** Downloaded files live in IndexedDB, outside the vault (so iCloud, Git and Obsidian Sync never copy ~140 MB), shared by every vault on the device. An entry is complete only after its checksum passed; an evicted cache downloads again.
- **Self-test command "Test the embedding model"** (shown as "Latent: Test the embedding model"). It downloads the model if missing, loads it, benchmarks it (load time, per batch, per section, sections per second at 256 tokens), runs a German/English retrieval smoke test on a fixed set taken from the dev vault, logs the numbers and shows the result in a notice. It stays in releases as a support tool.
- **Go/no-go on the default model** (`onnx-community/granite-embedding-97m-multilingual-r2-ONNX`, int8): on the phone the model loads in under 20 s and embeds at least 5 sections per second at 256 tokens without a crash; on desktop the same numbers are reported; in the smoke test the right note ranks in the top 3 for at least 8 of 10 queries. The numbers are recorded in `tasks.md`; the decision is the maintainer's after VERIFY. If the phone fails, the change still lands with the numbers, and the next step is a test of the fallback model `Xenova/multilingual-e5-small`.
- **Mirror script** `scripts/mirror-assets.mjs` (dev only): downloads the upstream files, checks them against the pinned checksums, writes the licence files and a README naming the sources, and prints the `gh release create …` command. The maintainer runs that command; no release is created by this change.
- **Layer rules (ADR 0003, Proposed):** `src/adapters/embedding/` does not import `obsidian`; the download through `requestUrl` lives in `src/adapters/obsidian/`; `@huggingface/transformers` and `onnxruntime-web` are imported only in the worker (`src/adapters/embedding/worker/`) and are banned everywhere else, `src/main.ts` included. Lint blocks, fixtures and architecture test lines for both.
- **Bundle:** a second esbuild entry for the worker, bundled as a string into `main.js`; the bundle test proves the worker bundle reaches no Node code and that `main.js` itself contains no transformers.js or ONNX Runtime code and still loads where only `obsidian` can be required.
- **Docs:** `docs/architecture.md`, `AGENTS.md`, `README.md` (network use, sizes, licences of the downloaded files), Proposed `docs/adr/0003-…`.

Out of scope:
- Everything left to `model-download` (L3): a progress UI, resume across restarts, retry with backoff, offline-folder import, a custom mirror URL setting, the model setting and switching, proxy hints in errors, "delete the downloaded model". This change reports download progress only to the log and the self-test notices.
- Any new setting; re-embedding on a model change (L3, L6).
- Chunking, the index, persisting vectors, search (L5 to L7).
- WebGPU and multi-threaded WebAssembly.
- A catalog entry for the fallback model (added by the change that tests it, if the phone fails).
- Latent's own `dev:obsidian` script (known gaps L-6, L-7).
- A version bump, cutting a release, creating the GitHub mirror release (the maintainer runs the printed command), edits to `.github/workflows/*`.

## Capabilities

### New Capabilities

- `embedding-model`: the model catalog with pinned files, the download through Obsidian's network stack with checksum verification, the on-device cache, the worker runtime that turns text into vectors, and the self-test with its benchmark and retrieval smoke test. (Offline import, the model setting and switching join this capability in L3.)

### Modified Capabilities

None. `diagnostics-logging` and `plugin-settings` requirements are unchanged; this change adds log points under the source `embedding-model` and no setting.

## Impact

- **Settings (plugin-settings):** none added, none changed. The model setting is L3's.
- **Log output (diagnostics-logging):** adds the source `embedding-model` with the log points named in `design.md` (download start, end and failure per file and host, checksum mismatch, cache hit or miss, storage persistence, worker start and stop, load time, batch timings, blocked network calls, self-test results and failures). Never the text being embedded and never vectors.
- **Public API (public-api):** no change. `api.v1` and the `obsidian-latent` types package are untouched; `embed()` is internal (the API never exposes vectors).
- **Code:** new `src/core/embedding/` (catalog, download and cache logic, self-test, fixture), new ports in `src/core/ports/`, new `src/adapters/embedding/` (worker host, protocol, IndexedDB store, SHA-256) and `src/adapters/embedding/worker/`, new `src/adapters/obsidian/request-url-fetcher.ts`; `src/main.ts` wiring and the command; `build.js` (second entry, alias, worker source); `eslint.config.mjs`, the architecture fixtures, `tests/architecture-rules.test.cjs`, `tests/bundle.test.cjs`; `scripts/mirror-assets.mjs`; an opt-in real-model test (`npm run test:model`, not in CI).
- **Dependencies:** runtime, bundled into the worker: `@huggingface/transformers` `4.3.2` (exact; brings `onnxruntime-web` `1.31.0-dev.20260914-8d85527a0` exact, `@huggingface/tokenizers`, `@huggingface/jinja`), `idb` `8.0.4` (exact; also in `main.js`); runtime, bundled into `main.js`: `@noble/hashes` `2.4.0` (exact); development: `fake-indexeddb` (exact, tests only). transformers.js also installs `onnxruntime-node` (~300 MB unpacked) and `sharp`; neither reaches the bundle (design D3), both cost install time in CI.
- **Bundle size:** `main.js` grows from about 37 KB to about 0.6 MB (the worker string, design D7). The model (98 MB), tokenizer (25 MB) and runtime `.wasm` (14 MB) are downloaded once, never bundled.
- **Network use:** Latent contacts the network for the first time: once per device, about 137 MB from `github.com` (release assets on `release-assets.githubusercontent.com`) or, when that fails, from `huggingface.co` (its files on `*.cdn.hf.co`) and `cdn.jsdelivr.net`. The README says so (Obsidian's developer policies).
- **Docs:** `docs/architecture.md`, `AGENTS.md`, `README.md`, Proposed `docs/adr/0003-model-files-come-only-through-requesturl.md`. ADR 0001's decision is unchanged; it gets a pointer line once ADR 0003 is accepted (design D10).

Known gaps (register kept outside this repo; statuses as they will be after this change merges):
- **L-4** ADR 0001 silent on `obsidian` in `src/adapters/embedding/` (and on which layers may import `packages/obsidian-latent/`): **partly fixed**. The embedding half is fixed: ADR 0003 (Proposed) bans `obsidian` in `src/adapters/embedding/`, with a lint rule and fixture lines. The `packages/obsidian-latent/` half stays with `public-api-v1` (L9).
- **L-5** ADR 0001's "Also" bullets vs `src/main.ts`'s lint row: **partly fixed**. The transformers half is fixed: `@huggingface/transformers` and `onnxruntime-web` are banned in `src/main.ts` and every folder except the worker, with fixture lines. The `@modelcontextprotocol/sdk` half stays with L11.
- **L-6, L-7** UI checks borrow Copilot Agents' dev instance: **unchanged**; the manual checks are planned around it.
- No new gap is left open by this change. Findings that belong to later changes are listed in `design.md` ("Findings for later changes") with where each belongs.
