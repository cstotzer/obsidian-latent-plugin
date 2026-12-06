# 0003. Model and runtime files come only through `requestUrl`, verified and cached; the worker never touches the network

- Status: Accepted (Christoph, 2026-12-05)
- Date: 2026-12-06
- Capabilities: embedding-model; vault-index, retrieval and query-view (they depend on embeddings on every device); every capability that later downloads files

## Context

Latent embeds on the device, desktop and mobile (`openspec/config.yaml`). The model (about 98 MB), its tokenizer (25 MB) and ONNX Runtime's WebAssembly binary (14 MB) are not in the plugin: BRAT and Obsidian's updater install only `main.js`, `manifest.json` and `styles.css`. So they are downloaded once per device.

Many users sit in company networks: an HTTP proxy (often configured through PAC), firewalls that block AI and CDN hosts such as `huggingface.co` and `cdn.jsdelivr.net`, and TLS interception with the company's own root certificate in the operating system's trust store. Node's `https` module uses its own CA list and ignores the OS proxy, so it fails behind such a proxy; a `fetch` from a Web Worker uses the page's network context, not Obsidian's request path, and is subject to CORS. transformers.js and ONNX Runtime download on their own by default (from `huggingface.co` and `cdn.jsdelivr.net`) and cache in the browser's Cache Storage or the file system.

Obsidian's `requestUrl` sends requests through Obsidian's own network path: on desktop through Chromium's network stack in the Electron app (OS proxy and PAC settings, OS certificate store), on mobile through the platform's native HTTP client (the device's proxy and trust store), without CORS. It returns the whole body as an `ArrayBuffer`; it has no streaming and no progress.

[ADR 0001](0001-layers-and-node-only-in-the-desktop-adapter.md) put transformers.js in `src/adapters/embedding/` but was silent on `obsidian` there, and its `src/main.ts` row lets the composition root import transformers.js (known gaps L-4 and L-5).

## Decision

**Where files come from**
- Every byte of a model or runtime file is fetched through `requestUrl`, on the main thread, by an adapter in `src/adapters/obsidian/`. No other HTTP client is used for them: never Node's `http`/`https`, never `fetch` or `XMLHttpRequest`, and never from the worker.
- Each file is described in a catalog in `src/core/` with its exact size, its SHA-256 checksum and its ordered list of addresses. Each address is the file's upstream source pinned to an exact revision: Hugging Face at a commit for model files (`huggingface.co`, which redirects large files to `us.aws.cdn.hf.co`), jsDelivr at the exact ONNX Runtime version for the `.wasm`. Latent hosts no copy of its own. The list keeps its order so that a later change can put another address in front (`model-download`'s custom mirror URL setting, for networks that block these hosts). An address that fails in any way (unreachable, error status, wrong size, checksum mismatch) is abandoned for that file and the next, if there is one, is tried.
- A file is complete only when its size and SHA-256 match the pinned values. A mismatch discards everything received for it. A changed checksum means a new catalog entry, never an accepted file.
- The ONNX Runtime `.wasm` is handled exactly like a model file. Its pinned checksum is the one of the `.wasm` in the installed `onnxruntime-web` package, which is the build its glue code expects; a test fails when they differ.

**Where files are kept**
- Complete files are kept in IndexedDB, in the app's own origin: outside the vault and the plugin folder (no file sync copies them), shared by all vaults on a device, readable by the worker. Entries are keyed by checksum; an entry is written as complete only after its checksum passed. An evicted cache is downloaded again.

**What the worker may do**
- The embedding runtime (transformers.js and ONNX Runtime) runs only in the worker and never contacts the network: remote models off, the browser and file-system caches off, its file loads answered from IndexedDB, the `.wasm` passed in as bytes, and `fetch` in the worker replaced by a function that refuses and logs.

**Layers (fills ADR 0001's open points for the embedding adapter)**
- `src/adapters/embedding/` (the worker host and the worker) does not import `obsidian`. What it needs from Obsidian comes through core ports implemented in `src/adapters/obsidian/` and wired in `main.ts`.
- `@huggingface/transformers` and `onnxruntime-web` (and its subpaths, `onnxruntime-common`, `onnxruntime-node`) are imported only in `src/adapters/embedding/worker/`. They are banned in every other folder, `src/main.ts` included, so the runtime's code is never part of `main.js`'s own module graph; it reaches `main.js` only as the worker's source text.
- ESLint enforces both, with fixture lines in `tests/architecture-rules.test.cjs`; the bundle test checks the worker bundle and `main.js` separately.

## Alternatives considered

- **Let transformers.js download** (`allowRemoteModels` on, its Cache Storage): uses `fetch` from the worker, bypasses Obsidian's request path, hits `huggingface.co` and `cdn.jsdelivr.net` only, and verifies nothing.
- **Node `https` on desktop:** its own CA list fails behind TLS inspection unless the user exports certificates; does not exist on mobile.
- **`fetch` in the worker:** subject to CORS and the page's network context; no single code path for the OS proxy on both platforms.
- **A Latent-hosted mirror tried before the upstream hosts** (a release of the Latent GitHub repository, or a separate assets repository): rejected by Christoph on 2026-12-05. Latent is community-driven, so it does not rely on hosting owned by one maintainer, and Hugging Face is reachable in his company network. A non-plugin release in the plugin repository would also have been offered by BRAT as the newest plugin version (BRAT orders releases by a loose `semver.coerce` of the tag). Networks that block the upstream hosts are served by `model-download`'s custom mirror URL setting, which lets a company or community host its own copy; the pinned checksums hold for every address.
- **Trust the host's own integrity (HTTPS, Hugging Face ETags):** a TLS-inspecting proxy is a man in the middle by design; only a checksum pinned in the code that ships with the plugin detects a swapped file.
- **The plugin folder or an OS cache folder as the cache:** the plugin folder is inside the vault (copied by iCloud, Git, Obsidian Sync); an OS folder needs Node and does not exist on mobile.
- **Inline the `.wasm` into `main.js`:** a 14 MB (19 MB as base64) `main.js` loaded on every start, on every device, also where the model is never used.
- **transformers.js in `main.ts` or the worker host:** pulls about 0.5 MB of runtime code into the main bundle's module graph and runs its initialisation at plugin load.

## Consequences

- The download works wherever Obsidian itself can reach `huggingface.co`, `us.aws.cdn.hf.co` and `cdn.jsdelivr.net`, including behind TLS-inspecting proxies, on desktop and mobile, with one code path. Where a firewall blocks them, the download fails and names each host's reason until `model-download` adds the custom mirror URL setting and offline import.
- Updating transformers.js or ONNX Runtime means updating the catalog's `.wasm` entry (its jsDelivr URL, size and checksum); a test fails until that is done. Updating the model means a new catalog entry pinned to a new commit.
- `requestUrl` buffers whole responses, so files are fetched in ranges to bound memory and to show progress; `model-download` (L3) builds resume, retry, progress UI, offline import and a custom mirror URL on the same path.
- The worker cannot be handed a URL to load from; everything it reads comes from IndexedDB or the host.
- ADR 0001 gets one pointer line to this ADR (its decision unchanged), next to the bullet on `@huggingface/transformers`.
