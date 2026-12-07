# 0006. The index stays on the device

- Status: Accepted (Christoph, index-store gate P, 2026-12-07)
- Date: 2026-12-07
- Capabilities: vault-index, retrieval, public-api, mcp-endpoint, query-view

## Context

From the `index-store` change (L6a) on, Latent keeps its section index across restarts. A build costs minutes on desktop (L5 measured 10.8 sections/s with 4 threads) and far more on a phone, so it is tempting to build once and share the result between devices through the vault. But the vault is what sync tools carry: Obsidian Sync (Standard caps a file at 5 MB), iCloud, Syncthing, git. An index file in the vault would produce conflict copies when two devices write it, hit the size cap within a few thousand sections, churn git history with binary diffs, and let one device's model or chunker version overwrite another's. The vectors are also derived from note text, so an index carried to a device that excludes more notes would hold content that device's rules keep out.

Christoph decided on 2026-12-07 (research "index-sync open questions", decision Q3) that the index is per device and never synced. Later changes depend on that rule: L6b (`index-sync`) keeps the index current from vault events, L7 (`retrieval`) and L9 (`public-api`) serve it, and any future idea of sharing an index has to start from here.

## Decision

1. **The index lives only in the device's IndexedDB** of the Obsidian app, one database per vault on that device. Nothing of it (vectors, sections, manifest) is written to the vault, its `.obsidian` folder or the plugin's folder.
2. **Each device builds its own index** from the notes its own scope rules allow. A device that has not built one has none, and has no semantic search until it builds.
3. **The vault's identity on the device is a random id kept in Obsidian's vault-specific local storage** (`App.saveLocalStorage`), never in the plugin's `data.json`. The database is named after it. Deleting the index clears the id.
4. **The saved index is a cache of derived data.** A different storage layout or model discards it; it is never migrated, merged or repaired, and losing it (eviction, Delete) costs only a rebuild.
5. **A one-way snapshot to a visible folder** (for example to seed a phone from a desktop) is not part of this decision. It may come later as its own change with its own ADR, only if a phone's own build proves too slow, and only with one writing device.

## Alternatives considered

- An index file in the vault or the plugin folder — rejected: sync tools carry it (conflict copies, Obsidian Sync Standard's 5 MB cap, git churn), and one device's index would be used on another with other rules or another model.
- The vault adapter's `writeBinary` outside synced folders — rejected: there is no folder that every sync tool skips on every platform.
- An id in `data.json` — rejected: it syncs, so two copies of a vault on one device, or a phone and a laptop, would point at the same database name.
- The vault name as the database name — rejected: two vaults with the same name collide; renaming a vault loses its index.
- Obsidian's undocumented per-vault `appId` — rejected: not part of the API.

## Consequences

- Easier: no sync conflicts, no size caps, no cross-device version skew; Delete and eviction are harmless; the scope rules of each device decide what its index holds.
- Harder: every device spends its own build time; a phone without the model has no semantic search (the keyword fallback is L7's); an index evicted by iOS is rebuilt.
- Follow-up: L6b keeps each device's index current; L7 and L9 report a device without an index or without the model through the status; a snapshot, if ever needed, gets its own ADR.
