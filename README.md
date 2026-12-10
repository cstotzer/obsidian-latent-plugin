# Latent

**Semantic search for your notes, with a stable API other plugins can build on.**

Latent keeps a semantic index of your Obsidian vault on your device and offers it to other plugins through a versioned API, to AI agents through an MCP endpoint (desktop), and to you through a simple search view. Status: early development; you can search your notes (see "Searching") and other plugins can use the API (see "API stability"). The MCP endpoint and the search view are not there yet.

Planned for v1:

- Hybrid search (meaning plus keywords) over note sections, with filters for folders, tags and properties
- Related notes, and a note's links and backlinks ranked by relevance
- A stable API for other plugins (`api.v1`, npm types package `obsidian-latent`)
- An MCP endpoint with a bearer token, off by default (desktop)
- Fine-grained rules for what gets indexed: excluded content never leaves Latent
- Desktop and mobile; the embedding model runs on your device
- A diagnostic log you can attach to a bug report: a rotating file outside the vault on desktop ("Open log folder" in the settings), a small file in the plugin folder on mobile ("Copy log"). It never contains note content or credentials

## What gets indexed

You decide which notes Latent may index, in the **Index scope** group of Latent's settings. Only Markdown notes (`.md`) are ever in scope; images, PDFs and canvases are not. Notes that are not in scope are never read, embedded, stored or returned.

**Include rules** and **Exclude rules** are two text boxes with one rule per line, written as a kind, a colon and a value (the kind in any case). A box is saved, and its rules apply, when you leave it, never while you type. A line that is not a valid rule is shown under the box with its line number and the reason, stays in the box so you can correct it, and is not used.

| Kind | Example | Matches |
|---|---|---|
| `folder` | `folder: Private` | notes inside the folder and its subfolders (not `Private notes/`), case-sensitive |
| `glob` | `glob: **/*.secret.md` | notes whose whole path matches the pattern, case-sensitive; `*` stays inside one folder, `**/` goes through any depth, `{a,b}` and `[ab]` work; `*.md` alone matches only top-level notes; extended patterns like `+(…)` and a leading `!` are not supported |
| `tag` | `tag: #secret` | notes with the tag in their frontmatter or text, any case, with or without `#`; `#secret` also matches `#secret/hr` but not `#secretive` |
| `property` | `property: draft` or `property: share-with-ai = true` | notes whose frontmatter has the property, or has it equal to the value (text compared without case, numbers as numbers, a list property holds it); property names are compared without case |

- An empty **Include rules** list includes every note; with include rules, a note needs to match at least one.
- **Exclusion always wins**: a note that matches an exclude rule is out, even when an include rule matches it.
- While Obsidian is still reading a note's tags and properties, a note that a tag or property rule could decide is not counted in scope and the settings say how many are not decided yet.
- **Use Obsidian's excluded files** (on by default) also leaves out what is listed in Obsidian's Settings → Files and links → Excluded files, with Obsidian's own matching: a plain entry is a case-insensitive prefix (`Archive` also excludes `Archive old/`), unlike Latent's `folder:` rule, which is case-sensitive and ends at a folder boundary. If this version of Obsidian does not let Latent read that list, no note is in scope and the settings say so; turn the toggle off to use only your rules.
- The settings show how many notes are in scope, for example "312 of 1,204 notes in scope".
- **Indexed properties** and **Returnable properties** are two separate lists of property names (separated by commas, any case), empty by default: the first names the properties that are embedded with a note's sections, the second the properties that may be returned in results. They do not change which notes are in scope.
- The log (source `index-scope`) records how many rules and notes there are and which lines are invalid; it names a rule's folder, glob, tag or property only at debug level, and never a note's path or content at info or warn.

## Building the index

The embedding model has to be on the device first (next section); indexing never downloads anything.

On a computer the index keeps itself up to date: Latent builds it, follows the notes you create, edit, rename and delete (a few seconds after the last change), and checks the whole vault again when Obsidian starts and every 30 minutes. The switch **Index on this device** in the **Index** group decides this per device; it is on by default on a computer and off by default on phones and tablets, and it is not synced. Switched off, the index stays as it is, except that deleted notes and notes that left the scope are still removed and renames are still applied.

**Pause** (or the command **Latent: Pause indexing**) stops indexing until you select **Resume** or restart Obsidian. You can also build by hand, on desktop and on phone: **Build index** in the **Index** group, or the command **Latent: Build the index**. A notice shows the progress of a build by hand and of the first build into an empty index, and **Cancel** stops after the current batch and keeps the notes already indexed.

A build splits each note in scope into sections at its headings and embeds them on your device. What is embedded with each section: the note's title, aliases, tags, the heading path and the section's text, without comments and embedded files. A property is embedded only when its name is listed in **Indexed properties**. Notes that are not in scope are never read. When you change the scope, notes that left it are removed from the index at once; notes that entered it are indexed shortly after, or at your next build where **Index on this device** is off.

The index is kept on this device, in the app's own browser storage (IndexedDB), and loaded again when Obsidian starts. It is not synced and nothing of it is written to your vault or the plugin folder, so each device builds its own. Building again only does what is needed: a note whose file did not change is not read, and in a changed note only the changed sections are embedded. **Delete index on this device** (in the **Index** group, or the command **Latent: Delete the index on this device**) removes it; your notes and the embedding model are not touched. If you remove the embedding model, the index is kept, but semantic search is not available on that device until the model is back.

## Searching

The command **Latent: Search notes** (desktop and phone) searches the notes in scope by meaning and by keywords, section by section. Type, pick a result with Enter or a click, and the note opens at that section. Words are found regardless of case and accents, also by their beginning and with a small typo.

The dialog says **Keyword search only** when results come from words alone: while the embedding model is not on the device, cannot be loaded or no vectors are built yet (also for the short moment the model is loading). Keyword search works on every device, also with **Index on this device** off: for it, Latent reads the notes in scope when Obsidian starts and keeps their words in memory only, never on disk. **Pause** stops that reading too. With **Index on this device** off, vectors are only as current as your last build.

Notes that are not close enough to your search are left out, so you may get only a few hits, or **No notes match closely enough.** Set how strict this is with **Result cutoff** in Latent's settings, group **Search**: **Off** always shows the closest notes, even when none is about your search; **Loose**, **Normal** (the default) and **Strict** show fewer, closer notes as they get stricter. It also applies to related notes and to plugins that search through Latent.

**Partial: some notes are not indexed yet** means the results may miss notes that are still being read or embedded.

### The search panel

**Latent: Open search view** (or the ribbon icon **Open Latent search**) opens a search panel in the right sidebar (on a phone, in the right drawer), next to the note you are reading. Type, and the hits appear as you stop typing: each shows the note, its heading path, a piece of the text and a bar for how close it is to the best hit; click one, or press Enter, and the note opens at that section (Ctrl or Cmd with a click or Enter: in a new tab). Above the hits, **Notes named like this** lists up to three notes whose title, alias or path looks like what you typed, so a half-remembered name finds the note even while the index is still building. When nothing is close enough, the panel says **No notes match closely enough.** and **Show weaker matches** repeats the search once without the result cutoff.

**+ Filter** adds a chip: a tag, a folder or a property (name, comparison and value). Chips are typed, never suggested, and all of them must match. A chip that Latent refuses (for example a property that is not in **Returnable properties**) is marked with the reason. If you defined **Search scopes**, a picker next to the chips narrows the search to one. The line at the bottom shows what the index is doing and how many notes and sections it holds. The panel uses only what Latent's public API returns, so excluded notes never show in it. It keeps your query, chips and scope in Obsidian's workspace file (`.obsidian/workspace.json`), not in Latent's settings.

### Search scopes

A **search scope** gives a part of your vault a name, so a plugin or an AI tool can search just that part by name without knowing your folders or tags. Define scopes in Latent's settings, in the group **Search scopes**: **Add scope**, give it a name (1 to 40 characters, not the same as another scope's, ignoring case) and a filter. The filter is the same filter the API's `where` option takes, written as JSON, for example `{ "folder": "Wiki/pages" }` or `{ "all": [{ "folder": "Projects" }, { "not": { "tag": "archive" } }] }`. Name and filter are checked when you leave their box. A scope with a problem is still saved and shows what is wrong under its row ("The filter is not JSON.", "The filter names a property that is not in Returnable properties."), and plugins cannot use it until it is fixed. Scopes are stored in the plugin's `data.json`, so they sync with your vault. A scope only narrows a search inside what Latent may index; it never adds notes and it is no access control. Plugins list the scopes and pass one to `search` or `related`, see [docs/api.md](docs/api.md).

## Related notes

The command **Latent: Show related notes** (desktop and phone, while a note is open) lists the notes closest in meaning to the open one, whether or not they are linked. Typing narrows the list. It needs an index with vectors on this device, but not the embedding model: with **Index on this device** off, it answers from your last build, and says **Partial** when notes are missing from it or the open note changed since.

Related notes for a free text, which other plugins get through the API, count only about the first 512 tokens of the text.

## API stability

Other plugins reach Latent through `api.v1`; the guide for them is [docs/api.md](docs/api.md). The plugin's version and the API's version are independent: Latent can go to 2.x while the API stays version 1.

Within a major version the API only grows: new calls, new optional options, new optional result fields, new `supports()` features and new values of open enums. Nothing is renamed, removed or retyped, and no meaning or default changes. A breaking change ships as `api.v2` next to `v1`.

Callers do their part: they ignore fields they do not know, treat an unknown state as not ready and an unknown error code or reason as a failure, and ask `supports()` before using a newer feature.

## Network use and the embedding model

Latent embeds your notes on your device. It needs a model and a runtime that are not part of the plugin, so you download them once per device, from the **Embedding model** group in Latent's settings (button **Download**, with **Import files…**, **Cancel** and **Remove**) or by running the command **Latent: Test the embedding model**, which downloads what is missing (about 137 MB) and keeps them in the app's own browser storage (IndexedDB), outside your vault and the plugin folder, so no sync service copies them. One copy serves every vault on the device. Nothing is downloaded until you press the button or run the command, and a cancelled or interrupted download continues where it stopped. An older plugin version cannot read the updated model cache. Nothing is ever sent to these hosts but the request for the file.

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

If the hosts stay blocked, there are two ways around it, both in the **Embedding model** group.

**Company mirror (endpoints).** Two settings, empty by default, name a repository your company runs. A filled endpoint is tried first for the files it serves and the address above second, so a mirror that fails costs nothing. An endpoint must be an `https` address without a user name, password, query or fragment, so the mirror has to allow reading without a sign-in; a refused value shows the reason under the field and is not saved. A change applies from the next download, and parts already stored are kept. Every file is still checked against its pinned checksum.

- **Hugging Face endpoint**: the `HF_ENDPOINT` address of a Hugging Face mirror, for example an Artifactory remote repository of type Hugging Face (`https://company.jfrog.io/artifactory/api/huggingfaceml/hf-remote`) or a Nexus Hugging Face proxy (`https://nexus.example.com/repository/hf-proxy`). Latent requests `<endpoint>/<org>/<model>/resolve/<commit>/<path>` for the four model files, at the pinned commit. Artifactory documents `resolve/<full commit>`; Nexus does not document it, so if your Nexus does not serve a commit address the download falls back to `huggingface.co`, or you import the files.
- **Runtime file endpoint**: a generic remote repository of `https://cdn.jsdelivr.net` (for example `https://company.jfrog.io/artifactory/jsdelivr-remote`), for the runtime file. Latent requests `<endpoint>/npm/onnxruntime-web@<version>/dist/<file>`.

**Import files.** **Import files…** opens your device's file picker; pick the five files below, copied from another device (for example from a computer that can download them). Latent matches each file by its size and checksum, never by its name, so a renamed file works; a file that is not part of the model is listed and ignored, and nothing is requested from the network. The button is not shown while a download runs or when the model is complete. On a phone, copy the five files to the device first (iOS: the Files app, On My iPhone or iCloud Drive; Android: the Downloads folder), then pick them all at once or in several rounds.

| File | Size in bytes | Address |
|---|---|---|
| `model_quantized.onnx` | 97,858,099 | `https://huggingface.co/onnx-community/granite-embedding-97m-multilingual-r2-ONNX/resolve/536a9f241cb3f02a9c5995a1e708c784bd274859/onnx/model_quantized.onnx` |
| `tokenizer.json` | 25,301,671 | `https://huggingface.co/onnx-community/granite-embedding-97m-multilingual-r2-ONNX/resolve/536a9f241cb3f02a9c5995a1e708c784bd274859/tokenizer.json` |
| `tokenizer_config.json` | 12,860 | `https://huggingface.co/onnx-community/granite-embedding-97m-multilingual-r2-ONNX/resolve/536a9f241cb3f02a9c5995a1e708c784bd274859/tokenizer_config.json` |
| `config.json` | 1,215 | `https://huggingface.co/onnx-community/granite-embedding-97m-multilingual-r2-ONNX/resolve/536a9f241cb3f02a9c5995a1e708c784bd274859/config.json` |
| `ort-wasm-simd-threaded.wasm` | 14,264,838 | `https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/ort-wasm-simd-threaded.wasm` |

The command downloads what is missing, loads the model in a background worker (it never starts before you ask), measures load time and speed (on a desktop it uses up to four WebAssembly threads; a device that cannot, such as most phones, uses one and says why), runs a small German and English retrieval check and shows the result in a notice and in the diagnostic log. The log never contains the texts that are embedded.

## License

[MIT](LICENSE)
