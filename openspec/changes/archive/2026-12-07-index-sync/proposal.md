# Proposal: index-sync

## Why

After `index-store` (L6a) the index is saved on the device and loaded at start, but it changes only when the user selects "Build index". Between builds it does not follow edits, renames or deletions (section-index finding F1, carried by index-store), so it silently drifts from the vault. Search (L7) and the public API (L9) must never serve such an index: **this change must land before L7 serves anything.**

A phone has less battery and memory and a slower model (one WebAssembly thread on iOS, no thread measurement there), so automatic indexing there is opt-in per device: the product setting "Index on this device" is on for desktop and off for mobile.

This change is **L6b**, the second half of roadmap row L6 (split at the index-store BRIEF, pick 1). Christoph accepted its scope on 2026-12-07 in the index-sync BRIEF thread (picks 11 and 12: "all choices ok", 17:13:24Z; picks 13 to 20: "all ok", 20:06:31Z).

## What Changes

- **The index follows vault events.** Creating, editing, deleting and renaming a Markdown note, and Obsidian finishing its metadata for a note, mark that note. Each note is synced **2 s after its last event** (per note, not one global timer). A sync decides the note's scope first (ADR 0004), then takes index-store's incremental path: stamp check, split, embed only new texts, store, save.
- **Removals never wait.** A note that is deleted, renamed out of scope or found out of scope is removed from the index (and the removal saved) as soon as its 2 s have passed, also while indexing is paused, switched off on the device or the model is missing: it reads and embeds nothing.
- **Renames keep vectors.** A renamed or moved note keeps its stored sections under the new path; a folder move re-embeds nothing, a file rename re-embeds the sections whose header (title) changed.
- **Automatic start.** When "Index on this device" is on and the model is ready, a run starts on its own: a reconcile after the load at start, when the model becomes ready (download or import), when "Index on this device" is switched on, on Resume, and after a scope change (which today only removes notes; now notes that entered scope come in, and an "Indexed properties" change is re-split).
- **Reconcile** at start and every **30 minutes**: the incremental build over every note (only notes whose modification time or size changed are read; gone and out-of-scope notes removed; new ones added).
- **"Index on this device"**: a toggle in the "Index" group, default on (desktop app) and off (mobile app), stored per device in Obsidian's vault-specific local storage, never in `data.json`. Off stops every automatic run and keeps the stored index; "Build index" by hand still works; the status line says "Not kept up to date on this device."
- **"Build index" stays** the group's one call-to-action, its button and its command; it now runs a reconcile at once, joining a running automatic reconcile.
- **Pause/Resume** for this session (until Obsidian restarts, not stored): a running run stops after the batch in flight, events while paused are not queued for reading, Resume runs a reconcile. A default-style "Pause"/"Resume" button in the "Index" group and the commands "Pause indexing" and "Resume indexing", each shown only when it applies. Status line: "Paused until Obsidian restarts."
- **Notices:** automatic runs open no notice, except the first automatic build into an empty index (at most once until Obsidian restarts, so the user sees why the CPU is busy; if it fails, that one notice ends with the failure). "Build index" by hand shows the notice as today.
- **Failed automatic runs** set the status to failed and log it, open no notice and are not retried at once; the next event or the next 30-minute reconcile tries again.
- **The model loads only when something must be embedded** (index-store follow-up S2): a run with nothing to embed (all unchanged, only removals or moves) never loads it, so the start reconcile costs no model load.
- **Notes whose scope is not decided at load are kept** (index-store finding F8) until Obsidian's metadata decides them; they are never read while undecided.
- **ADR 0007 "The index follows the vault on its own, per device"** (accepted by Christoph on 2026-12-07, index-sync gate P).
- Docs: `docs/architecture.md`, `AGENTS.md` (Status line, pitfall "Vault index"), `README.md` ("Building the index").

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `vault-index`: the index follows the vault on its own. RENAMED and MODIFIED: "The index is built on the user's action" → "A build runs on the user's action or on its own". MODIFIED: "A build needs the downloaded model", "A build can be cancelled" (also a run that started on its own), "A scope change removes notes that left scope", "The Index group holds the status and the build buttons", "A build shows its progress in a notice", "Notes out of scope at load are removed", "The index logs counts and failures" (info start and end for a hand build and a reconcile that changed something), "Index logs never carry note content or out-of-scope paths". ADDED: "The index follows vault changes", "Changes are synced two seconds after the last change of a note", "Removals and moves do not wait for a run", "A rename keeps unchanged vectors", "The index starts on its own when it can", "A reconcile catches what events missed", "Indexing on this device can be switched off", "Indexing can be paused until restart", "A failed automatic run is not retried at once", "A run with nothing to embed does not load the model", "The status shows when the index is paused or not kept up to date", "The index logs its automatic runs", "The index logs its syncs at debug".
- `plugin-settings`: ADDED "Per-device settings stay on the device" (a setting of one device is kept in the vault-specific local storage of that device, never in the data file, and needs no settings version); MODIFIED "Buttons in the settings tab follow one style rule" (the "Index" scenario gains "Pause"/"Resume" in the default style).

## Settings, log output, public API

- **Settings:** one new per-device setting, "Index on this device" (on/off; default on in the desktop app, off in the mobile app), owned by `vault-index` and stored in vault-specific local storage on the device (key `latent-index-on-this-device`). Nothing is added to `data.json`; no migration; `SETTINGS_VERSION` stays 1. Pause is not a setting (session only).
- **Log output:** source `vault-index` gains info lines for automatic starts (with their reason), reconciles that changed something, pause, resume and the device toggle; debug lines for sync batches, the debounce firing, a reconcile that changed nothing and the reconcile timer; the existing build lines gain the run's reason. A failed automatic run uses the existing error line with its reason. The new Obsidian adapters (vault events, device toggle) log nothing. No path of an out-of-scope note, no note text, no property name at any level (design D13).
- **Public API:** none. The status gains `paused`, `deviceOff` and the running run's reason; L9 maps them (finding F4 grows, design D9).

## Out of scope

- Whole-bucket rewrites on a one-note edit (index-store S1; measure on a big vault first); cleaning up orphaned `latent-index-*` databases (F10); unloading the model when idle (L7, with query latency).
- A snapshot or a shared index; search, a keyword index, the public API (L7 to L9).
- A battery, charging or network rule on mobile.
- New settings in `data.json` or a settings migration.
- Edits to `.github/workflows/*` or `.github/scripts/*`; Latent's own `dev:obsidian` script (L-6, L-7).

## Known gaps

None fixed or partly fixed. L-6 and L-7 (UI checks borrow Copilot Agents' dev instance) and L-8 (Settings in its own window on Obsidian 1.15) shape the manual checks. No new gap: what this change cannot do is listed in design.md "Findings for later changes", each with the change it belongs to.

## Impact

- New: `src/core/ports/vault-events.ts` (`VaultEvents`), `src/core/ports/device-indexing.ts` (`DeviceIndexing`), `src/core/vault-index/index-sync.ts` (`IndexSync`: debounce, automatic starts, reconcile timer, device toggle, pause), `src/adapters/obsidian/vault-events.ts`, `src/adapters/obsidian/device-indexing.ts`, `tests/helpers/fake-vault-events.cjs`, ADR 0007 (Accepted).
- Changed: `src/core/vault-index/vault-index.ts` (run kinds, lazy model load, pending notes kept, removals and moves), `store.ts` and `persistent-store.ts` (`moveNote`), `status.ts`, `status-message.ts`, `src/ui/vault-index/build-notice.ts`, `src/ui/settings/vault-index-group.ts`, `src/ui/settings/context.ts`, `src/main.ts`, docs.
- No new dependency. Version `0.5.1` → `0.6.0` at ARCHIVE; the BRAT beta `0.6.0-beta.N` is cut from `feat/index-sync` at gate V.
