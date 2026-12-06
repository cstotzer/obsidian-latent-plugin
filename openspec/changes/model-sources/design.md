# Design: model-sources

## Context

`model-download` (merged as `3b7b217`) built one download service, `ModelDownloads` (`src/core/embedding/downloads.ts`), over `ensureModelFiles` (`src/core/embedding/model-files.ts`). `downloadFile` walks `file.urls` in order; each address gets 3 tries per part, and a failing address hands the file, with its stored parts, to the next one. Files are written through `ModelFileStore.beginWrite` → `append` (one 8 MiB part and the partial record in one IndexedDB transaction) → `commit`, only after the whole-file size and SHA-256 match (`IdbModelStore`, schema v2). One Web Lock per file (`latent-model-download:<sha256>`) keeps two windows from writing one file.

The catalog (`src/core/embedding/catalog.ts`) gives every file one upstream address:

- model, tokenizer and configuration files: `https://huggingface.co/onnx-community/granite-embedding-97m-multilingual-r2-ONNX/resolve/536a9f241cb3f02a9c5995a1e708c784bd274859/<path>`;
- runtime: `https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/ort-wasm-simd-threaded.wasm`.

`MODEL_ID` and `MODEL_COMMIT` are module-private; only the built `urls` are exported. The only stored settings section is `diagnostics`; `src/core/embedding/settings.ts` only places the "Embedding model" group (order 100). The settings tab is declarative (`getSettingDefinitions`); `setControlValue` saves through the section that owns a key and ignores a value the section reads as fallen back. Obsidian's declarative text control has `validate(value)`: a non-empty string rejects the change and shows it below the field; on mount it runs once against the stored value and shows the message without changing the value (`obsidian.d.ts` 1.16.0, `SettingControlBase.validate`, since 1.13.0; Latent's `minAppVersion` is 1.15.1).

## Goals / Non-Goals

**Goals:** two endpoint settings tried before the upstream addresses; endpoint checks (https only, no credentials); an import of the five files from the device on desktop and mobile; a sentence in three hints; log points; the version rule in the docs.

**Non-Goals:** an "only use the endpoint" option, a "Test endpoint" button (pick 4); mapping the mobile failure texts (pick 1); a model setting; any change to the catalog's pinned values; the public API; workflow changes (pick 10).

## Accepted picks

Christoph accepted these ten picks on 2026-12-06 ("Christoph, 2026-12-06, model-sources BRIEF thread": typed "Ok, go!" at 20:00:14Z). Picks 3 and 5 also carry his acceptance of picks 3 and 4 in the model-download BRIEF thread (2026-12-06, "Go as recommended").

| # | Pick | Where it lands |
|---|---|---|
| 1 | Scope: the two endpoints, the import, one sentence in three hints; about 10 tasks, split at 15 into endpoints / `model-import`. Mobile failure texts out | 12 tasks, no split; Non-Goals |
| 2 | No new library: WHATWG `URL`; `<input type="file" multiple>` and `File.slice` (no Node); Electron's dialog and Node `fs` rejected, `p-retry` not needed | D1, D5, Libraries |
| 3 | Section `embedding`, "Hugging Face endpoint" (`HF_ENDPOINT` layout) and "Runtime file endpoint" (jsDelivr layout), empty by default, no migration; filled endpoint first, upstream second, through a pure `addressesFor` in core; `catalog.ts` unchanged; https only; credentials refused; an invalid one shows its reason and is not used; a change applies from the next download, stored parts kept | D1, D2, D3 |
| 4 | No "only use the endpoint" option, no "Test endpoint" button | Non-Goals |
| 5 | "Import files…" (normal button; Download stays the call-to-action), several files, matched by size then SHA-256, 8 MiB slices into the same store, unmatched listed, already stored skipped, refused during a download; README lists the five files | D4, D5, D6 |
| 6 | One sentence in the `certificate`, `host-not-found` and `blocked` hints | D8 |
| 7 | Logging under `embedding-model`, hosts only, import info/warn, file names at debug | D9 |
| 8 | No new ADR; ADR 0003 holds | D10 |
| 9 | Version rule: bump on the branch just before the PR; `0.1.0` → `0.2.0` at ARCHIVE; `AGENTS.md` and `docs/ci-and-releases.md` state it | D11, tasks 5.2 and 6.2 |
| 10 | Beta from the branch at ARCHIVE, `0.2.0-beta.1`, before the bump; a fix after the bump reverts it, cuts the next beta, bumps again | D11, task 6.2 |

## Decisions

Status: every decision below is **Proposed** until gate P, except where it only restates an accepted pick (marked).

### D1. Endpoints: `parseEndpoint` and `addressesFor` (Q2) — Proposed

New file `src/core/embedding/endpoints.ts`, pure, no ports.

```ts
export interface EndpointSettings { readonly huggingFaceEndpoint: string; readonly runtimeEndpoint: string }
export type EndpointCheck =
  | { readonly kind: 'empty' }
  | { readonly kind: 'usable'; readonly base: string; readonly host: string }
  | { readonly kind: 'refused'; readonly reason: EndpointRefusal };
export type EndpointRefusal = 'not-an-address' | 'not-https' | 'credentials' | 'query-or-fragment';
export function parseEndpoint(value: string): EndpointCheck;
export function endpointMessage(reason: EndpointRefusal): string;
export interface Addresses { readonly urls: readonly string[]; readonly endpointHost?: string }
export function addressesFor(file: ModelFile, endpoints: EndpointSettings): Addresses;
```

**`parseEndpoint`** trims the value; empty → `empty`. Otherwise `new URL(value)` (WHATWG, built in on desktop and in the mobile webviews); a throw → `not-an-address`. Then, in this order: `username` or `password` not empty → `credentials` (checked before the scheme, so an `http://user:pw@…` is reported for its credentials, the more serious problem); `protocol !== 'https:'` → `not-https` (iOS refuses plain `http` by App Transport Security, and a plain address would send the model over the network unprotected; the checksum still guards it, but the rule is simpler as https only); `search` or `hash` not empty (also a bare `?`, checked on the raw text) → `query-or-fragment` (a path appended after a query would land inside the query; a token in a query is a credential too). Usable: `base` = `origin` + `pathname` with every trailing `/` removed; `host` = `hostname`.

The messages (shown under the field, D3): "Not a valid address. Enter one like https://repo.example.com/artifactory/api/huggingfaceml/hf-remote.", "Only https addresses are used.", "Must not contain a user name or password. Sign-in is not supported; ask for a mirror that allows reading without it.", "Must not contain a query (?) or a fragment (#)."

**`addressesFor`** maps each upstream address of the file by its host:

- upstream host `huggingface.co` and a usable Hugging Face endpoint → `base` + the upstream `pathname`;
- upstream host `cdn.jsdelivr.net` and a usable runtime file endpoint → `base` + the upstream `pathname`;
- every other host, or an empty or refused endpoint → nothing added.

The result is the endpoint addresses first, then `file.urls` unchanged, without duplicates. `endpointHost` is set when an endpoint address was added. Deriving the path from the upstream address keeps `catalog.ts` unchanged (pick 3) and needs no export of `MODEL_ID`, `MODEL_COMMIT` or `RUNTIME_VERSION`: both layouts are exactly "the upstream path under another base". A test pins the exact addresses for all five files (Evidence).

| Layout | Endpoint (example) | Address for `onnx/model_quantized.onnx` / the runtime |
|---|---|---|
| Hugging Face (`HF_ENDPOINT`), Artifactory | `https://company.jfrog.io/artifactory/api/huggingfaceml/hf-remote` | `…/hf-remote/onnx-community/granite-embedding-97m-multilingual-r2-ONNX/resolve/536a9f241cb3f02a9c5995a1e708c784bd274859/onnx/model_quantized.onnx` |
| Hugging Face, Nexus | `https://nexus.example.com/repository/hf-proxy` | `…/hf-proxy/onnx-community/…/resolve/536a9f2…/onnx/model_quantized.onnx` |
| jsDelivr, generic remote (Artifactory or Nexus) of `https://cdn.jsdelivr.net` | `https://company.jfrog.io/artifactory/jsdelivr-remote` | `…/jsdelivr-remote/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/ort-wasm-simd-threaded.wasm` |
| Self-check (manual check, the same layouts) | `https://huggingface.co`, `https://cdn.jsdelivr.net` | the upstream addresses themselves (deduplicated: one address per file) |

**Redirects.** `requestUrl` follows redirects itself and reports neither the redirect nor the final address. An Artifactory remote set to redirect downloads to cloud storage therefore works as long as the storage answers ranges; the log names the endpoint's host (the address requested), as it names `huggingface.co` today for its `us.aws.cdn.hf.co` redirect. A storage that ignores ranges sends the whole file, which the existing `200` rule accepts (model-download D3).

**Alternatives:** export `MODEL_ID`/`MODEL_COMMIT` and build the endpoint address from them (touches `catalog.ts`, which pick 3 keeps unchanged); keep a query string and insert the path before it (unusual for repository managers, and it invites tokens in the address); accept `http` on desktop only (one rule for every platform is clearer, and iOS refuses it anyway).

### D2. The settings section `embedding` — Proposed (keys and defaults: pick 3)

`src/core/embedding/settings.ts` gains `embeddingSection: SettingsSection<EmbeddingSettings>` with keys `huggingFaceEndpoint` and `runtimeEndpoint`, each a string, default `''`. `read` falls back per field when the stored value is not a string (names the field in `fellBack`, as `diagnosticsSection` does); a string is kept as stored, whatever its content (checks happen at use, D1, D3). `write` returns both keys. `main.ts` adds `embedding: embeddingSection` to `sections` (`Values` gains `embedding: EmbeddingSettings`). New keys with defaults: no migration, `SETTINGS_VERSION` stays 1 (`AGENTS.md` "Settings versions").

`ModelDownloads` gets a new dependency `endpoints: () => EndpointSettings`, which `main.ts` wires to `store.get('embedding')`. It is read at the start of each download (pick 3: a change applies from the next download), never during one.

### D3. Where the fields sit and how a refusal shows (Q1) — Proposed

**Pick: in the "Embedding model" group, after the buttons, no sub-heading; the reason only under the field.**

| Row | Shown | Control |
|---|---|---|
| "Hugging Face endpoint": "A company mirror of Hugging Face (the HF_ENDPOINT address of an Artifactory or Nexus repository), tried before huggingface.co. Leave empty to use huggingface.co only." | always, desktop and mobile | `text`, key `huggingFaceEndpoint`, placeholder `https://repo.example.com/artifactory/api/huggingfaceml/hf-remote`, `validate` |
| "Runtime file endpoint": "A company mirror of cdn.jsdelivr.net (a generic remote repository), tried before cdn.jsdelivr.net for the runtime file. Leave empty to use cdn.jsdelivr.net only." | always, desktop and mobile | `text`, key `runtimeEndpoint`, placeholder `https://repo.example.com/artifactory/jsdelivr-remote`, `validate` |

`validate(value)` returns `endpointMessage(reason)` for a `refused` check, nothing otherwise. Obsidian then shows the reason below the field and does not save the value (the stored value stays the last valid one, possibly empty); on mount it shows the reason for an invalid stored value without changing it (synced from another device or edited by hand). Both platforms show the rows: a phone in a company network needs a mirror as much as a desktop. The declarative API has no sub-heading inside a group, and a separate group would need a second `TabGroupInfo` for one capability (`AGENTS.md`: one group per capability).

Not in the Status row: the Status row says what the model is, and a refused endpoint does not stop a download (upstream is still tried). The download logs one warning per refused endpoint (D9), and a failure message names every host tried, so the user sees whether the endpoint was used.

**Typing.** Obsidian validates each change. While the user types `https://re…` the intermediate values are valid and saved; an intermediate invalid value (`h`, `http://…` on the way to `https://`) shows its reason and is not saved. If the user leaves the field with an invalid text, the stored value is the last valid one: the next time the tab opens, the field shows that value. Accepted as a trade-off (Risks).

**Alternatives:** the reason in the Status row too (mixes two concerns); a `render` row with a hand-made text input and a description that changes (re-implements what `validate` gives, including search and mobile layout).

### D4. The import: core service and port (Q3, Q4) — Proposed

**Port** `src/core/ports/import-file.ts`:

```ts
export interface ImportFile {
  readonly name: string;   // shown in the outcome; logged at debug only
  readonly size: number;
  read(start: number, end: number): Promise<ArrayBuffer>; // [start, end), one slice
}
```

**Core** `src/core/embedding/model-import.ts`: `importModelFiles(entry, picked, ports, log, options)` with the same `ModelFilePorts` (store, sha256, now, lock) and `{ signal, onProgress }` as `ensureModelFiles`. It returns `{ outcome: 'ready' | 'partial' | 'cancelled' | 'elsewhere', imported, skipped, unmatched: { name, size }[], ms }`; it throws only for a store failure (as `StoreFailed` does for a download).

1. `missing = missingFiles(entry, store)`. Picked files are grouped by size against `allFiles(entry)`: a size that no pinned file has → `unmatched` (warn, size only). A size of a pinned file that is complete → `skipped` (D6: "a file already stored is skipped without being read again"). The five pinned sizes are unique (97,858,099; 25,301,671; 12,860; 1,215; 14,264,838 bytes), so a size points to at most one pinned file.
2. For each missing pinned file with candidates (in catalog order; several candidates of one size are tried in pick order until one matches): take its Web Lock (`lockName(file)`; held elsewhere → that file is skipped, outcome `elsewhere` if nothing else is missing); `beginWrite(file)`; a writer with `stored.bytes > 0` (a stopped download) → `discard()` and `beginWrite` again; then read the candidate in `CHUNK_SIZE` (8 MiB) slices, `hash.update` each, `append` each, report progress. At the end: SHA-256 equal → `commit()`; not equal → `discard()`, the candidate goes to `unmatched` (warn `Model import file does not match`, the pinned id and the size), and the next candidate of that size is tried.
3. Cancel (`CancelSignal`): checked before each slice; the file in progress is `discard`ed (an import cannot resume from a picked file, and a partial would mislead the status), files already committed stay.

Memory: one 8 MiB slice is held at a time; `File.slice(start, end).arrayBuffer()` reads only that slice on desktop and in the mobile webviews (Blob.arrayBuffer: Safari 14+, Chrome 76+). Hashing and storing in one pass means a wrong file costs one pass of writes that are then discarded; the alternative (hash first, then read again to store) costs two reads of every right file, the common case.

**Service (Q4). Pick: a mode of the one `ModelDownloads`, not a service of its own.** `ModelDownloads.importFiles(picked): Promise<ImportResult>`:

- refused (`{ outcome: 'refused' }`, debug line) while a download or an import runs in this window; the group hides the button then;
- otherwise it takes the service's one running slot, sets `{ kind: 'importing', receivedBytes, totalBytes, file }` per slice (totalBytes = the sizes of the matched candidates), and ends in `ready`, `missing` (partly there), or `elsewhere`, as a download does; `cancel()` works the same;
- `download()` while an import runs waits for it (chains on the running promise), then downloads what is missing (spec "Self-test during an import").

Sharing the slot gives one place for state, events, cancel and dispose; the notice and the group already follow it. A second window sees nothing of this window's import except through the per-file Web Lock (its download skips the file and shows "Downloading in another window"), the same as for a download.

**Alternatives:** a separate `ModelImport` service sharing only the lock (two states the group and the notice must merge, and a download could start mid-import in the same window); hashing every picked file before writing anything (two passes, D4 above).

### D5. The file picker (Q3) — Proposed

`src/ui/embedding/file-picker.ts`: `pickFiles(doc: Document): Promise<ImportFile[]>` creates a hidden `<input type="file" multiple>` (no `accept`: iOS greys out types it does not know, and `.onnx` is one), clicks it, and resolves on `change` with the picked `File`s mapped to `ImportFile` (`read` → `file.slice(start, end).arrayBuffer()`), or with `[]` when the picker is closed without a choice (`cancel` event; it is also resolved empty when the window regains focus with no `change`, for webviews without the `cancel` event). It is created in the document of the settings window (L-8: Settings opens in its own window on Obsidian 1.15), which the group gets from the row's element (`setting.settingEl.ownerDocument`).

**Mobile.** Obsidian's own mobile app uses `<input type="file">` to open the system's picker on iOS (Obsidian forum report, Evidence); Android's WebView opens a picker only when the host app handles `onShowFileChooser`, which Capacitor's bridge does. Not checked on a device in PROPOSE (no phone build here); the check is "(human, mobile)" on `0.2.0-beta.1` (pick 10, task 6.2). If the picker does not open on a platform, that is a stop for Christoph at that check, not a silent fallback.

**What the user sees.** The group's Status "Importing: 42 of 137 MB"; the notice "Latent: importing the embedding model, 42 of 137 MB", ending "Latent: the model files were imported and the model is ready." or "Latent: 3 files imported; still missing: tokenizer, runtime." and, when files matched nothing, "Not part of the model: notes.zip (2 MB), model.onnx (98 MB)." (name and size; the name is shown, not logged above debug). `context.notice` for a refused import ("A download is running.").

### D6. The Import row — Proposed (button style: pick 5)

| Row | Shown | Control |
|---|---|---|
| "Import files…": "Imports the model files from this device, for example copied from another computer when the download hosts are blocked. Pick the five files listed in Latent's README; they are checked before use." | not ready, not downloading or importing | button, default style |

Download stays the group's one call-to-action (plugin-settings "Buttons in the settings tab follow one style rule"). Cancel is shown while downloading or importing. Remove is hidden while importing.

### D7. Spec delta (Q5)

Added to `embedding-model`: "Mirror endpoints are tried first" (the two settings with names, keys, values and defaults, per `openspec/config.yaml`), "Endpoints are checked before use", "Model files can be imported from the device".

Modified in `embedding-model`: "A file's addresses are tried in order" (endpoint first), "Failures carry a hint" (three hints point to endpoints and import), "One download runs at a time" (the import shares it), "The user downloads the model from the settings" (rows, `importing` status), "The embedding runtime never logs content" (endpoints, import).

Modified in `plugin-settings`: "The settings tab has one group per capability, in a fixed order" (the group shows the endpoint settings; search finds them) and "Buttons in the settings tab follow one style rule" (Import default style).

Not modified: "Files are fetched only through Obsidian's network stack" (endpoints go through `requestUrl` too; the import makes no request), "Files are verified before use" (holds for every source), "Settings start from their defaults" (the new defaults are stated in "Mirror endpoints are tried first"). Exact values (messages, slice size, placeholders) stay in this design.

### D8. Hints — Accepted (pick 6)

`HINTS` in `download-message.ts`: `certificate`, `host-not-found` and `blocked` end with one more sentence: "A company mirror can be set under Hugging Face endpoint and Runtime file endpoint, or the model files can be imported from another device (Settings → Latent → Embedding model)." The other kinds are unchanged.

### D9. Log points — Accepted (pick 7); the table Proposed

Source `embedding-model` for all (ADR 0002, `logger.forSource`), logged in core where it happens. Hosts through `hostOf` (no path, no query). Never an endpoint's value or path, a full address, a credential, an embedded text or a vector.

| Level | Message | Details | Where | Change |
|---|---|---|---|---|
| info | `Model file addresses include an endpoint` | file, host (the endpoint's) | `ModelDownloads.run`, per missing file with an endpoint address | new |
| warn | `Endpoint not used` | setting (`huggingFaceEndpoint` / `runtimeEndpoint`), reason (`not-an-address`, `not-https`, `credentials`, `query-or-fragment`) | `ModelDownloads.run`, once per download per refused endpoint | new |
| warn | `Model file download failed on a host`, `Model file part failed` | host is now also the endpoint's host | `model-files.ts` | unchanged lines, new hosts |
| info | `Model import started` | picked (count), bytes | `importModelFiles` | new |
| debug | `Model import file picked` | name, size | `importModelFiles` | new |
| warn | `Model import file matches nothing` | size | `importModelFiles` | new |
| warn | `Model import file does not match` | file (pinned id), size | `importModelFiles` (size matched, checksum did not) | new |
| info | `Model file imported` | file, bytes, ms, hashMs | `importModelFiles` | new |
| info | `Model import skipped a stored file` | file | `importModelFiles` | new |
| info | `Model import in another window` | file | `importModelFiles` (lock held) | new |
| info | `Model import cancelled` | file, bytesRead | `importModelFiles` | new |
| info | `Model import finished` | picked, matched, skipped, unmatched (counts), bytes, ms, outcome | `importModelFiles` | new |
| debug | `Model import refused` | (none) | `ModelDownloads.importFiles` | new |

Redaction: the guard sees details only; `name` (a file name) is not a credential, but it can say something about the user's folders, hence debug only. Each log point gets a recording-log test (source, level, text, no `/` or `?` in a host, no endpoint value).

### D10. ADR 0003 holds; no new ADR — Accepted (pick 8)

- Every network byte still comes through `RequestUrlFetcher` on the main thread: an endpoint is one more address in the same list, fetched the same way. The worker still fetches nothing.
- Imported bytes come from a file the user picks, read on the main thread; no network request.
- Every file, downloaded from any address or imported, is checked against its pinned size and SHA-256 before `commit`; a mismatch discards it.
- ADR 0003 itself foresees both: the ordered address list "so that a later change can put another address in front", and "a copied offline model folder" as the import. Nothing here binds another capability, so no ADR.

### D11. Version and beta — Accepted (picks 9, 10)

APPLY's task 5.2 updates `AGENTS.md` "Releases" (replaces "Do not bump versions inside OpenSpec changes" with the rule: every PR bumps the version semantically on its branch as the last commit before the PR, and reports it; a beta for a phone check is cut from the branch before the bump) and `docs/ci-and-releases.md` (the "Stable" row: the bump comes with the change's PR, not a separate `chore/release-*` PR; "Beta from a branch": cut before the bump). `openspec/config.yaml`'s tasks rule "Do not bump versions in manifest.json or package.json" contradicts pick 9; task 5.2 aligns it (Findings).

ARCHIVE's task 6.2: push the branch, `gh workflow run release.yml --ref feat/model-sources -f version=0.2.0-beta.1` (after checking the tags), report it; then bump `package.json`, `package-lock.json`, `manifest.json` to `0.2.0` and add `"0.2.0": "1.15.1"` to `versions.json` as the last commit. A fix after the phone check reverts the bump, cuts `0.2.0-beta.2`, bumps again.

### Libraries considered

| Need | Choice | Reason |
|---|---|---|
| Parse an endpoint | WHATWG `URL` (built in) | Desktop and mobile webviews; no library needed (pick 2) |
| Pick files | `<input type="file" multiple>` (built in) | Desktop and mobile; Electron's `dialog` and Node `fs` rejected: desktop only (pick 2) |
| Read a file in slices | `Blob.slice` + `arrayBuffer()` (built in) | Bounded memory on every platform |
| SHA-256 | `@noble/hashes` 2.4.0 (kept) | The incremental hash of the download, reused |
| IndexedDB | `idb` 8.0.4 (kept) | The same store and writer as the download |
| Retry | none | An import makes no request; the endpoints reuse the download's retry |

### Platform differences

- **Desktop (Windows, macOS, Linux):** the picker is the system's file dialog through Chromium; `requestUrl` follows the OS proxy for the endpoint as for upstream.
- **iOS:** only `https` (App Transport Security; D1 refuses `http` everywhere). The picker is the Files app sheet; the five files must be in Files (iCloud Drive or "On my iPhone"). Unchecked here: "(human, mobile)".
- **Android:** the picker is the system document picker through Capacitor's `onShowFileChooser`. Unchecked here: "(human, mobile)".
- **Every platform:** the same core code; settings rows are the same on every platform.

## Risks / Trade-offs

- **The mobile picker is unverified** until the beta. → The "(human, mobile)" check on `0.2.0-beta.1` before the merge (pick 10); a failure is a stop for Christoph.
- **Nexus and `resolve/<commit>`.** JFrog documents downloads at a revision with "the full commit hash"; Sonatype's page names only the endpoint (Evidence). `huggingface_hub`'s `snapshot_download` resolves a branch to its commit and then requests `resolve/<commit>/<file>`, so a proxy that serves that client must answer it, but this is inferred, not checked against a Nexus. → The README says so; the "(human)" company check covers what exists there; the upstream address stays second, so a mirror that answers 404 costs one request per file.
- **An endpoint that answers 200 with an HTML login page** (a repository manager that wants a login): the size does not fit, the address is abandoned with `other`, upstream is tried. The log names the host. No special case.
- **Validate on every keystroke:** a field left with an invalid text keeps the last valid value stored, so the field shows another value the next time (D3). Low cost; the reason was on screen when the user left.
- **A wrong file of a pinned size** is written in full and then discarded (D4); at most the size of that file in writes.
- **Import of a 98 MB file on a phone** takes the time to hash it (about 5 to 10 s, as on resume, model-download Risks) plus IndexedDB writes; progress shows throughout.

## Findings for later changes

- **`openspec/config.yaml` rules** say "Do not bump versions in manifest.json or package.json" (tasks rule) and AGENTS.md said the same; pick 9 replaces it. Task 5.2 updates `AGENTS.md`; the `config.yaml` line is in this change too (same task), because a later PROPOSE would otherwise plan against the rule. Belongs here.
- **Mobile `requestUrl` failure texts** stay unmapped (pick 1): none was recorded. Belongs to a later change once a phone records one (e.g. at the company proxy check); not a gap.
- **Release workflow beta check** (a beta must be newer than the branch's version) forces the "beta before bump" order; changing it is a separate CI change (pick 10). Not a gap.
- **None for L5 or L6.**

No new known gaps.

## Migration Plan

None for settings (new keys with defaults) and none for the cache (imported files are written like downloaded ones). Rollback: an older plugin ignores the two keys and keeps them (plugin-settings "Saved data the plugin does not know is kept").

## Evidence

### Facts the decisions rest on

| Claim | Source (checked 2026-12-06 on `feat/model-sources` at `5f7a9a9`) |
|---|---|
| `origin/main` at `5f7a9a9` (PR 9); local `main` was at `8eab80a` and was fast-forwarded; no open PR; no `feat/model-sources`; no `0.2.0*` tag; `manifest.json`, `package.json` at `0.1.0` | `git fetch`, `git log`, `gh pr list`, `git tag` |
| Dependencies `@huggingface/transformers` 4.3.2, `@noble/hashes` 2.4.0, `idb` 8.0.4, `rotating-file-stream` 3.2.10; the only section is `diagnostics`; `embeddingTabGroup` order 100 | `package.json`, `src/main.ts`, `src/core/embedding/settings.ts` |
| `downloadFile` walks `file.urls`; `MODEL_ID`, `MODEL_COMMIT` are not exported | `src/core/embedding/model-files.ts`, `catalog.ts` |
| Pinned sizes are unique | `catalog.ts` |
| Declarative `validate` rejects and shows a message; runs on mount for a stored value; `minAppVersion` 1.15.1 | `node_modules/obsidian/obsidian.d.ts` 1.16.0 (`SettingControlBase.validate`, since 1.13.0), `manifest.json` |
| `setControlValue` ignores a value the section reads as fallen back | `src/ui/settings/settings-tab.ts` |
| A beta must be newer than the branch's `manifest.json` version | `docs/ci-and-releases.md` "Beta from a branch" |
| `AGENTS.md` "Releases": "Do not bump versions inside OpenSpec changes"; `config.yaml` tasks rule says the same | both files |

### Layouts against the docs (read 2026-12-06)

| Source | What it says |
|---|---|
| [JFrog, Hugging Face repositories](https://docs.jfrog.com/artifactory/docs/hugging-face-repositories) | `HF_ENDPOINT=https://<JFrogPlatformURL>/artifactory/api/huggingfaceml/<REPO_NAME>`; downloads at `revision="<REVISION_ID>"` with the tip to "copy the full commit hash"; token through `HF_TOKEN`, not in the address; Xet unsupported for repositories set to redirect downloads (redirects exist; ranges not mentioned) |
| [Sonatype, Hugging Face with Nexus](https://help.sonatype.com/en/configure-hugging-face-with-nexus.html) | `HF_ENDPOINT=http(s)://<nexus-host>/repository/<repo-name>`; credentials documented inside the address (`<token>:<password>@…`), which D1 refuses; no word on revisions, commit hashes, redirects or ranges; `HF_HUB_DISABLE_XET=1`. Read through a page extract, not verbatim |
| jsDelivr generic remote | A generic remote of `https://cdn.jsdelivr.net` serves the remote's paths under the repository's base; neither page covers jsDelivr (from the brief; not re-checked against a live repository) |
| Obsidian mobile file input | An Obsidian forum report says Obsidian on iOS uses `<input type="file">` to open the system picker ([forum](https://forum.obsidian.md/t/ios-obsidian-and-ios-ipados-privacy-controls/15169)); nothing authoritative for plugins; checked on the beta |

Answer to the brief's question: JFrog documents `resolve` at a full commit hash; Sonatype documents neither way (Risks).

### Requirement → test

| Spec requirement / scenario | Automated test | How else it is checked |
|---|---|---|
| Mirror endpoints are tried first: none, HF, runtime, trailing slash | `tests/embedding-endpoints.test.cjs` (`addressesFor`: exact addresses for all five files per layout, empty, both set, deduplicated self-check) | 6.1 (b) |
| … the endpoint fails; changes between downloads | `tests/embedding-model-files.test.cjs` (endpoint 404 / unreachable → upstream continues after stored parts), `tests/embedding-downloads.test.cjs` (endpoints read at each download start, not during) | 6.1 (a) |
| Endpoints are checked before use | `tests/embedding-endpoints.test.cjs` (`parseEndpoint`: http, credentials incl. `http://u:p@`, query, `?` alone, fragment, not an address, trailing slashes), `tests/embedding-settings.test.cjs` (section read/write, non-string falls back, invalid string kept), `tests/embedding-group.test.cjs` (`validate` messages), `tests/embedding-downloads.test.cjs` (stored invalid → upstream only, one warn) | 6.1 (a) |
| Model files can be imported from the device | `tests/embedding-model-import.test.cjs` (five files, renamed, wrong size, right size wrong checksum, some only, already stored skipped unread, partial discarded, cancel, lock held, no fetcher call, memory: one slice read at a time), `tests/embedding-downloads.test.cjs` (`importing` states, refused during download, download waits for import) | 6.1 (c); "(human, mobile)" |
| A file's addresses are tried in order (modified) | `tests/embedding-model-files.test.cjs` (addresses from the caller) | — |
| Failures carry a hint (modified) | `tests/download-message.test.cjs` (the sentence in three hints, not in the other three) | 6.1 (d) |
| One download runs at a time (modified) | `tests/embedding-downloads.test.cjs` | — |
| The user downloads the model from the settings (modified) | `tests/embedding-group.test.cjs` (rows per state, Import visibility, endpoint rows on both platforms), `tests/plugin-load.test.cjs` (no request at load with endpoints set) | 6.1 |
| The embedding runtime never logs content (modified) | recording-log cases in the tests above (no endpoint value or path, names at debug only) | — |
| plugin-settings: group rows; button styles | `tests/embedding-group.test.cjs`, `tests/settings-tab.test.cjs` | 6.1 |

## Open Questions

Q1 to Q5 are decided above as **Proposed** (D3, D1, D4 and D5, D4, D7) for gate P.

- **Q6 (new). `openspec/config.yaml`'s tasks rule "Do not bump versions in manifest.json or package.json; releases are separate"** contradicts pick 9, which names only `AGENTS.md` and `docs/ci-and-releases.md`. Pick: task 5.2 also rewrites that rule line to the new rule (the bump is ARCHIVE's last commit), since every later PROPOSE reads it. Proposed; Christoph decides at gate P.
