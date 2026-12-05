# Design: settings-and-logging

## Context

See `proposal.md` (Why). Latent today is the `scaffold`: an empty `src/main.ts`, the layer lint of [ADR 0001](../../../docs/adr/0001-layers-and-node-only-in-the-desktop-adapter.md), a bundle test that forbids every Node built-in and `electron`, and `tsconfig.json` with `types: []`. `minAppVersion` is 1.15.1, so Obsidian's declarative settings API (1.13+) is available without a fallback.

Copilot Agents (read-only sister repo, `~/Projects/obsidian-github-copilot-integration`) already has both capabilities, accepted in its ADRs 0012 to 0016 and its specs `plugin-settings` and `diagnostics-logging`. It is desktop only and renders its tab imperatively (`display()`); Latent runs on mobile too and uses the declarative tab. That is where this design differs.

### Accepted picks

Christoph, 2026-12-05, settings-and-logging BRIEF thread (21:35Z: one change, about 16 to 18 tasks; the other picks as recommended). Status of each: **Accepted**.

| # | Pick |
|---|---|
| A1 | One change, no split |
| A2 | Port Copilot Agents' code and adapt it, rather than writing it anew; drop what is specific to it (Copilot CLI, conversations, their migrations) |
| A3 | Settings tab with `PluginSettingTab.getSettingDefinitions()`, one group per capability in a fixed order; ADR 0014's button rule |
| A4 | Settings store as in Copilot Agents (data.json behind a port, sections and change events, versions and forward migrations, unknown data kept, newer and unreadable data never overwritten, per-field fallback, saves as made, overlapping saves kept) |
| A5 | Logging as in Copilot Agents, plus the note-content key guard |
| A6 | Desktop log file as in Copilot Agents (OS log folder, `<vault>-<id>.log`, `logFilePath`, 5 MB × 3, `rotating-file-stream` 3.2.x classical mode, one notice then console) |
| A7 | Mobile log file `<configDir>/plugins/latent/logs/latent.log` through the vault adapter, 1 MB × 1, "Copy log"; path and "Open log folder" desktop only |
| A8 | The desktop sink is the first file in `src/adapters/desktop/`, loaded lazily behind `Platform.isDesktop` (D3: the gate is `Platform.isDesktopApp`); the bundle test is relaxed for it only |
| A9 | One ADR 0002 "Settings and logging follow Copilot Agents" (drafted Proposed; accepted by Christoph on 2026-12-05 at the second gate P) |
| A10 | Docs: architecture, AGENTS.md (L-9), README |

The cross-capability decisions are in [ADR 0002](../../../docs/adr/0002-settings-and-logging-follow-copilot-agents.md) (**Accepted**, by Christoph on 2026-12-05); this file does not repeat them. Below are the decisions inside this change.

## Goals / Non-Goals

**Goals:**
- The same settings behaviour and the same log as Copilot Agents, on desktop and on mobile.
- A store and a tab that later capabilities extend by adding one section, one group and one line in `main.ts`, including list groups (L4's rules).
- A mobile bundle that still loads with no Node module, proven by a test.

**Non-Goals:**
- `onExternalSettingsChange` (reload when sync replaces `data.json` during a session). Copilot Agents does not have it either; the newer-version check on each save covers the dangerous case.
- Per-device settings (`index on this device` is L5's).
- A structured (JSON) log format.

## Decisions

Each decision below was proposed at PROPOSE with a pick; at gate P Christoph accepted every pick as proposed (D1 to D10 and Q7): accepted by Christoph on 2026-12-05 ("go", 21:53Z). ADR 0002 was not part of that; Christoph accepted it separately at the second gate P: accepted by Christoph on 2026-12-05 ("go", 22:00Z).

### D1. Port scope (Q1) — Accepted

| Copilot Agents file | Latent file | How |
|---|---|---|
| `core/events/emitter.ts` | `src/core/events/emitter.ts` | as is |
| `core/settings/section.ts` | `src/core/settings/section.ts` | adapted: `read` also returns the names of fields that fell back (for the `plugin-settings` warn line) |
| `core/settings/store.ts` | `src/core/settings/store.ts` | adapted: drop `commitMove`, `writeVersion` and the conversation move; takes `{ log }` and logs a throwing listener itself at error from `plugin-settings` (no `console` fallback) |
| `core/settings/migrations.ts` | `src/core/settings/migrations.ts` | adapted: `SETTINGS_VERSION = 1`, no steps (D6) |
| `core/settings/tab-sections.ts` | `src/core/settings/tab-groups.ts` | adapted: renamed to groups (Obsidian's term); same `id`, `heading`, `order` and sort |
| `core/ports/settings-storage.ts` | `src/core/ports/settings-storage.ts` | adapted: `load` and `save` only (no backups) |
| `core/ports/log-sink.ts` | `src/core/ports/log-sink.ts` | as is |
| `core/diagnostics/levels.ts` | `src/core/diagnostics/levels.ts` | adapted: drop `cliLogLevel` |
| `core/diagnostics/format.ts` | `src/core/diagnostics/format.ts` | as is |
| `core/diagnostics/redact.ts` | `src/core/diagnostics/redact.ts` | adapted: drop the `headers` rule (MCP server headers), add the content keys (D4) |
| `core/diagnostics/logger.ts` | `src/core/diagnostics/logger.ts` | as is (keeps `addSecret` for L11's token) |
| `core/diagnostics/console-sink.ts` | `src/core/diagnostics/console-sink.ts` | adapted: prefix `[Latent]` |
| `core/diagnostics/service.ts` | `src/core/diagnostics/service.ts` | adapted: `openSink` may be async (the desktop adapter loads lazily); logs a level change; timers injected (`window.setTimeout` from `main.ts`) |
| `core/diagnostics/settings.ts` | `src/core/diagnostics/settings.ts` | adapted: group info `{ id: 'diagnostics-logging', heading: 'Diagnostics', order: 900 }` |
| `core/diagnostics/subagent-log.ts` | — | dropped (Copilot specific) |
| `adapters/obsidian/settings-storage.ts` | `src/adapters/obsidian/settings-storage.ts` | adapted: drop `backup`/`removeBackup`; keeps reading `data.json` itself so invalid JSON rejects |
| — | `src/adapters/obsidian/vault-log-sink.ts` | new: the mobile sink (D5) |
| `adapters/node/file-log-sink.ts` | `src/adapters/desktop/file-log-sink.ts` | as is |
| `adapters/node/log-paths.ts` | `src/adapters/desktop/log-paths.ts` | as is (plugin id `latent`) |
| `adapters/electron/shell.ts` | `src/adapters/desktop/shell.ts` | as is |
| — | `src/adapters/desktop/index.ts` | new: the one module `main.ts` loads lazily (D7) |
| `ui/settings/settings-tab.ts`, `context.ts` | `src/ui/settings/settings-tab.ts`, `context.ts` | rewritten for `getSettingDefinitions()` (D3) |
| `ui/settings/diagnostics-section.ts` | `src/ui/settings/diagnostics-group.ts` | rewritten as definitions; texts adapted (no Copilot CLI sentence) |
| `ui/settings/button-styles.ts`, `confirm-modal.ts` | — | not ported yet: this change has no button that deletes or discards. The first change that has one ports them (the rule is in the spec and ADR 0002) |
| tests of the files above | `tests/*.test.cjs` | ported with them, Copilot-specific cases dropped, Latent cases added |

### D2. Ports and folders (Q2) — Accepted

- **Ports** in `src/core/ports/`: `SettingsStorage` (`load(): Promise<unknown>`, `save(data)`) and `LogSink` (`write`, `flush`, `close`). Core owns the store, the logger, the console sink and the diagnostics service.
- **`src/adapters/obsidian/`**: `ObsidianSettingsStorage` (reads `<manifest.dir>/data.json` through the vault adapter, saves with `saveData`) and `VaultLogSink`, the mobile sink. Both use only `obsidian`'s `DataAdapter`.
- **`src/adapters/desktop/`**: `file-log-sink.ts`, `log-paths.ts`, `shell.ts` and `index.ts`. They import Node built-ins, `electron` (through `require`, as Copilot Agents, untyped) and `rotating-file-stream`, and **not** `obsidian`: `main.ts` passes the vault facts (plugin id, vault name, vault base path from `FileSystemAdapter.getBasePath()`); the adapter reads the machine's platform, environment and home folder itself (injectable for tests), because `process` is banned outside the adapter (D8). This is ADR 0002's answer to the desktop half of L-4.
- **`src/ui/settings/`**: `settings-tab.ts` (the `PluginSettingTab`), `context.ts` (what a group may use), `diagnostics-group.ts`. Groups reach plugin services only through the context.
- **`src/main.ts`** wires it: creates the logger first (it buffers), opens the store, starts the diagnostics service with the platform's sink, registers the tab, reports settings issues with a notice.

### D3. Declarative tab details (Q3) — Accepted

- **Registration.** A capability exports a `SettingsGroup` from `src/ui/settings/<capability>-group.ts`: `info` (the core `TabGroupInfo`) and `definitions(context): SettingGroupItem[]`. `main.ts` passes the list to the tab. `getSettingDefinitions()` sorts them with core's `orderTabGroups()` and returns one `{ type: 'group', id: info.id, heading: info.heading, items }` per group (a later capability may return `type: 'list'` for its rules). Above the groups it returns a plain row (no control) with the read-only message, `visible` only while the store has an issue (spec: newer or unreadable data).
- **Values.** Controls use their stored key as `key`. The tab overrides `getControlValue(key)` and `setControlValue(key, value)`: it finds the section that owns the key (each `SettingsSection` lists its `keys`), reads `store.get(section)[key]`, and on a change validates the value through the section (an invalid value is ignored), assigns it and calls `store.save(section)`. So the store stays the only writer, and change events fire as from any other writer.
- **Controls.** "Log level": `dropdown` with options Error, Warning, Info, Debug. "Log-file path": `text` with `placeholder` = the default path. "Open log folder" and "Copy log": `render` rows with one default-style button each (so the row has a visible button as in Copilot Agents, and the style rule is checkable). `SettingDefinitionAction` (a clickable row) was considered: it has no visible button and no style.
- **Platform.** Desktop-only and mobile-only items set `visible: context.isDesktop` / `!context.isDesktop`. `visible: false` also removes an item from the search, which the spec requires. `context.isDesktop` comes from `Platform.isDesktopApp` in `main.ts`. `Platform.isDesktopApp` (the Electron app) is used, not the brief's `Platform.isDesktop`, because `isDesktop` is the UI mode, not the runtime (`obsidian.d.ts` 1.16.0). The same flag gates the lazy import of the desktop adapter (D7) and `visible`.
- **Refresh.** After a change that affects `visible` or `disabled`, the tab calls `refreshDomState()`; after a store issue appears, `update()`.
- **API check.** Every API used is `@since` 1.13.0 or older except `SettingDefinitionBase.id` / `SettingDefinitionGroup.id` (1.14.0); all are at or below `minAppVersion` 1.15.1, so `obsidianmd/no-unsupported-api` accepts them (checked against `node_modules/obsidian/obsidian.d.ts` 1.16.0; APPLY confirms with `npm run lint`). `DataAdapter.append`, `rename`, `remove`, `stat`, `mkdir`, `exists` are 1.7.2. With `minAppVersion` ≥ 1.13 the tab needs no `display()` (`settings-tab/require-display` stays quiet; `settings-tab/no-deprecated-display` would flag one).
- **Tests without Obsidian.** Group definitions are plain objects built by a function of the context, so tests call `diagnosticsGroup.definitions(fakeContext)` and check names, keys, order, `visible` per platform, the placeholder, and run a `render` row against a recording stub `Setting` to check the button text, style and click. The tab class is tested with `tests/helpers/obsidian-stub.cjs`, which grows by `PluginSettingTab` (with `update`, `refreshDomState`), `Notice` and `Platform` only. That the search finds "Log level" and that the rows render is a manual check in the dev vault.

### D4. Content keys (Q4) — Accepted

- Keys `content`, `text`, `body`, `snippet`, `excerpt`, `markdown`, `chunk`, `passage`, `query`, matched as whole key names, case-insensitive, at any depth of the details (`/^(content|text|body|snippet|excerpt|markdown|chunk|passage|query)$/i`). The value is replaced by `[content: N chars]` for a string (N its length) and `[content]` for anything else, at every level, before any other formatting. Whole-name matching keeps `contentLength`, `textLength`, `queryMs` readable.
- `query` is included at every level, debug too (Q4's second half): a search query is user text that a consumer may have built from note content, and L7 already says no query text at info. A log point that needs to tell queries apart logs the length or a count, never the text.
- The guard sees only details. A message string is the log point's own text; log points never put note content, snippets or query text into it. Each capability's log-point tests (config rule) check that.

### D5. Mobile sink (Q5) — Accepted

- `VaultLogSink` keeps an in-memory queue and writes it with `adapter.append(path, lines)` at most once a second or when 32 KB are queued, never with read-modify-write (`append` does not reread the file, so cost does not grow with the file). One write runs at a time; the queue holds at most 1 MB, beyond that lines are dropped and counted, as the desktop sink does.
- **File names** (the spec says only "a log file in a logs folder inside Latent's plugin folder" and "one old file"): the folder is `<manifest.dir>/logs/`, the current file `latent.log`, the one old file `latent.log.1`.
- On open: `adapter.mkdir` for `logs/` when `exists` says it is missing, then `stat` for the current size. Before an append that would take the size to 1 MB or more: `remove(latent.log.1)` if it exists, `rename(latent.log, latent.log.1)`, size 0. A line is never split.
- A failed `mkdir`, `append`, `rename` or `remove` calls the service's `onFailure` once (one notice, console fallback, same as desktop); a failed remove of the old file before a rename is a warning only (`onWarning`).
- `close()` writes the queue and returns a promise that settles when the write is done. `onunload` calls it, but Obsidian does not await `onunload`, so unload only **starts** the write (desktop as Copilot Agents). On mobile the operating system can end the app without unloading the plugin; lines logged just before that may be lost, and the spec says so. Tests await `close()` to check that the lines arrived.
- The path is built from `this.manifest.dir` (`<configDir>/plugins/latent`), never a hard-coded `.obsidian` (`obsidianmd/hardcoded-config-path`).
- **"Copy log" (A7, pick on desktop):** mobile only. Desktop users have "Open log folder", and a 5 MB file on the clipboard is not useful. "Copy log" first flushes the sink, then reads the file with `adapter.read` and calls `navigator.clipboard.writeText`.

### D6. Settings version start (Q6) — Accepted

- `SETTINGS_VERSION = 1`, an empty list of migration steps. Saved data without `settingsVersion`, or with a value that is not a whole number of 1 or more, counts as version 1: no Latent version ever wrote another shape, so there is nothing to step from (Copilot Agents' `0 → 1` step only stamped the number; here the first save does that). The migration runner, its "newer than supported" check and its test of a fake two-step list are in place for the first real step.
- A stored version above 1 is shown with one notice at load ("Latent: settings were saved by a newer version of Latent (version N; this version reads up to 1). Changes in this session will not be saved.") and the same text as a row at the top of the settings tab, plus a warn line. Unreadable data gets the matching texts. The tab row is new against Copilot Agents: on mobile, data from a newer version arriving through sync is the common case, and a notice is easy to miss on a phone.

### D7. The lazy desktop adapter and the bundle test — Accepted

- `main.ts` loads `src/adapters/desktop/index.ts` with `await import('./adapters/desktop')` only inside `if (Platform.isDesktopApp)`. With `format: 'cjs'` and no splitting, esbuild turns the dynamic import into a call of the module's init wrapper (`__esm`). `rotating-file-stream` 3.2.10 is `"type": "module"` with an `import` export, so esbuild bundles its ESM build in an `__esm` init wrapper as well (not a `__commonJS` wrapper), called from the adapter's init; their `require("fs")` and the like sit inside those init wrappers and run only when the init runs. The built-ins it requires include `fs/promises`, so the externals must cover subpaths, not only `fs`. Checked by the gate P review with a scratch esbuild build (cjs, platform browser, Node built-ins external): the output loads in a `node:vm` context whose `require` throws. The lint already allows a dynamic import of the desktop adapter from `main.ts` (fixture `src/main.ts`); `obsidianmd/no-nodejs-modules` accepts it behind the flag.
- `tests/bundle.test.cjs` changes from "no Node at all" to three checks:
  1. **Static reach** (metafile): walking the import graph from `src/main.ts` along `import-statement` and `require-call` edges only, no Node built-in or `electron` is reached. Every edge into `src/adapters/desktop/` from outside it is a `dynamic-import`, and from `src/main.ts` only.
  2. **Who imports Node** (metafile): every input that imports a built-in or `electron` is under `src/adapters/desktop/` or is a `node_modules` package reached only from there.
  3. **The output loads without Node**: the release bundle is run in a `node:vm` context whose `require` returns an `obsidian` stub and throws for anything else; loading it must not throw, and `module.exports.default` is the plugin class. This is what a phone does at load.
  The old check "the only `require()` in the output is `obsidian`" is replaced by 3.
- `EXTERNALS` stays as it is: `rotating-file-stream` is bundled (BRAT installs only `main.js`, `manifest.json`, `styles.css`), Node built-ins and `electron` stay external.

### D8. Types and lint for the desktop adapter — Accepted

- `tsconfig.json` keeps `types: []`. The desktop files start with `/// <reference types="node" />`, which brings Node's module declarations, but also its globals, into the whole type program. So `types: []` stops being the guard for `process`, `Buffer` and the like in shared code; lint takes that job: `no-restricted-globals` for `process`, `Buffer`, `global`, `__dirname`, `__filename`, `setImmediate` in `src/` except `src/adapters/desktop/`, with fixture lines (`src/core/forbidden.ts`, `src/adapters/desktop/allowed.ts`). AGENTS.md's "Mobile guards" pitfall says so. A separate tsconfig for the desktop folder was considered: `main.ts`'s dynamic import pulls the folder into the main program anyway.
- `eslint.config.mjs`, desktop block: adds the `obsidian` ban (ADR 0002) and turns `obsidianmd/no-nodejs-modules` off there (the folder rule and the bundle test guard it; the rule only warns, but every desktop import would warn). A fixture line `import { Plugin } from 'obsidian';` joins `src/adapters/desktop/forbidden.ts`.
- `src/core/diagnostics/console-sink.ts` is the one file in `src/` with `no-console` off (a block for that file), as in Copilot Agents.
- `build.js` adds `rotating-file-stream`'s MIT license as a banner comment, as Copilot Agents does.

### D9. Startup order and log points — Accepted

- `onload`: logger (buffering) → `SettingsStore.open` (logs fallbacks, migration, issue to the buffer) → diagnostics service with the platform's sink (desktop: lazy import, then `FileLogSink`; mobile: `VaultLogSink`) → buffer flushed into the sink → tab registered → notice for a settings issue. `onunload`: `diagnostics.close()` (starts writing the pending lines; Obsidian does not await it, D5).
- Fallback reporting: `SettingsSection.read` returns `{ value, fellBack: string[] }`; the store logs one warn per field name.

**Log points** (config rule; each gets a test with a recording log fake):

| Source | Level | What | Redacted / never logged |
|---|---|---|---|
| `plugin-settings` | warn | data from a newer version: found and supported version | — |
| `plugin-settings` | warn | data could not be read: the reason | the file's content |
| `plugin-settings` | warn | a setting fell back to its default: its key | the stored value |
| `plugin-settings` | info | migration ran: from and to version (none in this change; the line exists for the first step) | — |
| `plugin-settings` | error | a save failed: the reason | the data |
| `plugin-settings` | error | a change listener threw: the error | — |
| `diagnostics-logging` | info | "Log level" changed: old and new level | — |
| `diagnostics-logging` | debug | log file opened or switched: its path (desktop: the OS log path or the custom path; mobile: the vault-relative path) | the vault's absolute path, at every level |
| `diagnostics-logging` | warn | lines dropped: how many | — |
| `diagnostics-logging` | warn | old file could not be rotated or removed: the reason | — |
| `diagnostics-logging` | error | log file cannot be written: path and reason (reaches the console, and one notice) | — |

The desktop log path names the home folder (user name) and the vault name; that is the user's own machine and the file they attach, so it is logged at debug only. The vault's absolute path is never logged: the 6-character id stands in for it, and on mobile the log file may travel with the vault (Decision 10).

**Settings** (spec has the user-facing text):

| Key | Values | Default | Platform | Owner |
|---|---|---|---|---|
| `settingsVersion` | whole number ≥ 1 | written as 1 | all | plugin-settings |
| `logLevel` | `error`, `warn`, `info`, `debug` | `info` | all | diagnostics-logging |
| `logFilePath` | absolute path or empty | empty | desktop (kept, unused, on mobile) | diagnostics-logging |

### D10. Does the mobile log reach other devices? (brief item 7) — Accepted

- **What the sources say.** Obsidian's help on Sync settings says Sync copies all files of the vault by default and excludes hidden folders, except that the vault's configuration folder does sync, and that community plugins sync only after the user turns on "Active community plugin list" and "Installed community plugin list" ([obsidian.md/help/sync/settings](https://obsidian.md/help/sync/settings), read 2026-12-05). It does **not** say which files inside a plugin's folder Sync copies, so whether `logs/latent.log` travels through Obsidian Sync is not settled by the docs. Third-party sync plugins describe Obsidian's plugin sync as `main.js`, `manifest.json`, `styles.css` and `data.json`, which suggests other files stay behind, but that is not Obsidian's word. File-sync tools that copy the vault folder as files (iCloud Drive, Syncthing, Dropbox, Git) do copy `.obsidian/plugins/latent/logs/`.
- **What it means.** Assume the mobile log can reach other devices and other people who share the vault. The log holds no credentials (redaction), no note content (D4), no query text and never the vault's absolute path; at debug it holds vault-relative paths of the log itself and, from later capabilities, note paths. That is acceptable for a file that lives inside the vault next to those notes anyway. The desktop log is outside the vault and never syncs.
- **New gap (found here).** Two phones or tablets on one file-synced vault both write `logs/latent.log`: lines interleave per sync, and sync tools may create conflict copies. The name stays `latent.log` (Q7 below, accepted).
- VERIFY adds a "(human, mobile)" check after the merge: with Obsidian Sync on, does `logs/latent.log` appear on a second device?

### Q7. Per-device mobile log file name — Accepted

Accepted by Christoph on 2026-12-05: **keep `logs/latent.log`** in this change. No longer an open question.

The brief fixes `logs/latent.log` (A7). Only mobile devices write it, two mobile devices on one file-synced vault are rare, and the damage is a mixed-up or duplicated log file, not data loss. Alternative: `logs/latent-<device id>.log` with a random id kept in Obsidian's per-device local storage (`App.saveLocalStorage`), which separates the devices but adds a setting-like piece of state and changes the spec's file name. Rejected for now; a later change can take it up if two mobile devices on one vault turn out to matter.

## Libraries considered

| Need | Library | Version to pin | Decision and reason |
|---|---|---|---|
| Desktop file with rotation | `rotating-file-stream` | `3.2.10` exact | **Chosen** (as Copilot Agents, which pins `3.2.10`). 3.2.x needs Node ≥ 14; 4.0.0 needs Node ≥ 22, newer than older Obsidian installers ship (`npm view`, 2026-12-05). Classical mode (`rotate: 3`) only: its `maxFiles` mode with an absolute path writes rotated files under the process's working directory |
| Desktop file, alternative | `pino` + `pino-roll` | — | Rejected: worker-thread transports and Node streams, heavier than needed; redaction by key paths, not by text pattern; a second logging API next to ours |
| Desktop file, alternative | `winston` + `winston-daily-rotate-file` | — | Rejected: large dependency tree, time-based rotation focus; same API objection |
| Desktop file, alternative | own rotator on `fs` | — | Rejected: rotation edge cases (rotate at open, no split lines, rename on Windows) are already solved and tested in Copilot Agents with `rotating-file-stream` |
| Mobile file | Obsidian's `DataAdapter` (`append`, `rename`, `remove`, `stat`, `mkdir`) | — | **Chosen**: no library; works on iOS and Android; 1.7.2 APIs |
| Logger, redaction, format | own core code ported from Copilot Agents | — | **Chosen**: no library in core (ADR 0001); behaviour matches Copilot Agents line for line |
| Settings store | own core code ported from Copilot Agents | — | **Chosen**: Obsidian's `loadData`/`saveData` underneath |

No other runtime dependency.

## Platform differences

| | Desktop (Windows, macOS, Linux) | Mobile (iOS, Android) |
|---|---|---|
| Log file | OS log folder, `<vault>-<id>.log`, 5 MB × 3, `rotating-file-stream` | `<plugin folder>/logs/latent.log`, 1 MB × 1, vault adapter |
| Settings in "Diagnostics" | "Log level", "Log-file path", "Open log folder" | "Log level", "Copy log" |
| Path rules | Windows paths through `path.win32`; tests take the platform as a parameter | vault-relative paths with `/` |
| Node / Electron | loaded lazily in `src/adapters/desktop/` | never loaded |

## Risks / Trade-offs

- [Node types leak program-wide through the desktop reference] → `no-restricted-globals` in lint, fixture lines, bundle test check 3.
- [esbuild changes how it lowers dynamic `import()` in CJS] → bundle test check 3 fails at once; the build stays one file.
- [`navigator.clipboard` unavailable in some mobile web views] → "Copy log" catches the failure and shows a notice naming it; "(human, mobile)" check.
- [Declarative API behaviour not covered by the stub (search, `visible` re-evaluation)] → manual checks in the dev vault; on a phone after the merge.
- [Mobile log reaches other devices] → D10.
- [Text controls save on every keystroke] → the service waits 1 s after the last path change (as Copilot Agents).

## ADR 0001

ADR 0001 is Accepted and its decision is not edited: its "Also" bullet on Node built-ins keeps `Platform.isDesktop` as written. Since Christoph accepted ADR 0002 (2026-12-05), task 6.1 adds one line under that bullet: "How the desktop adapter is loaded and tested, and that it does not import `obsidian`: see [0002](0002-settings-and-logging-follow-copilot-agents.md); ADR 0002 sets the gate to `Platform.isDesktopApp`." The other places that still say `Platform.isDesktop` (`AGENTS.md`, `docs/architecture.md`, `eslint.config.mjs`, `openspec/config.yaml`) are changed to `Platform.isDesktopApp` by tasks 4.3, 6.1 and 6.2 (D3).

## Evidence

| Claim | Checked how |
|---|---|
| `getSettingDefinitions`, `getControlValue`, `setControlValue`, `refreshDomState`, `update`, `SettingDefinitionGroup`/`List`, `visible` are `@since` 1.13.0; `id` 1.14.0; `search` 1.13.1 | `node_modules/obsidian/obsidian.d.ts` (1.16.0) |
| `ButtonComponent.setDestructive` is 1.13.0, `setWarning` deprecated | same file |
| `DataAdapter.append`, `rename`, `remove`, `exists`, `stat`, `mkdir` are 1.7.2 | same file |
| `obsidianmd/no-nodejs-modules` is a warning in the recommended config and allows guarded dynamic imports | `node_modules/eslint-plugin-obsidianmd/dist/lib/index.js`, `rules/noNodejsModules.js` |
| `settings-tab/require-display` applies only below 1.13; `no-deprecated-display` flags a leftover `display()` | `rules/settingsTab/*.js` |
| `rotating-file-stream` 3.2.10 needs Node ≥ 14, 4.0.0 needs Node ≥ 22 | `npm view rotating-file-stream` |
| Copilot Agents pins `rotating-file-stream` `3.2.10` and adds a license banner | its `package.json`, `build.js` |
| Obsidian Sync docs do not list which plugin-folder files sync | [obsidian.md/help/sync/settings](https://obsidian.md/help/sync/settings) |
| The lint allows `main.ts` to `import()` the desktop adapter | `tests/architecture-rules.test.cjs`, fixture `src/main.ts` |
