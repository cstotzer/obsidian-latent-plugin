# Latent

**Semantic search for your notes, with a stable API other plugins can build on.**

Latent keeps a semantic index of your Obsidian vault on your device and offers it to other plugins through a versioned API, to AI agents through an MCP endpoint (desktop), and to you through a simple search view. Status: early development; the embedding model can be tested (see below), there is no search yet.

Planned for v1:

- Hybrid search (meaning plus keywords) over note sections, with filters for folders, tags and properties
- Related notes, and a note's links and backlinks ranked by relevance
- A stable API for other plugins (`api.v1`, npm types package `obsidian-latent`)
- An MCP endpoint with a bearer token, off by default (desktop)
- Fine-grained rules for what gets indexed: excluded content never leaves Latent
- Desktop and mobile; the embedding model runs on your device
- A diagnostic log you can attach to a bug report: a rotating file outside the vault on desktop ("Open log folder" in the settings), a small file in the plugin folder on mobile ("Copy log"). It never contains note content or credentials

## Network use and the embedding model

Latent embeds your notes on your device. It needs a model and a runtime that are not part of the plugin, so the first time you run the command **Latent: Test the embedding model** it downloads them once per device (about 137 MB) and keeps them in the app's own browser storage (IndexedDB), outside your vault and the plugin folder, so no sync service copies them. One copy serves every vault on the device. Nothing is downloaded until you run the command, and nothing is ever sent to these hosts but the request for the file.

Downloads go through Obsidian's own network stack (your operating system's proxy and certificate settings apply), from these hosts only, and every file is checked against a SHA-256 checksum pinned in the plugin before it is used:

| File | Size | From | Licence |
|---|---|---|---|
| Model `onnx/model_quantized.onnx` (granite-embedding-97m-multilingual-r2, int8) | 98 MB | `huggingface.co`, which redirects large files to `us.aws.cdn.hf.co` | Apache-2.0 |
| `tokenizer.json`, `tokenizer_config.json`, `config.json` of the same model | 25 MB | `huggingface.co` (same redirect) | Apache-2.0 |
| ONNX Runtime WebAssembly binary `ort-wasm-simd-threaded.wasm` | 14 MB | `cdn.jsdelivr.net` (the npm package `onnxruntime-web`, pinned version) | MIT |

If your network blocks these hosts, the download fails and the log names each host and the reason. Latent does not host copies of these files.

The command downloads what is missing, loads the model in a background worker (it never starts before you ask), measures load time and speed (on a desktop it uses up to four WebAssembly threads; a device that cannot, such as most phones, uses one and says why), runs a small German and English retrieval check and shows the result in a notice and in the diagnostic log. The log never contains the texts that are embedded.

## License

[MIT](LICENSE)
