# Design: index-store

## Context

See proposal.md for why. What exists (`origin/main` at `53114aa`, PR 12 `feat: section index`, `0.4.0`):

- `src/core/vault-index/` (section-index design D1 to D11): `splitSections`, `splitParts` with `CHAR_BUDGET` 1,500 and `HEADER_CAP` 400 in `parts.ts`, `composeHeader`/cleanup in `embedded-text.ts`, `textHash` (SHA-256 of the embedded text through the `Sha256Factory` port), `SectionStore` + `MemorySectionStore` (one flat `Float32Array`, rows per note path, a note stored whole or not at all, also with no sections), `VaultIndex` (`build`, `cancel`, `status`, `subscribe`, `refreshNotIndexed`, `dispose`; `removeGone`; scope re-decided before read and before `putNote`; the scope reaction), `IndexStatus` (`idle`, `indexing`, `ready`, `error`), `status-message.ts`.
- `NoteReader` port (`metadataReady`, `onMetadataResolved`, `read`) and `ObsidianNoteReader` (`getAbstractFileByPath`, `cachedRead`, `getFileCache`); no file stat is read today.
- `ModelEntry` (`src/core/embedding/catalog.ts`) has `id`, `label`, `dimensions`, `maxTokens`, `pooling`, `normalize`, prefixes and files, **but no `revision` and no `dtype`**: the commit is the private `MODEL_COMMIT` inside the file URLs, and the worker passes the literal `dtype: 'q8'` to transformers.js. The worker receives the whole entry in its `load` message.
- `idb` 8.0.4 is used only in `src/adapters/embedding/idb-model-store.ts` (`openDB` with an `upgrade`, one transaction for a part and its partial record, `persist()` through `navigator.storage` with an info line). `src/adapters/embedding/` must not import `obsidian`.
- `ModelDownloads` has `state()` and `subscribe(listener)`; `VaultIndex` sees it through `ModelPresence` (`isReady()`).
- The "Index" group (order 300): status line, "Build index" (CTA), "Cancel". `confirmInModal` gives the warning-style confirmation dialog the "Embedding model" group's "Remove" uses.
- `App.loadLocalStorage(key)` / `App.saveLocalStorage(key, data)` (`@since 1.8.7`, documented "vault-specific"); `minAppVersion` is `1.15.1`. `TFile.stat` has `mtime` and `size`.
- The lint block `src/adapters/**/*.ts` gives any new adapter folder the strictest rules until its own block says otherwise.

## Goals / Non-Goals

**Goals:** the index on the device per vault (IndexedDB, manifest + buckets, one transaction per save), loaded at start in the background; the rebuild triggers; the incremental build (stat skip, vector reuse by hash, re-split on a chunker or properties change); Delete; the model-missing flag; bytes in memory; a failed save that keeps the index; the log points; ADR 0006 (Accepted at gate P).

**Non-Goals:** anything that reacts to vault events or starts a build on its own (L6b); a snapshot or a shared index; quantization or paging; search (L7); the API mapping of the status (L9); a setting.

## Accepted picks

Christoph accepted these on 2026-12-07: the four decisions in the research file ("Christoph, 2026-12-07, research 2026-12-07-index-sync-open-questions", PM `cb6a791`) and picks 1 to 10 in the index-sync BRIEF thread ("Christoph, 2026-12-07, index-sync BRIEF thread": typed "all choices ok" at 17:13:24Z). Every fact behind them was re-checked at PROPOSE (Evidence); two details did not hold as the brief wrote them (`ModelEntry` has no `revision`/`dtype`; the byte order), see D3 and D12.

| # | Pick | Where it lands |
|---|---|---|
| Q3 | Per device, in IndexedDB, never synced; nothing in the vault or plugin folder; a snapshot only later | D4, ADR 0006 |
| Q2 | All vectors in memory, the L5 layout; bytes in status and logs; no paging, no quantization | D2, D9 |
| Q1 | Manifest + 16 buckets by a hash of the path, doubled past ~4 MiB; rebuild triggers | D3, D6 |
| Q4 | Model on the device for semantic search; without it "model missing", index kept | D9 |
| 1 | Split L6 into L6a `index-store` (this, about 14 tasks) and L6b `index-sync` | 14 tasks, no further split |
| 2 | PROPOSE after PR 12's merge | met: branch from `53114aa` |
| 3 | `idb` 8.0.4 and `fake-indexeddb` 6.2.9; `dexie`, `idb-keyval`, `localforage` rejected | Libraries |
| 4 | `indexId` in vault-specific localStorage, database `latent-index-<id>`; vault name, `data.json`, `appId` rejected | D4 |
| 5 | Changed buckets + manifest in one transaction, manifest last; at most every 5 s, at the end, at cancel; scope removal once; `persist()` once | D5 |
| 6 | Incremental Build (mtime/size, vector reuse by hash); "Delete index on this device" warning + confirm; rebuild = Delete + Build | D7, D8 |
| 7 | Model removed: index kept, "model missing"; revision or dtype change: discard | D6, D9 |
| 8 | Bytes in memory in status and run-end log | D9, D10 |
| 9 | ADR 0006 "The index stays on the device", Proposed at PROPOSE; accepted at gate P | ADR 0006 |
| 10 | `0.5.0` and beta `0.5.0-beta.1` at ARCHIVE | D11, task 6.2 |

**Gate P (UPDATE-1).** Christoph answered at gate P on 2026-12-07 17:39:08Z in the index-store gate P REVIEW thread, "go UPDATE-1, accept all", to the question "accept ADR 0006 and the Q1-Q6 picks, and go UPDATE-1?" (runs file `latent/runs/index-store.md`, row 3). Accepted with that answer: ADR 0006; Q1 (D2), Q2 (D3, native byte order), Q3 (D7), Q4 (D9), Q5 (D5), Q6 (the spec split as validated); the details of D6 and the log keys of D10; and the gate P review's items 1 to 7, which UPDATE-1 wrote into D2, D3, D5, D6, D10, the delta spec and tasks.md.

## Decisions

Status: D1 to D11 carry out the accepted picks. The decisions that settled the brief's open questions (Q1 to Q6), the details of D6, the log keys of D10 and ADR 0006 (D12) were proposed at PROPOSE and **accepted by Christoph on 2026-12-07, index-store gate P** ("go UPDATE-1, accept all").

### D1. Folders, ports and files

| File | Holds |
|---|---|
| `src/core/vault-index/persisted.ts` | `FORMAT_VERSION` (1), `FIRST_BUCKETS` (16), `BUCKET_LIMIT_BYTES` (4 MiB), `MAX_BUCKETS` (1,024), `Manifest`, `BucketRecord`, `NoteRecord`, `bucketOf(path, count)` (FNV-1a), `encodeBucket`/`decodeBucket`, `bucketChecksum(record, sha256)`, `modelFingerprint(entry)` (D3) |
| `src/core/vault-index/persistent-store.ts` | `PersistentSectionStore`: the `SectionStore` the index uses, over a `MemorySectionStore`, with stamps, dirty buckets, `load()`, `save()`, `destroy()`, `bytes()` (D2, D5, D6, D8) |
| `src/core/vault-index/store.ts` | `SectionStore` gains `stampOf(path)`; `putNote` gains a `stamp` argument (`NoteStamp \| null`); `MemorySectionStore` keeps the stamps and gains `reserve(sections)` (sizes its array once before a load, D6) |
| `src/core/vault-index/parts.ts` | `CHUNKER_VERSION` (1) next to `CHAR_BUDGET` and `HEADER_CAP` |
| `src/core/vault-index/vault-index.ts` | `load()`, the incremental build, saves, `deleteIndex()` (D6 to D8) |
| `src/core/vault-index/status.ts`, `status-message.ts` | `loading`, `load-failed`, `bytes`, `modelMissing`, `unsaved`, `unchanged`, `reused`, their texts, the finished notice's counts (D9) |
| `src/core/ports/index-database.ts` | `IndexDatabases`, `IndexDatabase`, `StorageResult`, `StorageFailure` (D2) |
| `src/core/ports/index-id.ts` | `IndexIdStore` (D4) |
| `src/core/ports/note-reader.ts` | `NoteStamp { mtime, size }`; `NoteReader.stamp(path)`; `NoteContent.stamp` (D7) |
| `src/core/embedding/catalog.ts` | `ModelEntry.revision` (`MODEL_COMMIT`) and `ModelEntry.dtype` (`'q8'`); the worker passes `message.model.dtype` instead of the literal |
| `src/adapters/index-db/idb-index-database.ts` | **new adapter folder**: `IdbIndexDatabases` over `idb` (D2, D3, D5); no `obsidian` |
| `src/adapters/obsidian/index-id.ts` | `ObsidianIndexId` over `app.loadLocalStorage`/`saveLocalStorage` (D4) |
| `src/adapters/obsidian/note-reader.ts` | `stamp(path)` and `NoteContent.stamp` from `TFile.stat` |
| `src/ui/settings/vault-index-group.ts`, `context.ts` | the Delete row; `IndexActions.deleteIndex()` (D8) |
| `eslint.config.mjs`, `tests/fixtures/architecture/src/adapters/index-db/`, `tests/architecture-rules.test.cjs` | a block for `src/adapters/index-db/**` that bans `obsidian` (like `src/adapters/embedding/`, message naming ADR 0006) besides the Node/runtime bans; fixtures `allowed.ts`/`forbidden.ts`; the test lines |

**Where the adapter lives:** a new folder `src/adapters/index-db/`, not `src/adapters/embedding/`. The index database is not the embedding runtime: putting it there would tie it to ADR 0003's rules and to the worker's folder for no reason. It does not import `obsidian`, so it stays testable with `fake-indexeddb` alone and could run in a worker later. The id lives with the other Obsidian adapters, because it needs `App`.

### D2. The persistence port and the store (Q1) — accepted by Christoph on 2026-12-07

**Q1 pick: a `PersistentSectionStore` wraps `MemorySectionStore`; the build calls only `SectionStore` methods plus `save()`.** The store knows which buckets a `putNote`/`removeNote`/`clear` touched (a dirty set of bucket numbers) and builds the bucket records from memory when asked to save; the build decides *when* (D5). Rejected: the build calling the port itself (it would have to track which notes changed and know the record shapes; two places would describe one layout).

```ts
// src/core/ports/index-database.ts
export type StorageFailure = 'quota' | 'aborted' | 'blocked' | 'unavailable' | 'other';
export type StorageResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: StorageFailure };

export interface IndexDatabases {
  /** Opens (and on first use creates) the database `latent-index-<id>`. */
  open(id: string): Promise<StorageResult<IndexDatabase>>;
  /** Deletes the database; ok also when it never existed. */
  delete(id: string): Promise<StorageResult<void>>;
  /** Asks the browser once to keep this origin's storage (navigator.storage.persist). */
  persist(): Promise<void>;
}

export interface IndexDatabase {
  readManifest(): Promise<StorageResult<Manifest | null>>;
  /** One bucket record; null when the database holds none for that number. The load reads them one at a time (D6). */
  readBucket(bucket: number): Promise<StorageResult<BucketRecord | null>>;
  /**
   * One readwrite transaction over both stores: when `replaceAll`, the `buckets` store is cleared first;
   * then each record is put (an empty one is deleted), and the manifest is put last.
   * Resolves after the transaction completed; a failure leaves the database as it was.
   */
  write(change: { readonly buckets: readonly BucketRecord[]; readonly replaceAll: boolean; readonly manifest: Manifest }): Promise<StorageResult<void>>;
  close(): void;
}
```

```ts
// src/core/vault-index/persistent-store.ts (shape)
export interface IndexStore extends SectionStore {
  bytes(): number;                                  // sections × dimensions × 4
  load(): Promise<LoadResult>;                      // D6
  save(): Promise<SaveResult>;                      // D5; one at a time
  destroy(): Promise<StorageResult<void>>;          // D8
  readonly builtWith: { readonly chunker: number; readonly properties: readonly string[] } | null;
  markBuiltWith(chunker: number, properties: readonly string[]): void;
}
```

`PersistentSectionStore` gets `{ memory, databases, ids, sha256, entry, now, log }`. It opens the database lazily (at `load()` when an id exists, else at the first `save()` that has something to write, which creates the id) and calls `databases.persist()` once, right after its first successful open.

**A full write when nothing is cached.** The store keeps a manifest entry (`notes`, `rows`, `sha256`) per bucket only for what it has read from or written to the database it writes. When it has none for that database (after `load-failed`, after a load that found no manifest, or at the first save into a new database), that save writes **every** bucket from memory with `replaceAll: true`, and the manifest describes exactly the buckets written: memory is the truth, and bucket records left in the database by an earlier run are cleared in the same transaction. A failed full write leaves the store without cached entries, so the next save is a full write again. Only after a successful load or a successful write do later saves write the dirty buckets alone.

**What a save records as `chunker` and `properties`:** `builtWith` (D6). It is null only while the store holds no note (no saved index was loaded, a failed or discarded load, after Delete), because a build that starts while it is null sets it at its start (D7 step 1). A save while it is null therefore writes no note; it records the current `CHUNKER_VERSION` and the current indexed properties.

### D3. Records and buckets (Q2) — accepted by Christoph on 2026-12-07

Database `latent-index-<id>`, **version 1**, two object stores with out-of-line keys:

| Store | Key | Value |
|---|---|---|
| `manifest` | the string `'manifest'` | one `Manifest` |
| `buckets` | the bucket number (0 … count − 1) | one `BucketRecord`; a bucket with no note has no record |

```ts
export interface Manifest {
  readonly format: 1;                       // FORMAT_VERSION: raised when these shapes change
  readonly model: { readonly id: string; readonly revision: string; readonly dtype: string;
                    readonly dimensions: number; readonly pooling: string; readonly normalize: boolean };
  readonly chunker: number;                 // CHUNKER_VERSION the whole index was split with (see D6)
  readonly properties: readonly string[];   // "Indexed properties" the whole index was built with, lower-cased, sorted
  readonly bucketCount: number;             // a power of two, 16 at first
  readonly builtAt: string;                 // ISO time of this save
  readonly notes: number;
  readonly sections: number;
  readonly buckets: readonly { readonly notes: number; readonly rows: number; readonly sha256: string }[];  // index = bucket number
}
export interface NoteRecord {
  readonly path: string;
  readonly mtime: number;
  readonly size: number;
  readonly sections: readonly { readonly headings: readonly HeadingStep[]; readonly part: number | null;
                                readonly lines: readonly [number, number]; readonly hash: string }[];
}
export interface BucketRecord {
  readonly bucket: number;
  readonly notes: readonly NoteRecord[];    // sorted by path
  readonly vectors: ArrayBuffer;            // rows × dimensions Float32, rows in notes order, then sections order
}
```

- `StoredSection.path` is not repeated per section; `decodeBucket` puts it back.
- **Bucket hash:** FNV-1a 32-bit over the UTF-8 bytes of the path, `bucket = hash & (bucketCount − 1)`. Fixed for ever (a test pins vectors: `""` → `0x811c9dc5`, `"a"` → `0xe40c292c`, and two vault paths). Chosen over SHA-256 because it is a few lines in core with no port and no allocation; a collision only shifts a note to another bucket, it never mixes data (section-index rejected FNV for the *content* hash, where collisions would matter). Because `bucketCount` is a power of two, doubling splits each bucket into exactly two.
- **Checksum:** `sha256` of a bucket is SHA-256 (through `Sha256Factory`) of the UTF-8 of `JSON.stringify(notes)` followed by the vector bytes. `encodeBucket` builds `notes` with a fixed key order, so the same contents give the same checksum. The load recomputes it per bucket (D6).
- **Vectors:** one `ArrayBuffer` per bucket, the `Float32Array`'s own bytes. **Byte order:** the brief asked for little-endian. Every device Obsidian runs on (x64, arm64) is little-endian, and a record never leaves the device that wrote it (ADR 0006), so the native order is the stored order and no `DataView` conversion is needed; `decodeBucket` refuses a buffer whose length is not `rows × dimensions × 4` (counted as corrupt).
- **Doubling:** after a save has built its dirty records, when any bucket's size (vector bytes plus the UTF-8 length of its notes JSON) exceeds `BUCKET_LIMIT_BYTES` (4 MiB), `bucketCount` doubles while some bucket exceeds it, with two bounds: it stops when a doubling does not lower the largest bucket's size (that doubling is undone, `bucketCount` stays at the count before it), and it never goes past `MAX_BUCKETS` (1,024). A bucket still over the limit (one note of more than about 2,700 sections, or paths with the same 32-bit hash) is then written as it is: the limit keeps writes small, it is not a hard cap. When `bucketCount` changed, every bucket is rebuilt from memory and the write uses `replaceAll: true`: one transaction clears `buckets`, puts every record, then the manifest. A crash leaves the old layout or the new one. 4 MiB holds about 2,600 sections, so 16 buckets reach it near 40,000 sections.
- **Sizes (dev vault):** 879 sections × 1,536 bytes = 1.35 MB of vectors; 16 buckets of about 84 KB each.

### D4. Which vault: the index id (pick 4) — accepted pick

`IndexIdStore` (core port) with `get(): string | null`, `create(): string` (a new random id, saved, returned) and `clear()`. `ObsidianIndexId` keeps it under the key `latent-index-id` with `app.saveLocalStorage` (vault-specific, per device, never synced; documented since 1.8.7, below `minAppVersion` 1.15.1) and makes the id with `crypto.randomUUID()`. Database name: `latent-index-<id>`. A missing id means no index on this device yet; the first save that writes something creates one. Delete clears it (D8), so the next save starts a fresh database.

Rejected (pick 4): the vault name (two vaults of one name collide; a rename loses the index); an id in `data.json` (synced, so a copied vault on one device would share the database, and a phone would look for the laptop's); Obsidian's undocumented `appId` (not part of the API, may change). Core never sees `localStorage`.

### D5. Saves (pick 5; Q5 for failures) — accepted pick, failure handling accepted by Christoph on 2026-12-07

- **One transaction per save** (D2 `write`): the dirty buckets, then the manifest. The manifest's per-bucket `{ notes, rows, sha256 }` comes from the store's cached entries for clean buckets and from the new records for dirty ones. When the store has no cached entries for the database (D2 "A full write when nothing is cached"), the save writes every bucket with `replaceAll: true` instead.
- **When:** during a build after a note is stored, when 5 s have passed since the last save started (`SAVE_INTERVAL_MS`); once at the end of every build (finished, cancelled or failed, if anything is dirty); once after a scope removal that removed something; once after the load's removals (D6). One save at a time: a save asked for while one runs is remembered and runs right after it.
- **Snapshot:** a save builds its records synchronously from memory when it starts and clears the dirty set then; a `putNote` after that marks its bucket dirty again for the next save.
- **On unload:** `dispose()` stops new saves; a save already writing finishes in IndexedDB on its own (the transaction was queued). A build cancelled by unload does not get its end-of-build save; the last 5 s of a build can be lost, which costs a re-embed of those notes at the next build, never a mix.
- **`persist()`** once, after the first successful open (as the model cache does), with an info line of the outcome from the adapter.

**Q5 pick: a failed save does not stop the build.** The failed buckets go back into the dirty set, the status gets `unsaved: true` (D9), and the next save (5 s later, at the end, or after a scope removal) writes them all again; a successful save clears `unsaved`. **Logging a failed save:** the first failed save after a successful one (or the first of the session) logs the warn line `The index could not be saved` with `failure` and `buckets`; every further failure while `unsaved` stays true logs the same text and details at debug, so a full disk during a long build gives one warn line, not one every 5 s. A successful save re-arms the warn line. Reasons: the vectors in memory are valid and cost minutes to make; a full disk on a phone should not throw away a build; the user still has a working index until Obsidian closes. Rejected: stopping the build with an error (loses the work for a storage problem). The adapter maps `QuotaExceededError` → `quota`, `AbortError` → `aborted`, a `blocked` open → `blocked`, `InvalidStateError`/`UnknownError`/no IndexedDB → `unavailable`, anything else → `other`. **New `IndexErrorCode`: `load-failed`** only (D6); a failed save is a flag, not an error state, because the index is still usable.

### D6. Load at start and the rebuild triggers (decision Q1, pick 7) — accepted pick, details accepted by Christoph on 2026-12-07

`VaultIndex.load()`, called by `main.ts` inside `workspace.onLayoutReady` without `await` (the plugin's `onload` returns first):

1. State `loading`.
2. `ids.get()` is null → nothing saved: state `idle`, done (no database is opened).
3. Open the database and read the manifest. A failed open or read → state `error` with `load-failed` (message "The index saved on this device could not be read. Build the index to make a new one."), memory empty, error line; a build stays possible and its first save tries the same database again as a full write (`replaceAll: true`, D2), so bucket records left there are cleared. No manifest → `idle` (the first save is a full write too).
4. `format` ≠ `FORMAT_VERSION` or `model` ≠ the running entry's fingerprint (`id`, `revision`, `dtype`, `dimensions`, `pooling`, `normalize`) → **discard**: close, delete the database, clear the id, info `Saved index discarded` with `reason` (`format` or `model`), state `idle`; the next build is full.
5. Size the memory store once from `manifest.sections` (`reserve`). Then, **one bucket at a time**, for each bucket the manifest lists with `notes > 0` (a bucket of notes without sections has `rows` 0 and is still read, accepted fix of UPDATE-3): `readBucket(n)`; check it against its manifest entry (a record, `rows`/`notes` equal, the checksum equal, the vector length equal); decode it into the memory store (one `putNote` per note record, with its stamp) and drop the record before reading the next. A `null` is a missing bucket. After the last bucket, the totals must equal `notes`/`sections`. Any mismatch → **corrupt**: clear the memory store, delete, clear the id, warn `The saved index was corrupt` with `kind` (`missing-bucket`, `rows`, `checksum`, `vectors`, `counts`), state `idle`. A failed `readBucket` is a failed read as in step 3 (memory cleared, `load-failed`).
6. The dirty set stays empty, and the manifest's entries become the store's cached entries. `builtWith` = the manifest's `chunker` and `properties`. When they differ from `CHUNKER_VERSION` or the current "Indexed properties", info `The index will be re-split at the next build` with `reason` (`chunker` or `properties`).
7. Wait for Obsidian's metadata as a build does (`metadataReady()`, else the next `resolved` or `METADATA_WAIT_MS`), then decide every loaded path: remove each one that is gone from the vault or not in scope (`pending` included: unknown is out, ADR 0004), counted, never named; if any was removed, save once.
8. `modelMissing` from `ModelPresence.isReady()` (D9).
9. State `ready` when the store holds a note, else `idle`; `updatedAt` is the manifest's `builtAt` (the time of the last save), so a restart does not make the index look freshly built; `notIndexed` counted once; info `Index loaded` with `notes`, `sections`, `bytes`, `removed`, `ms`.

A `build()` during the load awaits the load first; a scope change during the load is handled after step 7 by the same pass. `Delete` during the load waits for it.

**The re-split rule, and why `builtWith` is not simply "current":** the manifest's `chunker` and `properties` describe what *every* stored note was split with. A save during a re-split run writes the old values; only a re-split run that **finished** sets `builtWith` to the current ones (`markBuiltWith`), and the next save writes them. A run that starts while `builtWith` is null (the store is then empty: nothing loaded, a failed or discarded load, after Delete) has no old values: it calls `markBuiltWith(CHUNKER_VERSION, current indexed properties)` at its start, because every note it stores is split with those values, and it is not a re-split run. `builtWith` is therefore null only while the store holds no note, and every save of a note records the values it was split with (D2). So after a first build cancelled after some notes, the next build skips the stored notes by their stamps, in the same session as after a restart (no re-split planned at load); an "Indexed properties" change after that cancelled build makes the next build a re-split run. A re-split run over a non-empty store still sets `builtWith` only when it finishes. A re-split that was cancelled therefore stays pending after a restart, and an unchanged note split with the old chunker can never be skipped by its stamp. An "Indexed properties" change during a session (the scope's `properties` event) makes the current list differ from `builtWith`, so the next build re-splits; no extra flag is needed.

### D7. The incremental build (pick 6; Q3 for change detection) — accepted pick, details accepted by Christoph on 2026-12-07

Per note, in L5's order (section-index D8 step 6), the scope is decided first, unchanged (ADR 0004). For a note in scope:

1. **Re-split run?** When `builtWith` is null at the start of the run (the store is empty), the run first calls `markBuiltWith(CHUNKER_VERSION, current indexed properties)` (D6). Then `resplit` = `builtWith` differs from `CHUNKER_VERSION` / the current indexed properties, so a run that started with it null is not a re-split run. Decided once at the start of the run.
2. **Unchanged:** not `resplit`, the store has the note, and `reader.stamp(path)` equals its stored `{ mtime, size }` → counted `unchanged`, `done++`, **not read**, nothing embedded.
3. **Otherwise read** (`NoteContent.stamp` is taken by the adapter immediately before `cachedRead`, so a later edit gives a newer stamp and is read at the next build), split and compose as in L5. For each part: when its hash is among **this note's** stored sections, its stored vector is copied (`reused`); else it is queued for embedding. A note whose parts are all reused is stored at once (after the scope re-decision, L5 D8 step 7).
4. The note is stored (`putNote(path, sections, vectors, stamp)`) only when all its parts have vectors, as in L5; until then the stored version stays.

**Q3 pick: `mtime`/`size` come through `NoteReader`** (`stamp(path): NoteStamp | null` from `TFile.stat`, sync, no read), not through `VaultNotes`. `VaultNotes` is the scope's port; the scope does not need stats, and `NoteReader` is already the index's own port. Null (no such file) counts as changed and the read gives `missing` as in L5.

**What a stamp cannot see**, and what covers it:
- A note's **title** is its file name: a rename gives a new path, so the old path is `removeGone` and the new one is read (L5); L6b will handle renames as events.
- **Aliases, tags, properties** live in the note's text, so editing them changes `mtime`.
- **"Indexed properties"** changes the header without touching any note: covered by the re-split rule (D6), because `builtWith.properties` differs.
- **Obsidian's "Excluded files" and the scope rules:** decided before the stamp check, every build.
- **Reuse only within the note:** the header holds the title, so the same text in another note has another hash anyway; a store-wide hash map would add memory and code for no hit.

**Rejected:** a per-note header hash (it needs the note's metadata read on every build, which the stamp check exists to avoid); content hashing of the whole file (needs a read).

The run summary adds `unchanged` (notes) and `reused` (sections); progress still counts notes, and an unchanged note counts as done. `removeGone` and the out-of-scope removal stay as in L5 and now also mark buckets dirty.

### D8. Delete (pick 6) — accepted pick

`VaultIndex.deleteIndex(): Promise<void>`: waits for a running load; cancels a running build (`by: 'user'`) and waits for its end (its end-of-build save is skipped: the build knows it is being deleted); waits for a running save; `store.destroy()` closes the database, deletes it, clears the id and the memory store, the dirty set and `unsaved`; status `idle` with `lastRun`, `updatedAt` and `error` cleared, `notIndexed` counted; info `Index deleted on this device`. A failed delete (`blocked`, `other`) still clears memory and the id, warns `The saved index could not be deleted` with `failure`; the orphaned database is never read again (finding F10).

UI: a row "Delete index on this device", always shown, warning style, description "Removes the index from this device. Notes and the embedding model are not touched. Build again to make a new index."; the button opens `context.confirm` ("Delete the index on this device?", warning confirm). Command `delete-index`, "Delete the index on this device", with the same dialog. The group keeps exactly one call-to-action ("Build index").

### D9. Status (Q4; picks 7, 8) — accepted by Christoph on 2026-12-07

**Q4 pick: `loading` is a new state; "model missing" and "not saved" are flags,** because they combine with any state (a ready index without the model, a build that cannot save).

```ts
export type IndexState = 'idle' | 'loading' | 'indexing' | 'ready' | 'error';
export type IndexErrorCode = 'model-load-failed' | 'embedding-failed' | 'internal' | 'load-failed';
export interface IndexStatus {
  // … as in L5, plus:
  readonly bytes: number;            // vectors held: sections × dimensions × 4
  readonly modelMissing: boolean;    // the model is not completely stored on this device
  readonly unsaved: boolean;         // changes in memory that the last save could not write
}
// RunSummary gains: unchanged (notes), reused (sections)
```

- `modelMissing` is set at load (D6 step 8), after a refused build, and on every `ModelDownloads` state event: `ModelPresence` gains `subscribe(listener)` over `downloads.subscribe`, mapping `ready` to false and anything else to true. It never changes the store.
- Status line texts (`status-message.ts`), bytes as `formatBytes` (decimal: `640 KB`, `1.4 MB`, one decimal from 1 MB):
  - `loading`: "Loading the index saved on this device."
  - `ready`: "Ready: 226 notes, 879 sections, 1.4 MB in memory. Updated 11:42." ("Updated" is `updatedAt`: the end of the last build in this session, or after a load the saved manifest's `builtAt`, D6 step 9) then the last run ("Last build: 220 unchanged, 12 sections reused, 3 skipped.", each part only when not zero) and the not-indexed sentence, as in L5.
  - `error` with `load-failed`: "Failed: The index saved on this device could not be read. Build the index to make a new one."
  - With `modelMissing` (any state but `loading`), one more sentence: "Semantic search is not available on this device until the embedding model is downloaded or imported."
  - With `unsaved`: "The latest changes are not saved on this device yet."
- Finished notice (`outcomeNoticeText`, MODIFIED "A build shows its progress in a notice", UPDATE-3): the index's notes and sections after the run (`status.counts`, not the run's stored `notes`/`sections`, which are 0 after a build where nothing changed), plus the unchanged notes when not zero: "Latent: index built, 226 notes, 879 sections (220 unchanged)." Cancelled and failed notices as in L5.
- **L9 mapping (finding F4, extended):** `loading` maps to the API sketch's `starting`; `modelMissing` needs an additive field or a `degraded` reason in `IndexStatus` of `api.v1`; `idle` stays as F4 said.

### D10. Log points — accepted pick (brief section 4), keys accepted by Christoph on 2026-12-07

Source `vault-index`, in core unless noted. Every line has a test with the recording log, and the privacy test at debug covers the new lines (no path, heading or note text in any text or detail).

| Level | Text | Details | Never |
|---|---|---|---|
| info | `Index loaded` | `notes`, `sections`, `bytes`, `removed`, `ms` | paths |
| info | `Saved index discarded` | `reason` (`format`, `model`) | — |
| info | `The index will be re-split at the next build` | `reason` (`chunker`, `properties`) | property names |
| info | `Index build finished` (L5 line) | adds `unchanged`, `reused`, `bytes` | paths |
| info | `Index saved` | at the end of a build: `saves` (this run), `buckets` (written in all), `bytes` (written in all), `ms` | paths |
| info | `Index deleted on this device` | — | — |
| warn | `The index could not be saved` | the first failed save after a successful one (or the first of the session): `failure`, `buckets` | paths |
| debug | `The index could not be saved` | each further failed save while `unsaved` stays true: `failure`, `buckets` | paths |
| warn | `The saved index was corrupt` | `kind` | paths |
| warn | `The saved index could not be deleted` | `failure` | — |
| error | `The saved index could not be loaded` | `failure` | paths |
| debug | `Index saved` | per save: `buckets`, `bytes`, `ms`, `replaceAll` | paths |
| debug (adapter) | `Index database request failed` | `operation` (`open`, `read`, `write`, `delete`), `store` (`manifest`, `buckets`, or none), `name` (the DOMException name) | paths, record contents |
| info (adapter) | `Index storage persistence` | `persisted` (`true`, `false`, `unsupported`) | — |

The adapter gets `logger.forSource('vault-index')` from `main.ts` and logs only where it turns an IndexedDB error into a `StorageResult`; core then logs the outcome at warn or error, so a failure shows once at info level and with its DOMException name at debug. The property names of "Indexed properties" are not logged (they are rule values: debug at most, as in index-scope). Every key was checked against `SECRET_KEY` in `src/core/diagnostics/redact.ts` (no `key`, `token`, `secret`, `password`, `credential`, `cookie`, `authorization` form).

### D11. Version and beta (pick 10) — accepted pick

ARCHIVE cuts `0.5.0-beta.1` from `feat/index-store` before the bump (the phone check, task 6.1 "(human, mobile)"), then bumps `package.json`, `package-lock.json`, `manifest.json` to `0.5.0` and adds `"0.5.0": "1.15.1"` to `versions.json` as the last commit before the draft PR (task 6.2), and reports both numbers.

### D12. ADR 0006 — accepted by Christoph on 2026-12-07

[ADR 0006 "The index stays on the device"](../../../docs/adr/0006-the-index-stays-on-the-device.md): IndexedDB per device and vault, never synced, never in the vault or the plugin folder; each device builds its own; the vault's id in vault-specific local storage; a snapshot to a visible folder only as a later change with one writer. It constrains L6b, L7, L9 and any later sync idea, so it is an ADR. Drafted as Proposed at PROPOSE; Christoph accepted it at gate P ("go UPDATE-1, accept all", index-store gate P, 2026-12-07), and its status is Accepted.

## Libraries

| Need | Choice | Why / why not |
|---|---|---|
| IndexedDB access | **`idb` 8.0.4** — reused (pick 3) | Already bundled for the model cache; typed schemas, promise transactions (`tx.done`), tiny |
| | `dexie` 4.4.7 — rejected | A second, larger IndexedDB wrapper with its own schema and versioning layer, for two stores |
| | `idb-keyval` 6.3.0 — rejected | One store per database, no transaction over several records, so the manifest could not be written in the same transaction as its buckets |
| | `localforage` 1.10.0 — rejected | Unmaintained since 2022-06; falls back to other storage (WebSQL, localStorage) silently |
| | the vault adapter's `writeBinary` — rejected | Decision Q3: nothing of the index in the vault, where sync tools see it |
| IndexedDB in tests | **`fake-indexeddb` 6.2.9** — reused | Already a dev dependency; transactions and abort roll back (Evidence) |
| Bucket hash | **FNV-1a in core** — chosen | A few lines, fixed, no port (D3) |
| Checksum | **`@noble/hashes` through `Sha256Factory`** — reused | Already the content hash |

No new dependency.

## Platform differences

None in behaviour: IndexedDB, the local storage id, the group and the commands are the same on desktop and mobile. On iOS the web view may evict IndexedDB data under storage pressure unless `persist()` was granted; an evicted index loads as "not built" (step 2/3 of D6 see no manifest), and the next build is full. The phone check records load time and bytes with `0.5.0-beta.1`. No Node or Electron API.

## Risks / Trade-offs

- [iOS evicts the database] → `persist()` asked once; an evicted index is rebuilt; the phone check records whether it survives a restart.
- [`fake-indexeddb` differs from WebKit's and Chromium's IndexedDB (transaction auto-commit, quota)] → the atomicity and the failure paths are tested with `fake-indexeddb` and checked by hand: reload during a build on desktop (task 6.1), restart on the phone (6.1 "(human, mobile)"). AGENTS.md says to re-check on a phone.
- [A note edited within the same second keeps its `mtime` and `size`] → `mtime` is in milliseconds on every platform Obsidian runs on; a same-size edit within the same millisecond as the stored stamp is not realistic; L6b's `modify` events re-read edited notes anyway.
- [The last 5 s of a build are lost at a crash] → only a re-embed of those notes at the next build; never a mixed index.
- [Load memory peak: bucket records plus the flat array] → buckets are read one by one into the store's array (records dropped after decoding); the peak is the array plus the largest bucket.
- [Load re-hashes every bucket] → SHA-256 over 1.35 MB is milliseconds on desktop; for 40,000 sections (60 MB) on a phone it may take seconds, in the background; the phone check records it. Dropping the checksum at load is a later option, not taken now.
- [Delete blocked by another connection] → the plugin holds the only connection and closes it first; a blocked delete leaves an orphaned database that is never read (F10).

## Migration Plan

None for settings (`SETTINGS_VERSION` stays 1). A user coming from `0.4.0` has no saved index: the first build is full and saves it. Rollback to `0.4.0` ignores the database (it is never opened); a later `0.5.x` finds it again. Future layout changes raise `FORMAT_VERSION`, which discards the index (D6 step 4) instead of migrating it.

## Evidence

**Facts re-checked at PROPOSE (2026-12-07):**

| Brief fact | Checked | Holds |
|---|---|---|
| `origin/main` at `53114aa` (PR 12), holding `src/core/vault-index/` and `openspec/specs/vault-index/spec.md` | `git fetch`; `git log origin/main`; `git ls-tree` | yes; local `main` fast-forwarded (already there), `feat/index-store` cut at `53114aa`. The spec has 18 requirements |
| No `feat/index-store`, no open PR | `git branch -a`, `gh pr list` | yes |
| `idb` 8.0.4 only in `idb-model-store.ts`; dev `fake-indexeddb` 6.2.9 | `package.json`, `grep` | yes (npm "latest" not re-fetched; no version is changed) |
| `minAppVersion` `1.15.1`; `loadLocalStorage`/`saveLocalStorage` `@since 1.8.7`, "vault-specific" | `manifest.json`; `node_modules/obsidian/obsidian.d.ts` lines 1368–1383 | yes |
| Model cache `latent-model-cache` v2, keyed by SHA-256 | `idb-model-store.ts` | yes |
| `SETTINGS_VERSION` 1; groups 100, 200, 300, 900 | `src/core/settings/`, `*TabGroup` | yes |
| L5 measured 879 sections, 81.7 s, 10.8 sections/s; 1,536 bytes per section | section-index runs file; `DEFAULT_MODEL.dimensions` 384 × 4 | yes |
| `DEFAULT_MODEL`: id, revision, dtype, dimensions, pooling, normalize | `src/core/embedding/catalog.ts` | **partly:** `revision` and `dtype` are not fields of `ModelEntry` (the commit is in the URLs, `dtype: 'q8'` is a literal in the worker). D1 adds both fields |
| `persist()` as the model store does | `IdbModelStore.persist()` with an info line | yes |
| `ModelDownloads` has state events | `subscribe(listener)` in `src/core/embedding/downloads.ts` | yes; `ModelPresence` uses it (D9) |

**Measurement** (throwaway script in the session's scratch folder, outside the repo; `fake-indexeddb` 6.2.9 and `idb` 8.0.4 from the repo's `node_modules`, Node 26 on the Mac): one transaction with 16 buckets of 55 rows (the dev vault's size) and a manifest wrote in 1.9 ms and read back in 0.7 ms; one 4 MiB bucket (2,730 rows) 1.7 ms; 16 such buckets (64 MiB) 13 ms to write, 6 to 11 ms to read. A transaction that put a bucket and a new manifest and was then aborted left the old manifest and the old bucket in place. These are `fake-indexeddb` numbers, an in-memory model of the API: they prove the semantics, not the speed on a device; the speed is recorded in 6.1.

### Requirement → test

| Requirement (vault-index) | Test (`tests/`) |
|---|---|
| A build needs the downloaded model (MODIFIED) | `vault-index-build.test.cjs`: refusal leaves the saved records unchanged |
| A build can be cancelled (MODIFIED) | `vault-index-persist.test.cjs`: cancel → end save; a new store over the same `fake-indexeddb` loads the completed notes; a note with parts in flight keeps its earlier version |
| A scope change removes notes that left scope (MODIFIED) | `vault-index-persist.test.cjs`: removal saved once; reload holds none |
| The status shows the state, progress and counts (MODIFIED) | `vault-index-build.test.cjs` (bytes), `vault-index-load.test.cjs` (`loading` → `ready`), `vault-index-group.test.cjs` (texts) |
| The Index group holds the status and the build buttons (MODIFIED) | `vault-index-group.test.cjs` |
| A build shows its progress in a notice (MODIFIED) | `vault-index-status-message.test.cjs`: finished notice after a build with nothing changed gives the index totals and the unchanged notes; `vault-index-group.test.cjs` or the build notice test for the end text |
| Index logs never carry note content or out-of-scope paths (MODIFIED) | the debug privacy test in `vault-index-build.test.cjs`, extended over load, saves and Delete; `idb-index-database.test.cjs` (adapter lines) |
| The index survives a restart | `vault-index-persist.test.cjs`: save, then a new store + index over the same database: same notes, sections, stamps, bit-exact vectors; `idb-index-database.test.cjs`: a write that fails midway (a forced abort) leaves the old manifest and buckets loadable |
| The index stays on this device | `vault-index-persist.test.cjs`: two ids give two databases that do not see each other; `obsidian-index-id.test.cjs`: only `saveLocalStorage` is used, nothing through the vault adapter or `saveData` |
| A changed model or format discards the index | `vault-index-load.test.cjs`: manifest with another `revision`, `dtype`, `dimensions`, `format` → database deleted, id cleared, `idle`, info line |
| A changed chunker or indexed properties re-split … | `vault-index-build.test.cjs`: other `chunker` → every note read, the counting fake embedder embeds only new hashes; properties change; a cancelled re-split stays pending after reload; a first build into an empty store cancelled after some notes, then a second build in the same session → stored notes skipped by their stamps, no re-split; a first build cancelled, then an "Indexed properties" change, then a build → a re-split run (every stored note read, only new hashes embedded) |
| An unchanged note is not read again | `vault-index-build.test.cjs`: second build → no reads (fake reader records), no embeds, `unchanged` = notes; an unchanged note now excluded is removed, not read |
| A changed note re-embeds only its changed sections | `vault-index-build.test.cjs`: one edited section → one text embedded, `reused` 4 |
| The index can be deleted on this device | `vault-index-persist.test.cjs` (Delete during a build, after a reload empty); `vault-index-group.test.cjs` (dialog, not confirmed → unchanged) |
| Without the model the index is kept … | `vault-index-load.test.cjs`: model not ready → loaded, `modelMissing`; a downloads event flips it |
| A failed save keeps the index in memory | `vault-index-persist.test.cjs`: a fake database whose `write` fails with `quota` → build finishes, `unsaved`, warn line, the next save writes all dirty buckets |
| A corrupt saved index is discarded | `vault-index-load.test.cjs`: wrong rows, wrong checksum, missing bucket, short vectors → deleted, `idle`, one warn line; a failing open → `error` `load-failed`, a build still runs |
| Notes out of scope at load are removed | `vault-index-load.test.cjs`: excluded and gone paths removed after the metadata wait, saved, counted in `removed` |
| A save is all or nothing | `idb-index-database.test.cjs` (forced abort leaves the old manifest and buckets); `vault-index-persist.test.cjs` (a write aborted midway, then a reload gives the earlier complete index) |
| Loading the saved index reads no note | `vault-index-load.test.cjs`: the fake reader records no read during a load; a build during the load waits and skips the loaded unchanged notes; `plugin-load.test.cjs` (nothing read at load; load runs after layout ready); `vault-index-build.test.cjs` (a build during the load waits for it). Also covers main's "The index is built on the user's action" (unchanged, not in the delta) |
| The status shows the bytes in memory, a missing model and an unsaved index | `vault-index-load.test.cjs` (bytes 879 × 1,536 after loading), `vault-index-persist.test.cjs` (`unsaved`), status texts in `vault-index-status-message.test.cjs` |
| The index logs its storage on the device | `vault-index-load.test.cjs`, `vault-index-persist.test.cjs` with the recording log (each line: source, level, text, details; several failed saves in a row give one warn line, the rest at debug) |
| The end of a build logs what was reused | `vault-index-build.test.cjs` with the recording log (`unchanged`, `reused`, `bytes`) |
| (records, D3) | `vault-index-persisted.test.cjs`: FNV vectors; bucket stable across runs; encode/decode round trip; checksum stable and sensitive; doubling splits each bucket in two |
| (store, D2) | `vault-index-store.test.cjs` (stamps, `reserve`), `vault-index-persist.test.cjs` (dirty set, snapshot, doubling with `replaceAll` and its bounds, the full write when nothing is cached) |
| (adapter, D2) | `idb-index-database.test.cjs` (`fake-indexeddb`): open creates both stores, `readBucket` of a missing bucket gives null, write order, `replaceAll`, delete, failure mapping (`QuotaExceededError` → `quota`, abort → `aborted`), debug line without record contents, `persist` outcomes |

`plugin-settings` delta: `vault-index-group.test.cjs` (button styles, the confirmation dialog in the warning style).

## Findings for later changes

No new known gap; each item belongs to a planned change.

- **F1 (L6b, carried):** between builds the index does not follow renames, edits or deletions; loading at start keeps what the last build stored. L6b before L7.
- **F4 (L9, extended):** `idle`, `loading` and `modelMissing` need a mapping in `api.v1`'s `IndexStatus` (D9).
- **F5 (L6b, carried):** a note skipped as `stale-metadata`/`no-metadata` is read again only at the next build.
- **F8 (L6b):** notes removed at load because their scope was `pending` (metadata not read within 30 s) lose their vectors and are embedded again at the next build; L6b's metadata events could keep them until decided.
- **F9 (L7):** with `modelMissing`, L7's keyword fallback decides what search offers; the vectors stay loaded so semantic search returns when the model does.
- **F10 (this change, VERIFY or later):** a delete that IndexedDB reports as blocked leaves an orphaned `latent-index-<old id>` database; a later change could list and remove `latent-index-*` databases with no id (`indexedDB.databases()` exists on Chromium and WebKit). Not built here; VERIFY records whether it happens.
- **F11 (later, if a phone runs short):** `bytes` in the status and the phone check tell whether int8 quantization is needed (decision Q2).
