# Design: model-download

## Context

`embedding-runtime` (L2, archived 2026-12-06, design D4 to D6) built the download as `ensureModelFiles` in `src/core/embedding/model-files.ts`. It works over three ports: `RangeFetcher` (adapter `RequestUrlFetcher`, Obsidian's `requestUrl`), `ModelFileStore` (adapter `IdbModelStore`, IndexedDB `latent-model-cache` version 1, stores `files` and `chunks`) and `Sha256Factory` (`@noble/hashes`). Files are fetched in 8 MiB ranges (`CHUNK_SIZE`), each part has a 60 s limit (`PART_TIMEOUT_MS`), the hash is built part by part, and a file is committed only after its size and SHA-256 match the catalog.

What it lacks, seen in the code on `main` at `8eab80a`:

1. Only `SelfTest.measure` calls `ensureModelFiles`. A notice is shown at the start and at the end (`downloadStartedNotice`, `downloadFinishedNotice`), and the `onProgress` callback exists but nothing passes one.
2. `IdbModelStore.beginWrite` deletes whatever an earlier write left (`deleteChunks`), so nothing resumes.
3. `downloadFile` tries each address once. One failed part throws `HostFailed`, and the whole address is abandoned with its staged chunks (`writer.abort()`).
4. `ModelDownloadFailed`'s message is `Could not download <id>: <host>: <reason>; …`, with no hint.
5. Roadmap note 1 ("load 0.0 s" on a second self-test): `SelfTest.measure` times `embedder.load(entry)` with its own clock (`loadStarted` … `now() - loadStarted`). `WorkerEmbedder.load` returns `this.loaded.info` at once when the model is loaded (`worker-host.ts`, `if (this.loaded?.entryId === entry.id) return Promise.resolve(this.loaded.info)`), so the measured time is about 0 ms. The `LoadInfo` it returns still holds the first load's `ms`, but the self-test does not read it.

Obsidian's `requestUrl` buffers each response whole, cannot be aborted, and on desktop rejects with Chromium's `net::ERR_*` text (recorded in Evidence). There is no option to add a certificate or a proxy (`RequestUrlParam` has `url`, `method`, `contentType`, `body`, `headers`, `throw`).

## Goals / Non-Goals

**Goals:** a settings group to download, watch, cancel and remove the model; progress in the group and in a notice; one download shared by every caller; resume after interruption; retry of passing failures; failure messages with a hint per kind; the two roadmap notes.

**Non-Goals:** mirror endpoints and the offline import (moved to `model-sources`, D1); a model setting; WebGPU; automatic downloads; any change to the catalog's pinned values; the public API.

## Accepted picks

Christoph accepted these twelve picks on 2026-12-06 ("Christoph, 2026-12-06, model-download BRIEF thread": "Go as recommended" on the decision card, and typed in the thread at 13:39Z).

| # | Pick | Where it lands |
|---|---|---|
| 1 | Settings group "Embedding model" (status, progress, storage used; Download as call-to-action, Cancel, Remove with confirmation), an updating notice, about 14 tasks, split into `model-download` / `model-sources` above 15 | D1 (split taken), D7, D8 |
| 2 | No new library: retry with backoff in core, the import through the browser's file input and `File.slice` | D4, Libraries; the import moves to `model-sources` |
| 3 | Two endpoint settings in the layouts of company repository managers, tried first, credentials refused | Moved to `model-sources` (D1) |
| 4 | Offline import matched by size and SHA-256 | Moved to `model-sources` (D1) |
| 5 | No model setting in this change | Non-Goals |
| 6 | Downloads only on the user's action; on mobile, the Download row states about 137 MB and warns about mobile data | D2, D8 |
| 7 | Resume (IndexedDB schema v2, a partial record per file, stored parts re-hashed); 3 tries per part on a network error, 5xx or time-out; 4xx or checksum mismatch go to the next address at once; Cancel after the current part | D3, D4 (refinement settled at gate P, Q1 = b), D6 |
| 8 | Failure kinds with hints; PROPOSE records the desktop `requestUrl` texts; mobile texts get the generic hint | D5, Evidence |
| 9 | Logging under `embedding-model`, hosts only, info at file start and end, warn per failed try and address, debug per part and pause | D10 |
| 10 | The two roadmap notes | D9, task 6.2 |
| 11 | No new ADR unless a rule binds later capabilities | D11 |
| 12 | Out: phone run, go/no-go, proxy check, model choice, WebGPU, indexing triggers, version bump, release | Non-Goals, proposal |

## Accepted at gate P

Christoph accepted D2 to D11 on 2026-12-06 at the model-download gate P: "B" in the project chat at 14:27:26Z, answering the coordinator's "go UPDATE-1 with b (or a or c)" (recorded in the runs file, row 3). That is: D2, D3 and D5 to D11 as changed by UPDATE-1 (D3's resume rule and whole-file `200`, the Mobile scenario's size in D8), and D4 with option (b) for its refinement: certificate, proxy-login and proxy-refused failures end the address at once, a name that does not resolve keeps its 3 tries. No ADR (D11).

## Decisions

### D1. The split (pick 1): `model-download` now, `model-sources` later

**Accepted (pick 1, the split rule).** With every item in, the plan came to about 20 tasks. Endpoints need a settings section, URL validation, a credentials check, an address function and tests. The import needs a file input adapter, size and SHA-256 matching, sliced writes and a mobile check. Together they add about 6 tasks to the 14 below. As pick 1 says, this change keeps the UI, progress, cancel, resume, retry, hints, remove and the two notes. `model-sources` gets:

- the settings section `embedding` with "Hugging Face endpoint" and "Runtime file endpoint" (pick 3; Q3 of the brief);
- `addressesFor(file, endpoints)` putting a filled endpoint in front of the catalog's `urls`;
- the offline import (pick 4; Q4 of the brief: the file input in the iOS and Android webviews, slices of a 98 MB `File`);
- one sentence in each failure hint pointing to the endpoints and the import (D5 leaves room for it).

This change prepares for it. The download loop already takes a file's address list as given (`file.urls`), and the import can write through the same resumable writer (D3).

### D2. One download service in core (Q1)

**Accepted by Christoph on 2026-12-06, model-download gate P.** A new `ModelDownloads` class in `src/core/embedding/downloads.ts`, created once in `main.ts` and shared by the settings group, the notice and the self-test. It owns:

- **The state** (`DownloadState`): `{ kind: 'checking' }`, `{ kind: 'missing', storedBytes, totalBytes }` (not downloaded, or partly downloaded when `storedBytes > 0`), `{ kind: 'downloading', receivedBytes, totalBytes, file }`, `{ kind: 'ready', storedBytes }`, `{ kind: 'failed', failure, storedBytes, totalBytes }` (with the `FailureSummary` of D5), `{ kind: 'elsewhere', file }` (another window holds the file, D3). `storedBytes` is the storage used.
- **Events** through the existing `Emitter` (`src/core/events/emitter.ts`): one event type, `state`, with the new state. Listeners subscribe and get back a function that removes them. The notice presenter subscribes for the plugin's lifetime. The settings tab subscribes while it is shown (D8).
- **`refresh()`**: reads the store (`usage`, D3) and sets `missing` or `ready`. It is called once, lazily, when the group or the self-test first asks, never at plugin load (pick 6: reading IndexedDB at load is cheap, but nothing needs it then).
- **`download()`**: returns the running download's promise if there is one (join), or starts one. It resolves to `{ outcome: 'ready' | 'cancelled' | 'failed' | 'elsewhere', … }`. It never throws, because callers show the outcome.
- **`cancel()`**: sets the cancel signal of D6.
- **`remove()`**: refused while a download runs (the group hides the button, and a call is ignored with a debug line). Otherwise it calls `store.remove(file)` for every file of the entry, partials included (D3), logs `Model files removed` and sets `missing`. A model loaded in the worker keeps running: the worker holds its own copy in memory, and stopping it would make `WorkerEmbedder` unusable (`dispose` is final). The next load after a restart finds the files missing.
- **`dispose()`** on unload: sets the cancel signal, drops the listeners, and makes later calls no-ops. The part in flight cannot be aborted (`requestUrl`). When it arrives after the unload, it is **not** written: the download loop checks the signal before each write. Only whole parts are ever stored, so nothing is half-written.

The self-test (D9) calls `download()` and reads the outcome. A second window or vault is a second plugin instance with its own service. They share the IndexedDB cache, and D3's lock keeps them from writing the same file twice.

Alternatives: let the settings group call `ensureModelFiles` directly (two callers, two progress paths, no join); keep the state in the UI (the self-test could not show it).

### D3. Resume: IndexedDB schema v2 and a partial record (Q2)

**Accepted by Christoph on 2026-12-06, model-download gate P** (with the resume rule and the whole-file `200` of UPDATE-1).

**Schema.** `latent-model-cache` goes to version 2 with a third store, `partials` (key: the file's SHA-256; value `{ sha256, size, chunkCount, bytesStored, updatedAt }`). `upgrade(db, oldVersion)` creates `files` and `chunks` only when `oldVersion < 1` and `partials` when `oldVersion < 2`. Complete files of version 1 stay as they are. Chunks that an interrupted version 1 write left have neither a `files` nor a `partials` record. The first `beginWrite` for that file deletes them, as today.

**Writes.** A part is stored in one IndexedDB transaction over `chunks` and `partials`: the chunk `[sha256, index]` and the updated partial record are put together. Either both are there or neither is, so a reload between two parts leaves a consistent partial. `commit` puts the `files` record and deletes the `partials` record in one transaction.

**Port.** `ModelFileStore` (`src/core/ports/model-file-store.ts`) changes as follows:

- `beginWrite(file)` returns a `ModelFileWriter` with `stored: { chunks, bytes }`: what a partial record says is already there, or zeros. With no partial record, any chunks left for the file are deleted first, as today.
- `readStoredChunk(index): Promise<ArrayBuffer>` reads one stored chunk, so core can re-hash it.
- `append(chunk)` (now atomic with the partial record) and `commit()` stay.
- `abort()` is split in two. `discard()` deletes the chunks and the partial record (checksum mismatch, a resume that does not check out). `release()` keeps them (cancel, an address that fails, unload).
- `usage(files): Promise<{ complete: number; partial: number }>` gives the bytes stored for the given files, for the status and the storage used.
- `remove(file)` deletes the `files` record, the `partials` record and the chunks.

**Resume in core.** `downloadFrom` gets the writer, and if `stored.bytes > 0` it checks the partial before trusting it:

- every stored chunk but the last is `CHUNK_SIZE` long; the last is at most `CHUNK_SIZE` long, or the whole file when a host answered `200` with it in one chunk (the last part of a file is shorter: `Math.min(position + CHUNK_SIZE, file.size)`);
- the chunks add up to `stored.bytes`, and `stored.bytes` is at most the file's size;
- every chunk must be readable;
- the parts are hashed again in order into a fresh SHA-256.

`@noble/hashes` cannot save a hash's state, so re-hashing is the only way to continue an incremental hash. If any check fails, it calls `discard()` and starts at byte 0. When `stored.bytes` equals the file's size (a crash, reload or app kill between the last `append` and `commit`), no request is made: it goes straight to the final size and checksum check, which commits the file or discards it. Otherwise it requests the next range from `stored.bytes` on. The final size and checksum check is the same as today. A mismatch calls `discard()` and logs both digests, and the next address starts from 0, as ADR 0003 asks ("a mismatch discards everything received for it"). A partial may hold parts from different addresses: that is safe, because only the whole-file checksum decides.

A host that ignores ranges may answer `200` to any part, also to the first range requested on a resume. A `200` whose length equals the file's size discards the partial (`discard()`, warn `Model file partial discarded` with reason `host sent the whole file`) and is used as the whole file: it is hashed from a fresh SHA-256, stored as one chunk and verified as a whole. A `200` with any other length does not fit the request and fails the address with no retry. Both pinned hosts answer ranges (`206` recorded in Evidence); the rule matters for a partial from one host resumed on another that ignores ranges (mirrors in `model-sources`).

**Two windows (and two vaults) on one device.** They share the cache, keyed by checksum. A new port `DownloadLock` (`src/core/ports/download-lock.ts`, `tryAcquire(name): Promise<(() => void) | null>`) holds one lock per file while it is downloaded, named `latent-model-download:<sha256>`. The adapter `src/adapters/embedding/download-lock.ts` uses the Web Locks API (`navigator.locks.request(name, { ifAvailable: true }, …)`), which is shared by every window of the app's origin and released by the browser when a window closes or crashes. When the lock is held elsewhere, that file is skipped, the download ends with `elsewhere`, and the status says "Downloading in another window". The user selects Download again when that window is done; the file is then complete and is not fetched again. Without `navigator.locks` (a webview too old for it, logged once at debug) the lock always succeeds. Mobile has one window, so the risk left is two desktop windows with an Electron too old for Web Locks, which Obsidian 1.12 and later do not ship. `commit` keeps today's check: a `files` record written by another window wins, and its bytes are identical.

**Remove while another window downloads:** `remove` deletes the partial under that window's feet. That window's next `append` writes into a partial record that no longer exists. `append` recreates it from the chunks it knows about, and the final checksum still decides. This is a rare race with a safe outcome; it is not prevented.

Alternatives:

- **Keep the hash state in the record:** not possible with `@noble/hashes`; a hand-written SHA-256 with an exportable state is a new library in all but name.
- **A lease timestamp in the partial record instead of Web Locks:** needs a heartbeat and a stale-lease time, and a crashed window blocks for that time.
- **Wait for the other window's lock:** a status with no progress and no end.

### D4. Retry per part (pick 7)

**Accepted (pick 7); the refinement below accepted by Christoph on 2026-12-06, model-download gate P, option (b).** A pure function in core, `src/core/embedding/retry.ts`:

- `PART_TRIES = 3`: one try and two more.
- Pauses before the second and the third try: `RETRY_PAUSES_MS = [2_000, 6_000]`, each scaled by a factor from 0.8 to 1.2 taken from an injected `random()`, so two windows do not retry in step. Tests pass a fixed `random`.
- `retryPause(attempt, random)` returns the pause in milliseconds, or `null` when the tries are used up.
- The pause is a cancellable wait on the `Timers` port (`src/core/embedding/model-files.ts` already has `Timers`): cancel ends it at once (D6).

What is retried comes from the failure's kind and code (D5):

- **Retried:** no answer within `PART_TIMEOUT_MS` (60 s, unchanged), `net::ERR_CONNECTION_TIMED_OUT`, `ERR_TIMED_OUT`, `ERR_CONNECTION_RESET`, `ERR_CONNECTION_CLOSED`, `ERR_CONNECTION_ABORTED`, `ERR_CONNECTION_REFUSED`, `ERR_NETWORK_CHANGED`, `ERR_INTERNET_DISCONNECTED`, `ERR_NETWORK_IO_SUSPENDED` (a suspended app), `ERR_EMPTY_RESPONSE`, a name that does not resolve (`ERR_NAME_NOT_RESOLVED`, `ERR_NAME_RESOLUTION_FAILED`) and `ERR_ADDRESS_UNREACHABLE`, HTTP 5xx and 429, and **any rejection whose text is not recognised** (mobile texts are unknown).
- **Not retried; the address is abandoned at once:** HTTP 4xx other than 429 (pick 7), a checksum mismatch (pick 7), a response that does not fit the request (wrong `Content-Range`, a `200` or `206` of the wrong length: the host will answer the same way again), and failures that a retry cannot fix: certificate errors (`ERR_CERT_*`, `ERR_SSL_*`), a proxy that wants a login (HTTP 407, `ERR_PROXY_AUTH_*`, `ERR_UNEXPECTED_PROXY_AUTH`) and a proxy that refuses the host (`ERR_TUNNEL_CONNECTION_FAILED`, `ERR_BLOCKED_BY_*`).

The refinement (accepted by Christoph on 2026-12-06, model-download gate P: "B"). Pick 7 says "a network error" is retried. Read literally, a certificate error is one, and retrying it costs 8 s per address and two more warnings with no chance of success; the same holds for a proxy's login and refusal. A name that does not resolve keeps its 3 tries: of these failures it is the only one that can pass on its own (a Wi-Fi switch, a VPN still connecting, a captive portal), and with one address per file, ending the address ends the whole download. Retrying it costs at most 8 s of pauses per file; a company DNS block still fails, with the `host-not-found` hint.

The cost of a part that fails on every try is at most 3 × 60 s plus 8 s.

Alternative: `p-retry` (rejected, pick 2: ESM-only with an `AbortController` model for about 20 lines of logic).

### D5. Failure kinds and hints (pick 8)

**Accepted (pick 8); the mapping table accepted by Christoph on 2026-12-06, model-download gate P.** A pure function `classifyFailure(input)` in `src/core/embedding/failures.ts`. Its input is `{ status?: number; reason: string; timeout?: boolean; mismatch?: boolean }` and it returns `{ kind, retry }`. `kind` is one of `certificate`, `proxy-login`, `host-not-found`, `blocked`, `timeout`, `other`. The kind decides the hint; `retry` feeds D4. Every `host-not-found` text, `ERR_ADDRESS_UNREACHABLE` included, has `retry` true; `certificate`, `proxy-login` and `blocked` have `retry` false; `timeout` has `retry` true; `other` has `retry` true except for HTTP 4xx, a checksum mismatch and a response that does not fit (D4).

| Kind | Matched by | Hint (shown text) |
|---|---|---|
| `certificate` | `net::ERR_CERT_*`, `net::ERR_SSL_*`, `ERR_BAD_SSL_CLIENT_AUTH_CERT` | "The connection's certificate is not trusted. Behind a company proxy that inspects TLS, the company's root certificate must be in the operating system's certificate store (on Linux: the NSS database `~/.pki/nssdb`). Ask your IT department for it." |
| `proxy-login` | HTTP 407, `net::ERR_PROXY_AUTH_*`, `net::ERR_UNEXPECTED_PROXY_AUTH` | "A proxy asked for a login. Obsidian uses the operating system's proxy settings; sign in to the proxy there or ask your IT department." |
| `host-not-found` | `net::ERR_NAME_NOT_RESOLVED`, `net::ERR_NAME_RESOLUTION_FAILED`, `net::ERR_ADDRESS_UNREACHABLE`, `net::ERR_INTERNET_DISCONNECTED` | "The host could not be reached. Check the internet connection; in a company network the host may be blocked." |
| `blocked` | HTTP 403, `net::ERR_TUNNEL_CONNECTION_FAILED`, `net::ERR_BLOCKED_BY_*` | "The host was refused, likely by a network filter. Your IT department can allow the hosts listed." |
| `timeout` | Latent's part limit, `net::ERR_CONNECTION_TIMED_OUT`, `net::ERR_TIMED_OUT` | "The host did not answer in time. Try again later; on a slow or filtered network, ask your IT department." |
| `other` | everything else, including every unrecognised mobile text, other HTTP statuses, checksum mismatch, a response that does not fit | "Check the network connection and Latent's log for details." |

**The message.** `ModelDownloadFailed` gains a `summary: FailureSummary` (`{ file, kind, hint, attempts: { host, reason, kind }[] }`). The kind is the one of the last address tried, because that is the address the user can fix last. The text shown is "Could not download <file>: <host>: <reason>; <host>: <reason>. <hint>". It appears in the failed state of the group, the final text of the notice and the self-test's failure notice (`failedNotice('download', …)`).

The hint texts live in `src/core/embedding/download-message.ts`, next to the progress texts (D7), so they are tested without Obsidian. `model-sources` appends one sentence (endpoints and import) to the hints of `host-not-found`, `blocked` and `certificate`.

A 403 from the origin itself (for example a removed file) is also `blocked`. The hint stays true, because the host refused. A real proxy 407 or filter may surface differently than recorded here: Chromium answers a proxy's refusal of `CONNECT` with `ERR_TUNNEL_CONNECTION_FAILED`, not the status. Christoph's "(human)" proxy check records what his network gives (tasks 7.2).

### D6. Cancel and unload

**Accepted (pick 7); details accepted by Christoph on 2026-12-06, model-download gate P.** A `CancelSignal` (`{ cancelled: boolean }`, set by `ModelDownloads.cancel()` and `dispose()`) is passed down to `ensureModelFiles`. It is checked:

- before each part request;
- after a part arrives, before its write (after `dispose()` nothing is written; after `cancel()` the part is still written, since it arrived and checks out);
- before each retry pause; during a pause, a cancel resolves the wait at once.

A cancelled download calls `writer.release()`, logs `Model download cancelled` (info, with file and bytes stored), and ends as `missing` with `storedBytes > 0` (shown as "partly downloaded"). Cancel during the re-hash of a resume stops after the current chunk.

### D7. Progress and the notice

**Accepted by Christoph on 2026-12-06, model-download gate P.** `ensureModelFiles` reports progress over all missing files: `totalBytes` is the sum of their pinned sizes, and `receivedBytes` starts at the bytes resumed and grows by each stored part. The service turns it into `downloading` states.

The notice presenter, `src/ui/embedding/download-notice.ts` (a new folder under `src/ui/`; the `src/ui/**` lint block covers it), subscribes to the service:

- on the first `downloading` state it opens `new Notice(text, 0)` (stays open);
- it calls `setMessage` on each later state ("Latent: downloading the embedding model, 42 of 137 MB");
- on `ready`, `failed`, `missing` after a cancel, or `elsewhere`, it sets the final text and hides the notice after 8 s (through `Timers`).

That is about 17 updates for the 137 MB, one per 8 MiB part, so there is no throttle. The texts are pure functions in `src/core/embedding/download-message.ts` (megabytes as `formatSize` gives them, moved there from `self-test-message.ts`). L2's `downloadStartedNotice` and `downloadFinishedNotice` are removed, because the presenter replaces them for the self-test too.

### D8. The settings group "Embedding model"

**Accepted by Christoph on 2026-12-06, model-download gate P.** `src/ui/settings/embedding-group.ts`. `embeddingTabGroup` in `src/core/embedding/settings.ts` holds `{ id: 'embedding-model', heading: 'Embedding model', order: 100 }`, so the group comes before "Diagnostics" (900). There is no `SettingsSection`: no setting is stored in this change.

Rows (`definitions(context)`, reading `context.embeddingModel`):

| Row | Shown | Control |
|---|---|---|
| "Status": `granite-embedding-97m-multilingual-r2 (int8)`, then "Not downloaded" / "Partly downloaded (42 of 137 MB)" / "Downloading: 42 of 137 MB" / "Ready" / "Failed: <message with hint>" / "Downloading in another window"; and "Storage used: 137 MB" | always | `render`: a text element the group updates from state events |
| "Download" ("Continue the download" when partly downloaded): desc on desktop "Downloads the model (about 137 MB) once for this device. It is kept outside the vault."; on mobile it adds "This may use mobile data." | not ready, not downloading | button, call-to-action style |
| "Cancel": "Stops after the current part. The parts already stored are kept." | downloading | button, default style |
| "Remove": "Deletes the model from this device. The next download fetches it again." | something stored, not downloading | button, warning style; confirmation dialog `src/ui/settings/confirm-modal.ts` (new: an Obsidian `Modal` with "Remove" in warning style and "Cancel") |

**Updates while shown.** The context gains `embeddingModel: EmbeddingModelActions`: `state()`, `subscribe(listener)`, `download()`, `cancel()`, `remove()`. `LatentSettingTab` overrides `display()`: it calls `super.display()`, then `refresh()` once and subscribes. Each state change calls `refreshDomState()` (re-evaluates `visible`) and updates the status text. `hide()` unsubscribes. Under L-8 (Settings opens in its own window on Obsidian 1.15) the status element lives in that window's document; the group only writes its `textContent`, so no `document` lookup is needed.

`context.notice` reports a refused action ("A download is running."). The size in the Download row comes from the catalog (`allFiles(DEFAULT_MODEL)`, 137,438,683 bytes, about 137 MB today), never hard-coded; the spec only says the row states the download size.

### D9. The self-test

**Accepted by Christoph on 2026-12-06, model-download gate P.**

- **Download.** `SelfTestDependencies.files` is replaced by `downloads: ModelDownloads`. Step 1 calls `downloads.download()`. `ready` continues; `cancelled` fails the step with "the download was cancelled"; `failed` fails it with the summary's message (hint included); `elsewhere` fails it with "the model is being downloaded in another window; run the test again when it is done". `downloaded` and `downloadMs` in the result come from the outcome. The "already running" rule is unchanged.
- **Already loaded (roadmap note 1).** `LoadInfo` (`src/core/ports/embedder.ts`, internal, not the public API) gains `alreadyLoaded?: boolean`. `WorkerEmbedder.load` returns `{ ...this.loaded.info, alreadyLoaded: true }` when the model is loaded. `SelfTest` keeps `firstLoadMs`, its own wall-clock time of the load that actually ran in this session (falling back to `info.ms` when another caller loaded the model). On `alreadyLoaded`, `loadMs` is that first time, the result gets `alreadyLoaded: true`, the log line holds both, and the notice says "already loaded (first load 3.2 s)" instead of "load 3.2 s". The load-time criterion uses the first load's time.

### D10. Log points (pick 9)

**Accepted (pick 9); the table accepted by Christoph on 2026-12-06, model-download gate P.** Source `embedding-model` for all (ADR 0002, `logger.forSource`). Hosts through `hostOf` (no path, no query: Hugging Face's redirect addresses carry signatures). Never a full URL, never a text, never a vector.

| Level | Message | Details | Where | Change |
|---|---|---|---|---|
| info | `Model file download started` | file, host, size, `resumedFrom` (bytes, 0 when new) | `downloadFrom` | adds `resumedFrom` |
| info | `Model file downloaded` | file, host, bytes, ms, hashMs, `resumedFrom` | `downloadFrom` | adds `resumedFrom` |
| debug | `Model file part downloaded` | file, part, of, ms | `downloadFrom` | unchanged |
| info | `Model file resume checked` | file, chunks, bytes, hashMs | resume (D3) | new |
| warn | `Model file partial discarded` | file, reason (`unreadable chunk`, `size mismatch`, `host sent the whole file`) | resume (D3) | new |
| warn | `Model file part failed` | file, host, part, try, of, status or reason, kind, `retry` (true/false) | D4 | new |
| debug | `Model file retry pause` | file, host, ms | D4 | new |
| warn | `Model file download failed on a host` | file, host, status, reason, kind | `downloadFile` | adds kind |
| warn | `Model file checksum mismatch` | file, host, expected, actual | `downloadFrom` | unchanged |
| error | `Model file could not be downloaded` | file, attempts (host, reason, kind), kind | `downloadFile` | adds kinds |
| info | `Model download cancelled` | file, bytesStored | D6 | new |
| info | `Model download in another window` | file | D3 | new |
| debug | `Web Locks unavailable` | (none) | lock adapter, once | new |
| info | `Model files removed` | files (ids), bytes | D2 | new |
| info | `Model cache upgraded` | from, to | `IdbModelStore` upgrade | new |
| info | `Embedding self-test finished` | adds `alreadyLoaded` | D9 | changed |

Redaction: the existing guard sees only details; none of these holds a credential or content. `reason` is the `requestUrl` text (`net::ERR_*`) or `HTTP <status>`, never a body. Each log point gets a recording-log test (source, level, text, no URL path).

### D11. ADR 0003 holds; no new ADR

**Accepted by Christoph on 2026-12-06, model-download gate P.** Nothing in this change reaches past `embedding-model`.

ADR 0003's decision stays as it is:

- every byte still comes through `RequestUrlFetcher` on the main thread;
- every file is still checked against its pinned size and SHA-256 before it is complete;
- the worker still fetches nothing;
- a mismatch still discards everything received for the file;
- an address that fails is still abandoned for the next one.

Retry (D4) changes *when* an address counts as failed (after its tries), not what happens then. Resume (D3) keeps unverified parts in a partial record, never as a complete file, and the whole-file checksum still decides. The `requestUrl` rule already binds every later download, so Web Locks (D3) is local to the cache adapter. A future capability that downloads would reuse `ModelDownloads`, but that is a choice for that change, not a rule to bind now.

### D12. Spec delta (Q5)

Added to `embedding-model`:

- "The user downloads the model from the settings"
- "Download progress is shown"
- "One download runs at a time"
- "A download can be cancelled"
- "Downloads resume"
- "Parts are retried"
- "Failures carry a hint"
- "The user can remove the model"

Modified in `embedding-model`:

- "A file's addresses are tried in order" (after its tries; continues after stored parts; "Every address fails" keeps checked parts)
- "Large files are downloaded in parts" (retry)
- "Files are cached on the device outside the vault" (interrupted download resumes; cache from the earlier version kept)
- "The user can test the embedding model" (progress notice; second run "already loaded"; failure with hint)
- "The embedding runtime never logs content" (failure kinds, resumed-from, failed tries)

Modified in `plugin-settings`: "The settings tab has one group per capability, in a fixed order" (two groups) and "Buttons in the settings tab follow one style rule" (scenario "Embedding model buttons").

Exact values (tries, pauses, part size, notice time) stay in this design, not in the spec.

### Libraries considered

| Need | Choice | Reason |
|---|---|---|
| IndexedDB | `idb` 8.0.4 (kept) | Already used by the cache; the version 2 upgrade is its `upgrade(db, oldVersion)` callback |
| SHA-256 | `@noble/hashes` 2.4.0 (kept) | Already used; no state export, hence the re-hash on resume (D3) |
| Retry with backoff | own, about 20 lines in core | `p-retry` rejected (pick 2): ESM-only, an `AbortController` model; the rule here needs failure kinds anyway |
| Cross-window lock | Web Locks API (built in) | No library needed; available in Electron and current iOS and Android webviews |
| IndexedDB in tests | `fake-indexeddb` 6.2.9 (dev, already there) | Tests the version 1 → 2 upgrade and atomic part writes |
| Electron's file dialog, Node `fs` | rejected (pick 2) | For `model-sources`' import; desktop only |

### Platform differences

- **Desktop:** `requestUrl` failures carry Chromium's `net::ERR_*` codes (Evidence), so every hint kind can be recognised. Web Locks are shared by all windows of the app.
- **Mobile (iOS, Android):** `requestUrl` goes through the platform's HTTP client, and its failure texts are unknown. They are classified `other` and retried (D4), with the generic hint. The "(human, mobile)" check records them for a later mapping. A backgrounded app suspends JavaScript: the part in flight fails or times out when the app comes back, is retried, and if the app was killed the next Download resumes (D3). The Download row warns about mobile data (D8). There is one window, so the lock is always free.
- **Windows, macOS, Linux:** the same code. The certificate hint names the NSS database for Linux, where Chromium reads it instead of a system store.

## Risks / Trade-offs

- **Older plugin versions cannot open the version 2 cache.** IndexedDB refuses to open a newer version (`VersionError`). A BRAT tester who goes back to an older version gets a failed download until updating again. This is accepted: pre-releases only, and the error is logged. → Mitigation: the README's update note in task 6.2.
- **The re-hash on resume costs time.** A 98 MB file takes about 1 s to hash on a desktop and perhaps 5 to 10 s on a phone (to be measured in VERIFY and on the phone). It runs only when resuming. The group shows "Checking stored parts" while it runs (`downloading` with `receivedBytes` growing).
- **Retry adds time to hard failures.** At most 8 s of pauses per part. Certificate, proxy-login and proxy-refused failures skip the tries (D4); a name that does not resolve keeps them, so a blocked name costs at most 8 s of pauses per file and two warn lines.
- **Web Locks missing** on an old webview: two windows could write one file at the same time. The final checksum still protects the cache, and mobile has one window.
- **The notice stays open** during a 137 MB download (minutes on a phone). The user can close it; the group keeps the progress.

## Findings for later changes

- **`model-sources`:** the two endpoint settings and `addressesFor`, the offline import, and a sentence in three hints pointing to them (D1, D5). It is the only way through a network that blocks every pinned host.
- **`model-sources` or later:** map the mobile `requestUrl` failure texts that the "(human, mobile)" check records, so phones get specific hints.
- **None for L5 or L6:** indexing will call `ModelDownloads.download()` only on the user's action (pick 6).

No new known gaps.

## Migration Plan

The IndexedDB version 1 → 2 upgrade runs on the first open after the update and keeps complete files (D3). No settings migration: no stored setting changes. Rollback: an older plugin cannot open version 2 (Risks).

## Evidence

### Facts the decisions rest on

| Claim | Source (checked 2026-12-06 on `main` at `8eab80a`) |
|---|---|
| Only the self-test downloads; the notices are at start and end; `onProgress` is unused | `src/core/embedding/self-test.ts` (`measure`, step 1), `self-test-message.ts` |
| `beginWrite` deletes earlier chunks; `abort` deletes staged chunks unless a record exists | `src/adapters/embedding/idb-model-store.ts` |
| One try per address; `HostFailed` ends it; `StoreFailed` ends the file | `src/core/embedding/model-files.ts` (`downloadFile`, `downloadFrom`) |
| "load 0.0 s": the self-test's own clock around a `load` that returns the cached `LoadInfo` at once | `self-test.ts` (`loadStarted`), `worker-host.ts` (`load`, first line after the `disposed` check) |
| Dependencies `@huggingface/transformers` 4.3.2, `@noble/hashes` 2.4.0, `idb` 8.0.4, `rotating-file-stream` 3.2.10, dev `fake-indexeddb` 6.2.9; the only settings section is `diagnostics` | `package.json`, `src/main.ts` (`sections`) |
| `RequestUrlParam` has no certificate or proxy option | `node_modules/obsidian/obsidian.d.ts` (Obsidian API 1.16.0) |
| `Notice` has `setMessage` and `hide`, and `new Notice(text, 0)` stays open; `PluginSettingTab` has `display`, `hide` and `refreshDomState` | `node_modules/obsidian/obsidian.d.ts` |
| Total size of the missing files on a fresh device: 137,438,683 bytes | `src/core/embedding/catalog.ts` (`DEFAULT_MODEL.files` + `RUNTIME_WASM`) |
| The brief's facts about JFrog, Nexus and `HF_ENDPOINT` | Not re-checked: they serve `model-sources` (D1) |

### Recorded `requestUrl` failure texts (desktop, pick 8)

Recorded 2026-12-06 in Copilot Agents' dev Obsidian instance (Obsidian 1.15.1, macOS, no proxy) with the dev vault `data-engineering-wiki-latent`. They came from `browser_evaluate` calling Obsidian's global `window.requestUrl({ url, method: 'GET', headers: { Range: 'bytes=0-99' }, throw: false })` and recording the rejection's `message`. The rejections are plain `Error`s with no other properties. Nothing was changed in the repo or the vault.

| Case | Address | Result |
|---|---|---|
| Name does not resolve | `https://does-not-exist.invalid/` | rejects `net::ERR_NAME_NOT_RESOLVED` (256 ms) |
| Self-signed certificate | `https://self-signed.badssl.com/` | rejects `net::ERR_CERT_AUTHORITY_INVALID` |
| Untrusted root (as with a TLS-inspecting proxy whose root is not installed) | `https://untrusted-root.badssl.com/` | rejects `net::ERR_CERT_AUTHORITY_INVALID` |
| Expired certificate | `https://expired.badssl.com/` | rejects `net::ERR_CERT_DATE_INVALID` |
| Wrong host name | `https://wrong.host.badssl.com/` | rejects `net::ERR_CERT_COMMON_NAME_INVALID` |
| Connection refused | `https://127.0.0.1:65530/` | rejects `net::ERR_CONNECTION_REFUSED` (2 ms) |
| Blocked port | `https://127.0.0.1:9/` | rejects `net::ERR_UNSAFE_PORT` |
| No answer (unroutable address) | `https://10.255.255.1/` | rejects `net::ERR_CONNECTION_TIMED_OUT` after 43.5 s (before Latent's 60 s part limit) |
| 407 from an origin (not a proxy) | `https://httpbin.org/status/407` | rejects `net::ERR_UNEXPECTED_PROXY_AUTH` |
| 403 | `https://httpbin.org/status/403` | resolves, status 403 |
| 503 | `https://httpbin.org/status/503` | resolves, status 503 |
| Range on a pinned host | Hugging Face `config.json` at the pinned commit | resolves, status 206 |

Not recordable here: a real proxy's 407 and its refusal of a host (Chromium's net error list names `ERR_PROXY_AUTH_UNSUPPORTED`, `ERR_PROXY_AUTH_REQUESTED`, `ERR_TUNNEL_CONNECTION_FAILED`; Christoph's "(human)" proxy check records them) and every mobile text ("(human, mobile)" check).

### Requirement → test

| Spec requirement / scenario | Automated test | How else it is checked |
|---|---|---|
| The user downloads the model from the settings (all but Mobile) | `tests/embedding-group.test.cjs` (rows per state, button styles), `tests/embedding-downloads.test.cjs` (download from the service), `tests/plugin-load.test.cjs` (no request at load) | 7.1 (a) |
| … Mobile | `tests/embedding-group.test.cjs` (mobile desc with size and data warning) | "(human, mobile)" |
| Download progress is shown | `tests/embedding-downloads.test.cjs` (states), `tests/download-notice.test.cjs` (open, update, final, hide) | 7.1 (a) |
| One download runs at a time | `tests/embedding-downloads.test.cjs` (join; lock held → `elsewhere`), `tests/download-lock.test.cjs` (Web Locks fake; no `navigator.locks`) | — |
| A download can be cancelled | `tests/embedding-model-files.test.cjs` (stop after the part, cancel in a pause), `tests/embedding-self-test.test.cjs` (cancelled step) | 7.1 (c) |
| Downloads resume | `tests/embedding-model-files.test.cjs` (resume, complete partial committed without a request, partial longer than the file, bad partial, mismatch after resume), `tests/idb-model-store.test.cjs` (atomic part, `release`, `discard`, `stored`) | 7.1 (b); "(human, mobile)" for the background case |
| Parts are retried | `tests/embedding-retry.test.cjs` (pauses, jitter, limits), `tests/embedding-model-files.test.cjs` (timeout then success, tries run out, 404 and certificate not retried) with fake timers | — |
| Failures carry a hint | `tests/embedding-failures.test.cjs` (every recorded text and status → kind and retry; unknown → `other`), `tests/download-message.test.cjs` (hint texts, NSS database) | 7.1 (d) |
| The user can remove the model | `tests/embedding-downloads.test.cjs` (remove, refused while running), `tests/embedding-group.test.cjs` (confirmation, warning style) | 7.1 (e) |
| A file's addresses are tried in order (modified) | `tests/embedding-model-files.test.cjs` (two addresses; second continues after stored parts) | — |
| Large files are downloaded in parts (modified) | `tests/embedding-model-files.test.cjs` (existing cases kept; a resume answered by a whole-file `200`) | — |
| Files are cached … (modified): interrupted, earlier version | `tests/idb-model-store.test.cjs` (version 1 → 2 keeps complete files, orphaned chunks cleaned) | 7.1 (b) |
| The user can test the embedding model (modified) | `tests/embedding-self-test.test.cjs` (via the service, already loaded, failure with hint), `tests/embedding-worker-host.test.cjs` (`alreadyLoaded`) | 7.1 (f) |
| The embedding runtime never logs content (modified) | recording-log cases in `tests/embedding-model-files.test.cjs` and `tests/embedding-downloads.test.cjs` (no `/` path or `?` in any host field) | — |
| plugin-settings: groups in order, button styles | `tests/settings-tab.test.cjs` (two groups in order), `tests/embedding-group.test.cjs` | 7.1 (a) |

## Open Questions

None. Both questions of PROPOSE were settled at gate P on 2026-12-06 (see "Accepted at gate P").
