# Design: index-sync

## Context

See proposal.md for why. What exists (`origin/main` at `d499f3a`, PR 14 `fix: confirmation dialogs open in the window of the button`, `0.5.1`, on top of `7713dd2`, PR 13 `feat: index store`, `0.5.0`):

- `VaultIndex` (`src/core/vault-index/vault-index.ts`, 745 lines): `load()` (once, after layout ready), `build()` (joins a running build), `cancel()`, `deleteIndex()`, `refreshNotIndexed()`, `dispose()`, and the scope reaction `onScopeChange` (stops a build with `by: 'scope-change'`, removes what left scope, never adds). `execute()` asks `ModelPresence.isReady()`, then `indexNotes()` calls `embedder.load(entry)` **before the first note**, so a build with nothing to embed still loads the model (index-store follow-up S2). `removeNotInScope()` at load removes `pending` notes too (index-store finding F8); `indexNote()` removes a stored note whose scope is `pending`.
- `PersistentSectionStore` over `MemorySectionStore`: `putNote`, `removeNote`, `stampOf`, `sectionsOf`, `vectorsOf`; dirty buckets by FNV-1a of the path; one save at a time. No move.
- Ports: `NoteReader` (`metadataReady`, `onMetadataResolved`, `stamp`, `read`), `VaultNotes` (`markdownPaths`, `facts`), `Embedder` (`load`, `embed`, `dispose`; no unload), `IndexIdStore` over `app.saveLocalStorage` (`ObsidianIndexId`, key `latent-index-id`), `Timers` (`setTimeout`/`clearTimeout` only, `src/core/embedding/model-files.ts`), `ModelPresence` (`isReady`, `subscribe`).
- `IndexScope.subscribe` announces `ScopeChange` with `cause` `rules`, `obsidian-excluded-files` or `properties`; `decide(path)` gives `pending` only while the rules use metadata and Obsidian has none for the note.
- `BuildNotice` (`src/ui/vault-index/build-notice.ts`) opens a notice on every status with state `indexing` and progress.
- The "Index" group (order 300): status, "Build index" (CTA), "Cancel", "Delete index on this device" (warning, dialog); no setting. Commands `build-index` (says "A build is running." while one runs) and `delete-index`.
- Obsidian (`obsidian` 1.16.0 typings): `Vault.on('create' | 'modify' | 'delete' | 'rename')`, `rename` passes `oldPath`; `create` fires for every file while the vault loads unless registered inside `onLayoutReady`; `MetadataCache.on('changed')` fires when a file's cache is (re)built and **not on a rename**; `Platform.isMobile` is the UI mode, `Platform.isMobileApp` the Capacitor app.

## Goals / Non-Goals

**Goals:** a vault-event sync with a per-note 2 s debounce; removals and moves that never wait; automatic starts and a 30-minute reconcile; "Index on this device"; pause/resume; the notice rule; failed automatic runs without retry; a lazy model load; pending notes kept at load; log points; ADR 0007 (accepted at gate P).

**Non-Goals:** whole-bucket rewrites (S1), orphaned databases (F10), unloading the model (L7), any battery or charging rule, search and the API (L7 to L9), new settings in `data.json`.

## Accepted picks

Christoph accepted these on 2026-12-07 in the index-sync BRIEF thread ("Christoph, 2026-12-07, index-sync BRIEF thread": picks 11 and 12 "all choices ok" at 17:13:24Z; picks 13 to 20 "all ok" at 20:06:31Z). Every fact behind them was re-checked at PROPOSE (Evidence); one detail did not hold as the brief wrote it (`Platform.isMobile`, D7).

| # | Pick | Where it lands |
|---|---|---|
| 11 | Events (`create`, `modify`, `delete`, `rename`, metadata `changed`), 2 s debounce per note; automatic start at load; reconcile at start and every 30 min, reading only changed stamps | D2, D3, D6 |
| 12 | "Index on this device": on (desktop), off (mobile), vault localStorage, never `data.json`; off keeps the index; pause/resume session only, button + command | D7, D8 |
| 13 | One change, about 15 tasks; above 15 split off `index-pause` | 14 tasks, no split (tasks.md) |
| 14 | No notice for automatic runs except the first automatic full build into an empty index; the hand Build as today | D10 |
| 15 | Automatic start also at model ready, device on, resume, after a scope change | D6 |
| 16 | "Build index" stays the one CTA, runs a reconcile at once, works when the device toggle is off; status "Not kept up to date on this device." | D2, D7, D9 |
| 17 | Pause stops after the batch; events while paused not queued; Resume reconciles; "Paused until Obsidian restarts."; default-style button, two commands shown only when they apply | D8 |
| 18 | Failed automatic run: status and log, no notice, no immediate retry | D6 |
| 19 | In: lazy model load (S2), pending notes kept at load (F8), rename reuses vectors. Out: S1, F10, idle unload | D5, D11, D12 |
| 20 | Log points (source `vault-index` in core; adapters log nothing); no new library; beta at gate V; `0.6.0` | D13, Libraries, D14 |

## Decisions

Status: D1, D7 (except its default source), D10 (rule), D11, D12, D13 and D14 carry out accepted picks. The decisions put to Christoph at gate P were **accepted by Christoph on 2026-12-07, index-sync gate P** ("go UPDATE-1, accept all", 20:31:55Z, message cmsg_01JFeYtwwdns7gBVg3jASaW5GXEkxCuE9jzPPqD6yt6XJx): ADR 0007 (D15); Q1 (D2), Q2 (D3), Q8 (D4), Q3 (D5), Q5 (D7's port shape), D8's hand Build while paused, Q4 (D9), Q6 (D10's mechanism), D13's texts and keys (automatic starts with reason `interval` stay at info, pick 20) and Q7 (the spec as listed). Gate P findings 1 to 4 were applied in UPDATE-1: the build log requirement (D13), Build/Cancel/Pause visibility and cancelling an automatic run (D2, D8), the empty-index notice once per session (D10), and the status texts kept here, not in the spec (D9). No decision is Proposed any more.

### D1. Folders, ports and files

| File | Holds |
|---|---|
| `src/core/ports/vault-events.ts` | `VaultEvent` (`{ kind: 'changed', path }`, `{ kind: 'deleted', path }`, `{ kind: 'renamed', path, oldPath }`) and `VaultEvents.subscribe(listener): () => void` (D3) |
| `src/core/ports/device-indexing.ts` | `DeviceIndexing`: `get(): boolean \| null`, `set(on: boolean): void` (D7) |
| `src/core/vault-index/index-sync.ts` | `IndexSync`: the debounce, the automatic starts, the reconcile timer, the device toggle and pause (D3, D6 to D8); `SYNC_DELAY_MS` (2,000), `RECONCILE_INTERVAL_MS` (1,800,000) |
| `src/core/vault-index/vault-index.ts` | run kinds `reconcile`/`sync`, the run queue, `applyChanges` (removals and moves at once), the lazy model load, pending notes kept, `setAutomatic` (status flags) (D2, D4, D11, D12) |
| `src/core/vault-index/store.ts`, `persistent-store.ts` | `SectionStore.moveNote(from, to, keepStamp)` (D5) |
| `src/core/vault-index/status.ts`, `status-message.ts` | `RunReason`, `IndexStatus.paused`, `deviceOff`, `running`, `RunSummary.reason`, `by` gains `pause`/`device-off`; texts (D9) |
| `src/adapters/obsidian/vault-events.ts` | `ObsidianVaultEvents` over `vault.on` and `metadataCache.on('changed')`, registered through `registerEvent` (D3) |
| `src/adapters/obsidian/device-indexing.ts` | `ObsidianDeviceIndexing` over `app.loadLocalStorage`/`saveLocalStorage`, key `latent-index-on-this-device` (D7) |
| `src/ui/vault-index/build-notice.ts` | opens only for a run whose `running.notice` is true (D10) |
| `src/ui/settings/vault-index-group.ts`, `context.ts` | the toggle row, Pause/Resume, row order; `IndexActions` gains `deviceIndexing`, `setDeviceIndexing`, `pause`, `resume` (D7, D8) |
| `src/main.ts` | wires `ObsidianVaultEvents`, `ObsidianDeviceIndexing` and `IndexSync`; subscribes inside `onLayoutReady`; the commands `pause-indexing` and `resume-indexing` (`checkCallback`); `build-index` says "A build is running." only for a hand build (D2, D8) |

No new folder, so no new lint block. Core still imports nothing from Obsidian: `IndexSync` gets the ports, `Timers`, `now()` and `mobileApp: boolean`.

### D2. Run kinds and the queue (Q1) — accepted by Christoph on 2026-12-07

**Pick: one run engine in `VaultIndex`, two kinds over the same incremental pipeline, one run at a time.**

- `reconcile` walks every Markdown path (today's `indexNotes`: metadata wait, scope first, stamp check, `removeGone`). Started by `build()` (reason `user`, the hand Build) or `reconcile(reason)` (automatic: `load`, `model-ready`, `device-on`, `resume`, `scope-change`, `interval`).
- `sync(paths)` (reason `events`) runs the same per-note step (`indexNote`, `embedBatch`, `storeNote`) over just those paths: no metadata wait for the whole vault (a note without metadata is skipped as today and retried at its `changed` event), no `removeGone` over the store. `total` is the number of paths.
- **Joining and queuing.** A reconcile asked for while a reconcile runs joins it (as `build()` does today); a hand `build()` that joins an automatic reconcile turns its notice on (D10). A reconcile asked for while a sync runs is queued and starts when the sync ends; its promise resolves at the queued run's end. Paths asked for while any run runs are queued; when the run ends, a queued reconcile runs first and drops the paths queued before it started (it reads them by their stamps anyway); paths queued during it run as one sync after it.
- **What a hand Build does while an event sync runs:** waits for the sync (seconds at most), then runs the reconcile with its notice; the command does not say "A build is running." because no hand build runs.
- **Cancel** (button, `by: 'user'`) stops any running run, a hand Build or one that started on its own, after its batch and drops the queue; nothing restarts because of the cancel, and the next event, the next 30-minute tick or the user's action starts again (gate P finding 2). The button is therefore shown during any run, while "Build index" is hidden only during a hand build, so the user can turn an automatic reconcile into a hand Build with its notice (D8, D10). Pause and the device toggle stop runs with `by: 'pause'` or `by: 'device-off'` (D7, D8).
- `lastRun` comes from reconciles only; a sync updates the counts, `updatedAt` and, when it fails, the error (D6).

Rejected: a separate `SyncRun` class beside `VaultIndex` (two engines would need their own scope re-decision, saves and stop rules, and could store the same note concurrently); treating every event as a full reconcile (reads the scope of every note per keystroke burst and re-lists the vault).

### D3. The event port, the debounce and the timers (Q2) — accepted by Christoph on 2026-12-07

- **Port.** `VaultEvents.subscribe(listener)`; the adapter `ObsidianVaultEvents` registers `vault.on('create' | 'modify' | 'delete' | 'rename')` and `metadataCache.on('changed')` through `registerEvent` and maps them: `create`, `modify` and `changed` → `changed`; `delete` → `deleted`; `rename` → `renamed` with `oldPath`. Only `TFile`s with extension `md` count; a rename that turns a `.md` into another extension is `deleted` for the old path, the reverse is `changed` for the new one. **A folder rename** (`TFolder`) is expanded by the adapter into one `renamed` per Markdown file under the new folder (old path = old folder + the rest), so a move works whether or not Obsidian also fires per-file renames (a second move of the same note finds nothing under the old path and is a no-op). The adapter logs nothing.
- **Registration after layout ready.** `main.ts` creates `IndexSync` in `onload` but calls `indexSync.start()` (which subscribes) inside `workspace.onLayoutReady`, together with `vaultIndex.load()`; the vault's start-up `create` events never reach the index. Events that arrive while the load runs are debounced as usual, and `applyChanges` awaits the load before it touches the store.
- **Debounce: a map of deadlines and one timer.** `IndexSync` keeps `due: Map<path, deadline>` (deadline = `now() + SYNC_DELAY_MS`, reset by each event for that path) and `renames: Map<newPath, oldPath>` (a chain a → b → c keeps c ← a). One `Timers` timer is armed for the earliest deadline; when it fires, every path whose deadline passed is taken as one batch and the timer is re-armed for the next deadline. A git checkout or a sync tool touching 1,000 files makes one timer and one batch, not 1,000 timers. Rejected: one timer per path (correct but 1,000 timers in an event storm); one global timer (an edit in one note would delay every other note).
- **The batch:** `vaultIndex.applyChanges({ paths, renames })` does D4 at once and returns the paths that need a read; when automatic indexing is allowed (D6), `IndexSync` asks `vaultIndex.sync(those)`; otherwise they are dropped (pick 17: not queued; the next reconcile catches them by their stamps).
- **The 30-minute reconcile:** a chained `setTimeout` of `RECONCILE_INTERVAL_MS` through `Timers` (no `setInterval` in the port, so none is added), armed while automatic indexing is allowed and cleared on pause, device off and `dispose()`; each tick asks `reconcile('interval')` and re-arms. Debug lines when it is set and cleared.

### D4. Removals and moves do not wait for a run (Q8) — accepted by Christoph on 2026-12-07

**Pick: every due path is decided at once, in every state; only reads wait for a run.** `applyChanges` (after the load) does, per due path, without the model and without reading a note:

1. a rename whose new path is in scope or not decided yet → `moveNote` (D5); out of scope → the old path is removed;
2. a path that is gone (`reader.stamp(path)` null) → removed;
3. a path out of scope (not `pending`) → removed;
4. a path not decided yet → kept, no read (D12);
5. a path in scope whose stamp differs from the stored one, or that has no stored stamp or no entry → returned for a read.

One save follows when anything was removed or moved. **Why also when paused, off or without the model:** the privacy boundary ("content excluded by the user's rules is never … stored") and ADR 0004 hold in every state, and these steps read and embed nothing, so they cost no battery; pick 17's "events while paused are not queued" is kept for reads. Without this, a note moved into an excluded folder while "Index on this device" is off would stay in the index under its old path until the next load.

**A run that is in flight** may hold a queued note whose path was just removed or moved: `storeNote` also checks that the file still exists (`reader.stamp(path)` not null) and counts it `missing` otherwise, so a run never puts an old path back.

Rejected: handling deletes and renames only inside runs (they would wait for the device toggle, the pause and the model, so the index could hold gone or excluded paths for hours); removing at the event without the 2 s debounce (a rename is often a delete + create pair inside a sync tool; the debounce sees the settled state).

### D5. Rename (Q3) — accepted by Christoph on 2026-12-07

**Pick: a store operation `moveNote(from, to, keepStamp)`.** It rewrites the `path` of the note's rows (vectors stay where they are in the flat array), moves the stamp when `keepStamp` (dropped otherwise), and marks the buckets of both paths dirty, so the next save writes the old path's removal and the new path's records in one transaction. `keepStamp` is true when the file name (title) is unchanged, i.e. a folder move: the note's headers do not hold its folder, so nothing is read or embedded. A changed file name drops the stamp: the note is returned for a read (D4 step 5), every part's header holds the new title, so its hashes differ and its sections are embedded again with the new title, as the pick says.

- **Out of scope after the rename:** the old path is removed, nothing is stored under the new one (D4 step 1).
- **Into scope from out of scope:** nothing is stored under the old path; the new path is returned for a read and indexed in full.
- **A folder:** one `renamed` per note (D3), each a move with `keepStamp` true.
- **New path not decided yet** (rare: a rename keeps Obsidian's metadata): moved and kept undecided (D12).

Rejected: remove + re-read with the old path's vectors offered for reuse (a folder move would read every moved note, because no stamp is stored under the new path; and reuse across paths needs a second lookup).

### D6. Automatic starts, refusals and failed runs (picks 11, 15, 18)

`IndexSync.allowed()` = "Index on this device" on, not paused, `!status.modelMissing`. When allowed, it asks `vaultIndex.reconcile(reason)`:

| Reason | When |
|---|---|
| `load` | after `vaultIndex.load()` resolves (the load itself always runs, D7) |
| `model-ready` | `status.modelMissing` turns from true to false (download or import finished; `VaultIndex` already sets it from `ModelPresence.subscribe`) |
| `device-on` | "Index on this device" switched on |
| `resume` | Resume |
| `scope-change` | 2 s after the last `ScopeChange` (any cause; `properties` makes it a re-split run, which embeds only new texts); `VaultIndex`'s own scope reaction runs first and removes what left scope |
| `interval` | the 30-minute timer |

Nothing starts while not allowed. A refusal of an automatic run (the model went missing between the check and the run) logs at debug and opens no notice. **A failed automatic run** (`model-load-failed`, `embedding-failed`, `internal`) ends as a failed build does today (state `error`, the message, `Index build failed` at error, now with `reason`), opens no notice (D10), and `IndexSync` starts nothing because of it: the next event, the next tick or the user's action tries again (pick 18). A failed sync sets the same error; the next successful run clears it.

### D7. "Index on this device" (picks 12, 16; Q5) — port shape accepted by Christoph on 2026-12-07; default source corrected at PROPOSE

- **Port (Q5 pick): `DeviceIndexing.get(): boolean | null` and `set(on)`; the default lives in core.** `IndexSync` reads `get() ?? !mobileApp`, so the platform rule is tested without Obsidian; the adapter only stores. `set` is called only when the user flips the toggle, so an untouched device keeps following the default.
- **Default source:** the brief says `Platform.isMobile`. That is the UI mode (a desktop window emulating mobile reports it too). The runtime fact is `Platform.isMobileApp`, the same distinction `AGENTS.md` makes for `isDesktopApp`; `main.ts` passes `mobileApp: Platform.isMobileApp`. This keeps the pick's meaning (desktop app on, mobile app off).
- **Storage:** `ObsidianDeviceIndexing` uses `app.loadLocalStorage`/`saveLocalStorage` (vault-specific, per device, `@since 1.8.7`, below `minAppVersion` 1.15.1) under the key `latent-index-on-this-device`, value `true`/`false`; anything else reads as null. Never `data.json`, so no `SETTINGS_VERSION` change and no migration. Delete does not clear it (it removes the index, not the preference).
- **Off:** a running automatic run stops after its batch (`by: 'device-off'`; a hand Build goes on), due reads are dropped (D4 still runs), the reconcile timer is cleared, a pause ends, `status.deviceOff` true, info `Index on this device` `{ on: false }`. The stored index still loads at start; "Build index" by hand works (pick 16).
- **On:** `deviceOff` false, timer armed, `reconcile('device-on')`, info `{ on: true }`.
- **`plugin-settings`:** its purpose is the data file, and its tab rules apply to every group, so it gets one ADDED requirement for per-device settings (kept on the device, never in the data file, no settings version) and the "Index" button scenario; the setting itself (name, values, default per platform) is specified in `vault-index`, which owns it.

### D8. Pause/resume (pick 17)

- `IndexSync.pause()`: `paused` true; the running run stops after its batch (`by: 'pause'`, any run, also a hand Build: pause means stop indexing); queued reads dropped; reconcile timer cleared; `status.paused` true; info `Indexing paused`. Not stored: a new `IndexSync` (a restart) starts unpaused.
- `IndexSync.resume()`: `paused` false; timer armed; `reconcile('resume')`; info `Indexing resumed`.
- **A hand Build while paused (accepted by Christoph on 2026-12-07): one reconcile that leaves the pause on.** Same rule as "Build index" with the device toggle off (pick 16): the hand Build is a one-off update; Resume stays the one way back to automatic indexing, so a pause never ends silently. Rejected: Build resumes (the user would have to pause again, and the status would change under them).
- **UI:** a row with one default-style button, "Pause" or "Resume", visible only while "Index on this device" is on. "Build index" (call-to-action) is hidden only while a hand build runs and stays shown during a run that started on its own; "Cancel" (default style) is shown during any run (D2; gate P finding 2). Commands `pause-indexing` "Pause indexing" (`checkCallback`: device on and not paused) and `resume-indexing` "Resume indexing" (paused).

### D9. Status (Q4) — accepted by Christoph on 2026-12-07

**Pick: flags for paused and device off, and a `running` field for the run in progress,** because they combine with any state (a ready index that is paused; a failed one that is off), as `modelMissing` and `unsaved` do.

```ts
export type RunReason = 'user' | 'load' | 'model-ready' | 'device-on' | 'resume' | 'scope-change' | 'interval' | 'events';
export interface IndexStatus {
  // … as today, plus:
  readonly paused: boolean;
  readonly deviceOff: boolean;
  /** Only while state is 'indexing'. */
  readonly running?: { readonly kind: 'reconcile' | 'sync'; readonly reason: RunReason; readonly notice: boolean };
}
// RunSummary gains reason: RunReason; by gains 'pause' | 'device-off'.
```

- `VaultIndex.setAutomatic({ paused, deviceOff })` is how `IndexSync` puts the flags into the status.
- **Texts:** during a run with reason `user` "Building: 3 of 219 notes." as today; any other reason "Updating: 3 of 12 notes."; after a reconcile "Last build: …" for `user` and "Last update: …" for an automatic one; with `paused` one more sentence "Paused until Obsidian restarts."; with `deviceOff` "Not kept up to date on this device." (the flags never both hold: device off ends a pause). The model-missing and unsaved sentences stay.
- **L9 mapping (finding F4, extended):** `paused` and `deviceOff` mean "may be stale" for a consumer; `api.v1`'s `IndexStatus` needs an additive field (for example `autoUpdate: 'on' | 'paused' | 'off'`) or a `degraded` reason; `running.kind`/`reason` map to `indexing` with an optional trigger.

### D10. Notices (pick 14; Q6) — mechanism accepted by Christoph on 2026-12-07

**Pick: the status says whether the running run wants a notice (`running.notice`), and `BuildNotice` opens only for those.** `notice` is true for reason `user`, and for an automatic reconcile that starts while the store holds no note and the scope counts at least one note in scope ("the first automatic full build into an empty index"). A hand `build()` that joins an automatic reconcile sets it true (the notice opens at the next progress). `BuildNotice` keeps its timers and its end text; it ends only a notice it opened, as today. **Once until Obsidian restarts** (gate P finding 3, pick 18): `VaultIndex` keeps a session flag `emptyBuildNoticeShown` (in memory, never stored) and sets it when it gives an automatic reconcile `notice: true`; while it is set, no automatic run gets a notice, even into an empty index. If that one run fails or is cancelled, its notice ends with the outcome as a hand Build's would ("failed" with the message, or "cancelled"), and later automatic runs in the session open none: a model that cannot load after a Delete opens one notice, not one per event or tick. A hand Build is not affected (it always has its notice). A restart (a new `VaultIndex`) clears the flag.

Rejected: an event "notice wanted" beside the status (a second channel to keep in order with the status); `BuildNotice` deciding from `counts` itself (it cannot tell a hand Build from an automatic one).

### D11. The model loads only when something must be embedded (pick 19, S2)

`execute()` keeps `ModelPresence.isReady()` at the start (it reads the downloads state, not the worker). `embedder.load(entry)` moves from the start of `indexNotes` to the first `embedBatch` of the run (`ensureModel(run)`, once per run; `Embedder.load` already answers `alreadyLoaded` when the worker has it). A run that only finds unchanged notes, removals, moves or all-reused parts never calls it. A load failure is still `model-load-failed`, now raised when the first batch needs it. The model is not unloaded when idle (finding F12, L7).

### D12. Pending notes are kept (pick 19, F8)

`removeNotInScope()` at load, `onScopeChange` and `indexNote()` keep a stored note whose decision is `pending` (no read, no removal) and add it to `VaultIndex`'s `undecided` set. `IndexSync` listens to `reader.onMetadataResolved` and feeds `undecided` paths into the due set; the metadata `changed` event of such a note does the same on its own. `applyChanges` then decides: out of scope → removed; in scope with an equal stamp → kept, nothing read; in scope and changed → read. ADR 0004 holds: a `pending` note is never read, and keeping vectors stored by an earlier build reads nothing; serving surfaces ask `IndexScope` per result (ADR 0004), so an undecided note is never served (finding F13). The scenario "A note not decided yet" of "Excluded notes are never read" is unchanged.

### D13. Log points — accepted pick (brief section 4, pick 20); texts and keys accepted by Christoph on 2026-12-07

Source `vault-index`, all in core. The MODIFIED requirement "The index logs counts and failures" keeps the info start and end lines for a hand build and for a reconcile on its own that changed something; one that changed nothing ends at debug, and event syncs log only at debug (gate P finding 1). Every line has a test with the recording log; the debug privacy test covers events, syncs, moves and removals.

| Level | Text | Details | Never |
|---|---|---|---|
| info | `Index build started` (existing) | adds `reason`; for automatic reconciles this is the "automatic start" line | paths |
| info | `Index build finished` (existing) | adds `reason`; for an automatic reconcile only when it changed something (`notes` > 0, or removed or moved > 0), with `removed`, `moved` | paths |
| debug | `Index build finished` | an automatic reconcile that changed nothing (same details) | paths |
| error | `Index build failed` (existing) | adds `reason` | paths |
| info | `Indexing paused`, `Indexing resumed` | — | — |
| info | `Index on this device` | `on` | — |
| debug | `Index sync` | per sync run: `notes`, `read`, `sections`, `reused`, `removed`, `moved`, `failed`, `ms` | paths |
| debug | `Index changes applied` | per due batch with something removed or moved: `removed`, `moved`, `undecided` | paths |
| debug | `Index sync due` | the debounce firing: `notes`, `reads` | paths |
| debug | `Index reconcile scheduled`, `Index reconcile timer cleared` | `minutes` | — |
| debug | `Automatic index run refused` | `reason`, `refusal` (`model-missing`) | — |

Paths only at debug and only for in-scope notes that failed (`Note not indexed`, as L5). **Never** a path of an out-of-scope or undecided note at any level, never note text or embedded text, never property names. `ObsidianVaultEvents` and `ObsidianDeviceIndexing` log nothing (they translate no error). Every key was checked against `SECRET_KEY` and the redacted keys in `src/core/diagnostics/redact.ts` (`reason`, `on`, `moved`, `read`, `undecided`, `refusal`, `minutes` are none of them).

### D14. Version and beta (pick 20)

The gate V step cuts the BRAT beta `0.6.0-beta.N` from `feat/index-sync` (runbook 3a, before any bump) for the phone check; ARCHIVE ticks its task. ARCHIVE bumps `package.json`, `package-lock.json`, `manifest.json` to `0.6.0` and adds `"0.6.0": "1.15.1"` to `versions.json` as the last commit before the draft PR.

### D15. ADR 0007 — accepted by Christoph on 2026-12-07

`docs/adr/0007-the-index-follows-the-vault-on-its-own-per-device.md` (Accepted, 2026-12-07): the index follows the vault through events and reconciles; automatic indexing is opt-in per device and stored on the device; removals and moves never wait; reads and embeds happen only in runs, one at a time. It constrains L7, L9, the MCP endpoint and the query view (they read the status flags instead of assuming a fresh index) and every later change that adds a trigger. Christoph accepted it on 2026-12-07 at index-sync gate P.

## Libraries

| Need | Choice | Why / why not |
|---|---|---|
| Per-note debounce, reconcile timer | **core `Timers` port** — chosen | Already the timer port of core; a map of deadlines and one timer is a few lines and testable with `tests/helpers/fake-timers.cjs` |
| | Obsidian's `debounce()` — rejected | Core cannot import `obsidian`; it debounces one function, not per key |
| | `lodash.debounce` / `p-debounce` — rejected | One function, not per key; a dependency for a few lines |
| Watching files | **Obsidian's vault and metadata events** — chosen | Cover the vault on every platform, mobile included |
| | `chokidar` or any file watcher — rejected | Node only (no mobile), sees `.obsidian` and non-notes, and duplicates what Obsidian already reports |

No new dependency.

## Platform differences

- Default of "Index on this device": on in the desktop app (Windows, macOS, Linux), off in the mobile app (iOS, Android), by `Platform.isMobileApp` (D7).
- Mobile apps suspend timers in the background; a debounce or tick that was due fires when the app returns, and a killed app reconciles at the next start. No battery or charging rule (out of scope).
- Everything else (events, local storage, the group, the commands) is the same on desktop and mobile. No Node or Electron API.

## Risks / Trade-offs

- [Event storms: git checkout, a sync tool, a folder move of thousands of notes] → one timer and one batch (D3); `applyChanges` reads nothing; the sync reads only notes whose stamps changed; one save per batch.
- [A sync per edit writes the note's whole bucket, about 84 KB in the dev vault (S1)] → accepted for now (pick 19, out); measure on a big vault later.
- [Obsidian saves a note about every 2 s while typing, so a sync can run mid-typing] → the accepted 2 s; the metadata `changed` event resets the wait too; an extra sync re-embeds one or two sections.
- [`notIndexed` is recounted over the vault after every run] → one `decide` per note (no read); fine for thousands of notes; a later change can count incrementally if a big vault shows it.
- [Folder rename events differ between Obsidian versions] → the adapter expands a folder rename itself and duplicate moves are no-ops (D3); VERIFY records which events a folder move fires.
- [A note renamed into a path not decided yet stays undecided until `resolved` or the next reconcile] → rare (a rename keeps metadata); never read or served while undecided.
- [Pause during a hand Build stops it] → the status says why (paused); Build by hand works while paused.

## Migration Plan

None for settings (`SETTINGS_VERSION` stays 1; "Index on this device" lives in local storage and defaults when absent). An index saved by `0.5.x` loads as before; the first start reconcile only reads notes changed since. Rollback to `0.5.x` ignores the local storage key and builds by hand as before.

## Evidence

**Facts the BRIEF task gave, re-checked at PROPOSE (2026-12-07):**

| Brief fact | Checked | Holds |
|---|---|---|
| `origin/main` at `d499f3a` (PR 14, `0.5.1`) on `7713dd2` (PR 13) | `git fetch`; `git log`; `package.json` | yes; local `main` was at `7713dd2` and was fast-forwarded to `d499f3a`; `feat/index-sync` cut there |
| No `feat/index-sync`, no open PR | `git branch -a`, `gh pr list` | yes |
| `vault-index.ts` is 745 lines; `build()` joins; `execute()` asks `isReady()`; `indexNotes()` loads the model before the first note; `Embedder` has no unload | read | yes |
| `onScopeChange` stops a build and removes what left scope, never adds | read | yes (it also removes `pending` notes, D12) |
| `BuildNotice` opens for every `indexing` state | read | yes (once progress exists) |
| `Timers` has only `setTimeout`/`clearTimeout` | `src/core/embedding/model-files.ts` | yes |
| `ModelPresence.subscribe` exists | `vault-index.ts`, `main.ts` | yes, over `downloads.subscribe` |
| `create` fires for every file while the vault loads | `obsidian.d.ts` (1.16.0) at `Vault.on('create')` | yes: "also called when the vault is first loaded … register … inside onLayoutReady" |
| `Platform.isMobile` for the default | `obsidian.d.ts` | **does not hold as written:** `isMobile` is "the UI is in mobile mode"; `isMobileApp` is the Capacitor app. D7 uses `isMobileApp` |
| `SETTINGS_VERSION` 1; groups 100, 200, 300, 900; `minAppVersion` 1.15.1 | `migrations.ts`, `*/settings.ts`, `manifest.json` | yes |
| Dev vault numbers (219 notes, 866 sections, 99.8 s full, 1.16 s unchanged, 16 buckets of ~84 KB) | index-store VERIFY, via the brief | not re-measured here (no code in PROPOSE); VERIFY records the start reconcile's time |

**Also checked:** `MetadataCache.on('changed')` is "not called when a file is renamed" (`obsidian.d.ts`), so renames come only from `Vault.on('rename')`; `loadLocalStorage`/`saveLocalStorage` are `@since 1.8.7` and vault-specific. No measurement and no `browser_evaluate` in PROPOSE: which events one folder move fires is recorded in VERIFY (task 6.1).

### Requirement → test

| Requirement (vault-index) | Test (`tests/`) |
|---|---|
| A build runs on the user's action or on its own (RENAMED, MODIFIED) | `vault-index-sync.test.cjs`: device off → nothing at load; hand Build with device off works; Build twice; a hand Build joins an automatic reconcile and turns its notice on; `plugin-load.test.cjs` (command says "A build is running." only for a hand build) |
| A build can be cancelled (MODIFIED) | `vault-index-build.test.cjs` (hand cancel unchanged); `vault-index-sync.test.cjs`: cancel of an automatic reconcile stops after the batch, keeps the completed notes, drops the queue, starts nothing; the next event syncs as usual |
| A build needs the downloaded model (MODIFIED) | `index-sync.test.cjs`: model missing at start → load, no run, no notice; `vault-index-build.test.cjs` (refusal unchanged) |
| A scope change removes notes that left scope (MODIFIED) | `vault-index-persist.test.cjs` (removal saved; a pending note kept); `index-sync.test.cjs` (rule removed with device on → reconcile `scope-change` brings the notes back; off → not) |
| The Index group holds the status and the build buttons (MODIFIED) | `vault-index-group.test.cjs`: row order, toggle off on mobile, "Build index" hidden only during a hand build and shown during an automatic run, "Cancel" during any run, Pause/Resume only while the device toggle is on and their swap, one CTA |
| A build shows its progress in a notice (MODIFIED); Automatic runs open no notice | `vault-index-notice.test.cjs`: notice only with `running.notice`; an automatic sync opens none; the first automatic reconcile into an empty index opens one; a later one none; a failing first automatic reconcile into an empty index ends its notice with the failure and no later automatic run in the session opens one |
| Notes out of scope at load are removed (MODIFIED) | `vault-index-load.test.cjs`: pending kept, never read; late metadata in scope → kept, no read, no embed; with the tag → removed and saved |
| The index logs counts and failures (MODIFIED) | `vault-index-build.test.cjs` ("A finished build at level info": hand build start and end at info, unchanged); `vault-index-sync.test.cjs` / `index-sync.test.cjs` with the recording log (D13): an automatic reconcile that changed something ends at info with `reason`, one that changed nothing ends at debug, an event sync logs only at debug |
| Index logs never carry note content or out-of-scope paths (MODIFIED) | debug privacy test in `index-sync.test.cjs`: create, edit, rename, delete under `Privat/`, a move into it → no `Privat`, no text, no property names in any line |
| The index follows vault changes | `index-sync.test.cjs` with the fake event source, fake reader with stamps and counting embedder: one edited section embedded, four reused; a created note indexed; a `stale-metadata` note read again at its `changed` event; events before `start()` ignored |
| Changes are synced two seconds after the last change of a note | `index-sync.test.cjs` (fake timers): nothing before 2 s of quiet; a burst → one sync; two notes 1.5 s apart → each at its own 2 s; one timer pending in a storm of 1,000 paths; an event during a run synced after it |
| Removals and moves do not wait for a run | `index-sync.test.cjs`: delete while paused, device off and model missing → removed and saved; a move into `Privat/` with device off → neither path; a run in flight does not store a path removed meanwhile |
| A rename keeps unchanged vectors | `vault-index-store.test.cjs` / `vault-index-persist.test.cjs` (`moveNote`: rows, stamp, both buckets dirty, reload equal); `index-sync.test.cjs`: folder move (12 notes, no read, no embed), file rename (re-embedded), renamed out of scope, into scope; `obsidian-vault-events.test.cjs` (folder expansion, extension changes, non-Markdown ignored) |
| The index starts on its own when it can | `index-sync.test.cjs`: `load`, `model-ready`, `device-on`, `resume`, `scope-change` each start one reconcile with that reason; none with model missing, device off or paused |
| A reconcile catches what events missed | `index-sync.test.cjs` (fake timers, shortened interval option): ticks every interval, reads only changed stamps; timer cleared on `dispose`, pause, device off |
| Indexing on this device can be switched off | `index-sync.test.cjs` (default by `mobileApp`, `get()` null → default, stored value wins; off stops an automatic run, not a hand Build); `obsidian-device-indexing.test.cjs` (only `loadLocalStorage`/`saveLocalStorage`, key, values, nothing through `saveData`) |
| Indexing can be paused until restart | `index-sync.test.cjs`: pause stops after the batch; events not read; Resume reconciles; a new `IndexSync` is unpaused; hand Build while paused leaves it paused; `plugin-load.test.cjs` (`checkCallback` of both commands) |
| A failed automatic run is not retried at once | `index-sync.test.cjs`: a failing embedder → status error, no notice, no new run until the next event or tick; empty index and a model that cannot load → the start reconcile's notice ends with the failure, a later sync opens none |
| A run with nothing to embed does not load the model | `vault-index-build.test.cjs` / `index-sync.test.cjs`: counting embedder `load` 0 for an unchanged reconcile, removals only, a folder move |
| The status shows when the index is paused or not kept up to date | `vault-index-status-message.test.cjs`: "Updating", "Last update", the paused and device-off sentences |
| The index logs its automatic runs; The index logs its syncs at debug | `index-sync.test.cjs` with the recording log: each line of D13 (source, level, text, details) |
| (plugin-settings) Per-device settings stay on the device; Buttons … one style rule | `obsidian-device-indexing.test.cjs`, `vault-index-group.test.cjs` (Pause/Resume default style), `settings-store.test.cjs` unchanged (no key in `data.json`) |

## Findings for later changes

No new known gap; each item names where it belongs.

- **F4 (L9, extended):** `paused`, `deviceOff` and `running` need a mapping in `api.v1`'s `IndexStatus` (D9).
- **F12 (L7):** the model stays loaded once a run loaded it; whether to unload it when idle is L7's call, with query latency (pick 19).
- **F13 (L7, L9, MCP, query view):** a stored note kept while its scope is undecided (D12) must not be served; ADR 0004 already makes every surface ask `IndexScope` per result.
- **S1 (later, carried):** a sync after one edit rewrites the note's whole bucket; measure on a big vault before splitting buckets further.
- **F10 (later, carried):** orphaned `latent-index-*` databases after a blocked Delete.
- **F14 (later, mobile):** no battery or charging rule; the phone check records whether automatic indexing on a phone needs one.
