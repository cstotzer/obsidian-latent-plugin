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

Latent embeds your notes on your device. It needs a model and a runtime that are not part of the plugin, so you download them once per device, from the **Embedding model** group in Latent's settings (button **Download**, with **Cancel** and **Remove**) or by running the command **Latent: Test the embedding model**, which downloads what is missing (about 137 MB) and keeps them in the app's own browser storage (IndexedDB), outside your vault and the plugin folder, so no sync service copies them. One copy serves every vault on the device. Nothing is downloaded until you press the button or run the command, and a cancelled or interrupted download continues where it stopped. An older plugin version cannot read the updated model cache. Nothing is ever sent to these hosts but the request for the file.

Downloads go through Obsidian's own network stack (your operating system's proxy and certificate settings apply), from these hosts only, and every file is checked against a SHA-256 checksum pinned in the plugin before it is used:

| File | Size | From | Licence |
|---|---|---|---|
| Model `onnx/model_quantized.onnx` (granite-embedding-97m-multilingual-r2, int8) | 98 MB | `huggingface.co`, which redirects large files to `us.aws.cdn.hf.co` | Apache-2.0 |
| `tokenizer.json`, `tokenizer_config.json`, `config.json` of the same model | 25 MB | `huggingface.co` (same redirect) | Apache-2.0 |
| ONNX Runtime WebAssembly binary `ort-wasm-simd-threaded.wasm` | 14 MB | `cdn.jsdelivr.net` (the npm package `onnxruntime-web`, pinned version) | MIT |

If your network blocks these hosts, the download fails and the log names each host and the reason. Latent does not host copies of these files.

### Company networks

A download uses the proxy and the certificate store of your operating system, because Obsidian's network stack does. If it fails, the notice and the log say why and what to try:

- **Certificate error** (a company that inspects TLS traffic): the company's root certificate must be in the operating system's store. On Linux, Obsidian reads the NSS database (`~/.pki/nssdb`), not the system store.
- **Proxy login or refusal**: Obsidian uses the operating system's proxy settings, so sign in to the proxy there, or ask for the three hosts above (`huggingface.co`, `us.aws.cdn.hf.co`, `cdn.jsdelivr.net`) to be allowed.
- **Host not found or blocked**: the same hosts must resolve and be reachable.
- **Timeout**: each part is retried three times; press **Download** again to continue where it stopped.

The command downloads what is missing, loads the model in a background worker (it never starts before you ask), measures load time and speed (on a desktop it uses up to four WebAssembly threads; a device that cannot, such as most phones, uses one and says why), runs a small German and English retrieval check and shows the result in a notice and in the diagnostic log. The log never contains the texts that are embedded.

## License

[MIT](LICENSE)
