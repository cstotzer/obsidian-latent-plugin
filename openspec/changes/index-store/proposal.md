# Proposal: index-store

## Why

`section-index` (L5) builds the section index by hand into memory. It is lost at every restart, and a rebuild costs minutes: 81.7 s for the dev vault's 879 sections on desktop (10.8 sections/s, 4 threads), far more on a phone with one thread. Search (L7) and the public API (L9) need an index that is there when Obsidian starts, and a build that only embeds what changed.

Christoph decided on 2026-12-07 (research "index-sync open questions") how the index is kept:

- **Per device, in IndexedDB, never synced.** No sync tool sees it: no conflict copies, no 5 MB cap of Obsidian Sync Standard, no git churn. Each device builds its own index; a phone that does not index has no semantic search.
- **All vectors in memory.** Brute-force search reads every row, so paging cannot help; int8 quantization is the lever if a phone runs short, later.
- **A manifest plus buckets,** so every write stays small and a crash never leaves a mix of old and new.
- **Semantic search needs the model on the device.** Without it the index is kept and the status says "model missing"; the keyword fallback is L7's.

This change is **L6a**. Roadmap row L6 was split (Christoph, 2026-12-07): the vault-event sync, the automatic start, the periodic resync, the setting "Index on this device" and pause/resume are **L6b `index-sync`**, which follows after this change merges. **L6b must land before L7 serves anything**: between builds the index still does not follow renames, edits or deletions (section-index finding F1). Loading at start does not change that; it only keeps what the last build stored.

## What Changes

- **The index is saved on the device** in an IndexedDB database of its own per vault (`latent-index-<id>`, where the id is a random value kept in Obsidian's vault-specific local storage on that device). Nothing of the index is written to the vault or the plugin folder, so no sync tool ever carries it ([ADR 0006](../../../docs/adr/0006-the-index-stays-on-the-device.md), accepted by Christoph at gate P on 2026-12-07).
- **Manifest plus 16 buckets** keyed by a hash of the note path (doubled when a bucket passes about 4 MiB). The manifest names the layout version, the model (id, revision, dtype, dimensions, pooling, normalize), the chunker version, the indexed properties, counts and per bucket its rows and SHA-256. Changed buckets and the manifest are written in one transaction, the manifest last, at most every 5 s during a build, at its end and at a cancel, and once after a scope removal.
- **Loaded at start,** in the background after Obsidian's layout is ready (the plugin's load does not wait). While it loads the status says so; a build started meanwhile waits for the load. All vectors go into memory in the existing flat layout. Notes that are gone or out of scope at load are removed (and the removal saved).
- **Rebuild triggers.** A changed layout version or model discards the stored index (the next build is full). A changed chunker version or changed "Indexed properties" makes the next build split every note again but embed only sections whose text is new. A manifest that does not match its buckets is treated as corrupt and discarded with a warning.
- **"Build index" becomes incremental:** a note whose modification time and size match what was stored is not read again (its scope is still decided first, ADR 0004); a changed note is split again and only sections whose embedded text is new are embedded, the rest reuse their stored vectors. Notes gone from the vault or out of scope are removed, as in L5. The run summary adds unchanged notes and reused sections.
- **"Delete index on this device"** in the "Index" group (warning style, confirmation dialog) and as a command: cancels a running build, deletes the database and empties the index. A full rebuild is Delete, then Build.
- **Model missing:** when the model is not on the device, the stored index is still loaded and kept, and the status line says semantic search is not available until the model is downloaded or imported. Build still refuses, as in L5.
- **Bytes in memory** in the status line and in the load and run-end log lines.
- **A failed save** (quota, eviction) keeps the index in memory; the status says it is not saved, and the next save tries again.
- **ADR 0006 "The index stays on the device"** (Accepted, Christoph, gate P 2026-12-07): constrains L6b, L7, L9 and every later sync idea.
- Docs: `docs/architecture.md`, `AGENTS.md` (pitfall "Vault index"), `README.md` ("Building the index").

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `vault-index`: the index survives restarts (saved per device, loaded at start), builds incrementally, discards or re-splits on the rebuild triggers, can be deleted on the device, keeps the index without the model, reports loading, bytes in memory and an unsaved index, and logs load, saves and deletes. MODIFIED (seven): "A build needs the downloaded model", "A build can be cancelled", "A scope change removes notes that left scope", "The status shows the state, progress and counts", "The Index group holds the status and the build buttons", "A build shows its progress in a notice" (the finished notice gives the index totals and the unchanged notes, not the run's 0 after a build where nothing changed), "Index logs never carry note content or out-of-scope paths". ADDED: sixteen requirements (see `specs/vault-index/spec.md`), among them "The index survives a restart", "The index stays on this device", "A save is all or nothing", "An unchanged note is not read again", "The index can be deleted on this device" and "Without the model the index is kept and the status says so".
- `plugin-settings`: the requirement "Buttons in the settings tab follow one style rule" gets the new "Index" scenario ("Delete index on this device" in the warning style with a confirmation dialog). No setting is added.

## Settings, log output, public API

- **Settings:** none added, none changed, no migration; `SETTINGS_VERSION` stays 1. The vault id is not a setting: it lives in Obsidian's vault-specific local storage on the device, never in `data.json`. The "Index" group gains one button row.
- **Log output:** source `vault-index` gains lines for load, discard and its reason, saves, a failed save, a corrupt index and Delete; "Index build finished" gains `unchanged`, `reused` and `bytes` (design D10). The IndexedDB adapter logs under the same source where it translates an IndexedDB error. No path, heading or text in any of them.
- **Public API:** none. No `api.v1` call, option, field or event; the status stays shaped for L9 to map (finding F4 grows by `loading` and the model-missing flag).

## Out of scope

- Vault events, debounce, renames, automatic start, periodic resync, "Index on this device", pause/resume (L6b `index-sync`).
- A snapshot to a visible folder or any shared index; int8 quantization; paging vectors.
- Search, keyword index, the keyword fallback (L7); the public API and its status mapping (L9).
- New stored settings or a settings migration.
- Edits to `.github/workflows/*` or `.github/scripts/*`; Latent's own `dev:obsidian` script.

## Known gaps

None fixed or partly fixed. L-6 and L-7 (UI checks borrow Copilot Agents' dev instance) and L-8 (Settings in its own window on Obsidian 1.15) shape the manual checks. No new gap: what this change cannot do is listed in design.md "Findings for later changes", each with the change it belongs to.

## Impact

- New: `src/core/vault-index/persisted.ts` (manifest and record shapes, bucket hash, encode/decode), `src/core/vault-index/persistent-store.ts`, `src/core/ports/index-database.ts`, `src/core/ports/index-id.ts`, `src/adapters/index-db/idb-index-database.ts` (new adapter folder with its lint block and architecture fixture), `src/adapters/obsidian/index-id.ts`, ADR 0006.
- Changed: `src/core/vault-index/` (`vault-index.ts`: load, incremental build, saves, Delete; `status.ts`, `status-message.ts`; `parts.ts`: `CHUNKER_VERSION`), `src/core/embedding/catalog.ts` (`revision`, `dtype` on `ModelEntry`; the worker reads `dtype` from it), `src/core/ports/note-reader.ts` and its adapter (`mtime`, `size`), `src/ui/settings/vault-index-group.ts`, `src/ui/settings/context.ts`, `src/main.ts`, `eslint.config.mjs`, docs.
- No new dependency: `idb` 8.0.4 (already used by the model cache) and, in tests, `fake-indexeddb` 6.2.9.
- Version `0.4.0` → `0.5.0` at ARCHIVE, with the phone beta `0.5.0-beta.1` cut from the branch before the bump.
