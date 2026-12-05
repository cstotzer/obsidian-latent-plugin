# Tasks: settings-and-logging

Port from Copilot Agents (`~/Projects/obsidian-github-copilot-integration`, read only) per `design.md` D1; tests first for each file. Every group ends with `npm test`, `npm run lint`, `npm run typecheck` and `npm run build:release` passing; the last task of each group says so. No version bump. Run each command on its own, from the repo root.

Known gaps this change touches (register kept outside this repo):
- L-9 (`AGENTS.md` calls `docs/architecture.md` "target until the first changes land"): **fixed** by 6.2.
- L-4 (ADR 0001 silent on `obsidian` in `src/adapters/desktop/`): **partly fixed**, desktop half, by ADR 0002 (Accepted, Christoph, 2026-12-05) and 4.3. Embedding half stays with L2.
- L-5 (ADR 0001 "Also" bullets vs `src/main.ts`'s lint row): **unchanged**, stays with L2 / L11.
- L-6, L-7 (borrowed dev instance): **unchanged**; 7.1 uses it.
- New: the mobile log file can reach other devices through file sync, and two mobile devices on one synced vault write the same file (`design.md` D10; Q7 accepted: the name stays `latent.log`).

## 1. Settings core

- [x] 1.1 Port `src/core/events/emitter.ts`, `src/core/settings/section.ts` (with `fellBack` names from `read`, D9) and `src/core/ports/settings-storage.ts` (`load`, `save`); tests `tests/settings-section.test.cjs` and `tests/events-emitter.test.cjs` cover per-field fallback, list entries dropped, unknown keys kept, a throwing listener not stopping others.
- [x] 1.2 Port `src/core/settings/migrations.ts` (`SETTINGS_VERSION = 1`, no steps, missing or invalid version counts as 1, D6) and `src/core/settings/store.ts` without the conversation move; `tests/settings-migrations.test.cjs` runs a fake two-step list and `tests/settings-store.test.cjs` covers every `plugin-settings` requirement except the tab ones: defaults, fallback, saves as made, overlapping saves kept, version written, load writes nothing, unknown keys kept, newer and unreadable data never written (at load and found on a later save), and the `plugin-settings` log points with a recording log fake.
- [x] 1.3 Port `src/adapters/obsidian/settings-storage.ts` (reads `<manifest.dir>/data.json` through the adapter, invalid JSON rejects, saves through `saveData`) with `tests/obsidian-settings-storage.test.cjs`; then `npm test`, `npm run lint`, `npm run typecheck`, `npm run build:release` pass.

## 2. Logging core

- [x] 2.1 Port `src/core/diagnostics/levels.ts` (no CLI mapping) and `format.ts`; tests `tests/diagnostics-levels.test.cjs` and `tests/diagnostics-format.test.cjs` cover order, invalid level, local time with UTC offset, multi-line indentation, truncation, unformattable details. No OS-specific line endings in assertions.
- [x] 2.2 Port `src/core/diagnostics/redact.ts` without the `headers` rule and add the content keys (D4); `tests/diagnostics-redact.test.cjs` covers GitHub tokens, Authorization and Bearer, secret-named keys and env lines, URL passwords, registered secrets, and each content key at any depth and letter case with the `[content: N chars]` placeholder, plus `contentLength` and `queryMs` left as they are.
- [x] 2.3 Port `src/core/diagnostics/logger.ts` and `console-sink.ts` (prefix `[Latent]`; `no-console` off for that one file in `eslint.config.mjs`); `tests/diagnostics-logger.test.cjs` and `tests/diagnostics-console-sink.test.cjs` cover sources, filtering, a level change from the next line on, the startup buffer reaching the first sink in order, never throwing, the redaction-failed line, errors and warnings only to the console in mode `warn`.
- [x] 2.4 Port `src/core/diagnostics/settings.ts` (section `logLevel`, `logFilePath`; group info Diagnostics, 900) and `service.ts` (async `openSink`, injected timers, 1 s path debounce, one failure report per path attempt, console fallback, level change logged at info); `tests/diagnostics-service.test.cjs` covers each, and each `diagnostics-logging` log point of D9 with a recording log fake; then `npm test`, `npm run lint`, `npm run typecheck`, `npm run build:release` pass.

## 3. Mobile sink

- [x] 3.1 Add `src/adapters/obsidian/vault-log-sink.ts` (D5: queued `append` at most once a second or at 32 KB, one write at a time, 1 MB queue limit with a dropped count, `mkdir` when missing, rotation to `latent.log.1` at 1 MB without splitting a line, failure once through the handlers, warning for a failed remove, `close()` writes the queue); `tests/vault-log-sink.test.cjs` runs it against an in-memory `DataAdapter` fake for each of these; then `npm test`, `npm run lint`, `npm run typecheck`, `npm run build:release` pass.

## 4. Desktop sink, lint and bundle guard

- [x] 4.1 Add `rotating-file-stream` `3.2.10` (exact, `dependencies`) and its license banner in `build.js` (as Copilot Agents); port `src/adapters/desktop/log-paths.ts`, `file-log-sink.ts` and `shell.ts` (each with `/// <reference types="node" />`, no `obsidian`); port `tests/log-paths.test.cjs` (platform as a parameter: macOS, Windows, Linux with and without `XDG_STATE_HOME`, same-name vaults, sanitised names, plugin id `latent`) and `tests/file-log-sink.test.cjs` (rotation at open and at size with a fake stream, custom folder not created, failure once, drop count, close waits).
- [x] 4.2 Add `src/adapters/desktop/index.ts`, the one lazily loaded module: builds the default path from the facts `main.ts` passes and returns `resolvePath`, `openSink`, `openFolder`; test that it needs no `obsidian` mock.
- [x] 4.3 Lint (D8): desktop block bans `obsidian` and turns `obsidianmd/no-nodejs-modules` off; `no-restricted-globals` (`process`, `Buffer`, `global`, `__dirname`, `__filename`, `setImmediate`) in `src/` except `src/adapters/desktop/`; fixture lines (`import { Plugin } from 'obsidian';` in `src/adapters/desktop/forbidden.ts`, `process.env` in `src/core/forbidden.ts`, a `process` use in `src/adapters/desktop/allowed.ts`) and their lines in `tests/architecture-rules.test.cjs`, which passes. In `eslint.config.mjs` the `node` lint message and the comment above the `src/main.ts` block say `Platform.isDesktopApp` instead of `Platform.isDesktop` (D3).
- [x] 4.4 Rewrite `tests/bundle.test.cjs` per D7: static reach from `src/main.ts` finds no Node built-in or `electron`; only `src/adapters/desktop/` and packages reached only from it import them, and edges into that folder are `dynamic-import` from `src/main.ts` only; the release bundle loads in a `node:vm` sandbox whose `require` knows only `obsidian`. Prove the test bites: a temporary static `import` of the desktop adapter in `main.ts` makes it fail (record the check in this file, revert); then `npm test`, `npm run lint`, `npm run typecheck`, `npm run build:release` pass.
  - Checked (APPLY-1): a temporary static `import { createDesktopLogging } from './adapters/desktop'` in `src/main.ts` fails checks 1 and 3; a temporary `src/ui/` file importing `node:path`, reached from `main.ts`, fails checks 1, 2 and 3; a dynamic `await import('./adapters/desktop')` in `main.ts` passes all three. Each reverted.

## 5. Settings tab and wiring

- [x] 5.1 Add `src/core/settings/tab-groups.ts` (`orderTabGroups`, D1) and `src/ui/settings/settings-tab.ts` + `context.ts` (D3: groups sorted, read-only row visible only with a store issue, `getControlValue`/`setControlValue` through the section that owns the key, invalid values ignored, `refreshDomState()`/`update()` after changes); grow `tests/helpers/obsidian-stub.cjs` by `PluginSettingTab`, `Notice` and `Platform` only; `tests/settings-tab.test.cjs` covers order, the read-only row, values read and saved through the store with change events.
- [x] 5.2 Add `src/ui/settings/diagnostics-group.ts` (D3: "Log level" dropdown, "Log-file path" text with the default path as placeholder and "Open log folder" on desktop, "Copy log" on mobile, all buttons default style, texts without Copilot CLI); `tests/diagnostics-group.test.cjs` checks names, keys, `visible` per platform, the placeholder, button text, style and click through a recording `Setting` stub, and the "Copy log" and "Open log folder" notices (folder missing, copy failed, copied).
- [x] 5.3 Wire `src/main.ts` (D9): logger first, store opened through `ObsidianSettingsStorage`, diagnostics service with the lazily imported desktop adapter behind `Platform.isDesktopApp` or `VaultLogSink` otherwise, buffer flushed, notices for a settings issue and an unwritable log, the tab registered, `onunload` closing the service; `tests/plugin-load.test.cjs` loads the plugin on mobile (no desktop import attempted) and desktop (import stubbed), checks the notice for newer data and that unload starts writing the pending lines (the test awaits the service's `close()`, since Obsidian does not await `onunload`); then `npm test`, `npm run lint`, `npm run typecheck`, `npm run build:release` pass.

## 6. Docs

- [x] 6.1 Update `docs/architecture.md`: the folders and ports this change adds (mark them **exists**), sections "Settings" and "Logging" (store, versions, tab groups, logger, sinks per platform, lazy desktop load, the bundle test's three checks), `rotating-file-stream` moved from "proposed" to "chosen"; link ADR 0002; the `src/adapters/desktop/` table row and the Node built-ins paragraph say `Platform.isDesktopApp` instead of `Platform.isDesktop` (D3). Add ADR 0001's pointer line under its "Also" bullet on Node built-ins, without rewriting that bullet (design.md, "ADR 0001"). Check every path named there exists.
- [x] 6.2 Update `AGENTS.md` (L-9 wording; Status line; the "Desktop vs mobile" pitfall says `Platform.isDesktopApp` instead of `Platform.isDesktop` (D3); pitfalls made concrete: how to add a settings section and group, a migration step, a log source and its tests; content keys and "no note content in messages"; `rotating-file-stream` 3.2.x classical mode only; the bundle test's desktop exception and `no-restricted-globals` as the mobile guard for globals) `openspec/config.yaml` (the platform rule says `Platform.isDesktopApp` instead of `Platform.isDesktop`, D3) and `README.md` (a line on the diagnostics log under planned v1, or status); then `npm test`, `npm run lint`, `npm run typecheck`, `npm run build:release` pass.

## 7. Manual checks (VERIFY runs them)

- [ ] 7.1 In the dev vault `/Users/chrigu/Projects/data-engineering-wiki-latent` only, with Copilot Agents' dev instance as in `AGENTS.md` ("Manual checks in Obsidian"): `npm run build`; start or reload the dev instance; then check and screenshot to `.ui-checks/settings-and-logging-<step>.png`:
  - (a) Latent's tab shows the group "Diagnostics" with "Log level", "Log-file path" (placeholder = default path) and "Open log folder", and no "Copy log";
  - (b) set "Log level" to debug and "Log-file path" to a custom file in an existing folder, reload: both kept; Obsidian's settings search for "Log level" finds Latent's setting;
  - (c) clear the path: `~/Library/Logs/latent/data-engineering-wiki-latent-<id>.log` exists and gets info lines; at debug, debug lines appear without a reload;
  - (d) "Open log folder" opens that folder in Finder (screenshot or `open` state through the dev instance; if it cannot be observed, record "(human)");
  - (e) set the path into a folder that does not exist: one notice names path and reason, and the next info line shows in the developer console (`browser_console_messages`);
  - (f) no console errors from Latent. Record each step and result here.

## Workflow follow-up

- (human, mobile), after the merge, with a BRAT pre-release: the "Diagnostics" group on a phone shows "Log level" and "Copy log", not "Log-file path" or "Open log folder"; "Copy log" copies lines and shows a notice; `logs/latent.log` exists in Latent's plugin folder.
- (human, mobile), after the merge: with Obsidian Sync including community plugins, does `logs/latent.log` from the phone appear on a second device? Report the answer for the known-gaps register (`design.md` D10).
- Verify, then archive per `AGENTS.md`.
