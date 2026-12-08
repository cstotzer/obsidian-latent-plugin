# 0007. The index follows the vault on its own, per device

- Status: Accepted (Christoph, 2026-12-07, index-sync gate P: "go UPDATE-1, accept all"; proposed at index-sync PROPOSE); partly superseded by [ADR 0008](0008-keyword-search-follows-the-vault-on-every-device.md) (decision 2, first sentence)
- Date: 2026-12-07
- Capabilities: vault-index, plugin-settings, retrieval, public-api, mcp-endpoint, query-view

## Context

Up to `index-store` (L6a) the index changes only when the user selects "Build index". Between builds it drifts from the vault: an edited note keeps its old vectors, a deleted or renamed note stays under its old path (section-index finding F1). Search (L7), the public API (L9), the MCP endpoint and the query view would then serve stale paths and stale content, and a note moved into an excluded folder would keep its vectors under a path that is no longer in scope.

At the same time a phone has less battery and memory and embeds far more slowly (one WebAssembly thread on iOS), and the vault syncs between devices, so a choice made on one device must not switch indexing on or off on another. Christoph decided on 2026-12-07 (index-sync BRIEF thread, picks 11, 12, 15 to 18) how the index is kept current. Later changes depend on that rule: every surface that serves the index, and every later change that adds a trigger.

## Decision

1. **The index follows the vault on its own.** Vault events (create, edit, delete, rename, metadata changed) are synced 2 s after a note's last event; a reconcile at start and every 30 minutes catches what events missed. Runs read only notes whose modification time or size changed, and embed only texts the note has no vector for.
2. **Automatic indexing is opt-in per device.** "Index on this device" decides whether runs start on their own on this device. It is kept in Obsidian's vault-specific local storage on the device, never in `data.json`, so sync never carries it. Its default is on in the desktop app and off in the mobile app. Off keeps the stored index; a build by hand still works. A pause holds until Obsidian restarts and is never stored.
3. **Removals and moves never wait.** A note that is gone or out of scope is removed, and a rename is applied, as soon as its 2 s have passed, in every state (paused, off, model missing): these steps read and embed nothing. The privacy boundary (ADR 0004) holds whatever the device toggle says.
4. **Reads and embeds happen only in runs, one at a time.** Event syncs, reconciles and the hand Build share one run engine; the model is loaded only when a run has something to embed.
5. **Consumers read the status, not an assumption.** A surface that serves the index takes `paused` and `deviceOff` (and `modelMissing`) from the status to tell a consumer the index may be stale; it never assumes the index is current.

## Alternatives considered

- Build only by hand (as up to L6a) — rejected: the index drifts silently, and L7 would serve gone or excluded paths.
- One setting in `data.json` for all devices — rejected: it syncs, so switching indexing off on a phone would switch it off on the laptop.
- Automatic indexing on every device by default — rejected: a phone would spend battery and minutes of CPU on a first build the user never asked for.
- Deletes and renames handled only inside runs — rejected: while paused, off or without the model, the index would hold gone or excluded paths for hours.
- A file watcher (`chokidar`) — rejected: Node only, no mobile; Obsidian's events already cover the vault.

## Consequences

- Easier: L7 to L9 can rely on an index that is current within seconds on a device where indexing is on, and on removals in every state.
- Harder: every trigger added later must go through the same run engine and respect the device toggle and the pause; the status grows flags that L9 must map (finding F4).
- Follow-up: L7 decides when to unload the model and how search behaves while the index is paused or off; L9 maps `paused` and `deviceOff`; a battery or charging rule on mobile would be its own change.
