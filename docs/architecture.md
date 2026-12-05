# Architecture

How Latent is built. Until the first changes land, this describes the **target**; each change that builds a part replaces "target" with what exists and updates this file in the same change. Why it is built this way is in `adr/`.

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

## Layers (target)

Hexagonal, like Copilot Agents (its ADR 0011); ESLint enforces the import rules per folder.

| Folder | Holds | May import |
|---|---|---|
| `src/core/` | Domain: scope rules, chunking, ranking and fusion, filters, index model, sync logic, settings sections, ports | nothing outside `src/core/` (no Obsidian, no Node, no transformers.js) |
| `src/adapters/obsidian/` | Vault, metadata cache, `requestUrl`, plugin data, events | `obsidian`, `src/core/` |
| `src/adapters/embedding/` | Worker host and worker (transformers.js), model cache | `@huggingface/transformers`, `src/core/` |
| `src/adapters/desktop/` | MCP HTTP server, file log sink, other Node/Electron code; loaded only behind `Platform.isDesktop` | Node built-ins, `@modelcontextprotocol/sdk`, `src/core/` |
| `src/api/` | The public API object (`api.v1`), envelopes, errors, events; maps core results to the contract types | `src/core/`, `packages/obsidian-latent` types |
| `src/ui/` | Settings tab, query view, status bar | `obsidian`, `src/api/` (the query view uses only the public API), `src/core/` |
| `src/main.ts` | Wiring | everything |
| `packages/obsidian-latent/` | The npm types package: contract types, `getAPI`, `whenReady`, `isLatentError`, the fake (`createFakeLatent`) and the conformance suite | nothing from `src/` |

## Libraries (proposed, confirmed per change)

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
| Tests | `node:test`, TypeScript transpiled like Copilot Agents' `tests/helpers/load-source.cjs` | Same harness as the main plugin |

## Data identity

A note is its vault path (with extension). A section is the path plus its heading path; line ranges are hints that `readSection` re-resolves. Internal chunk ids and vectors never leave `src/core/` and the index store.
