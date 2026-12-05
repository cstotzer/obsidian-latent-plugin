# 0002. Settings and logging follow Copilot Agents

- Status: Accepted (Christoph, 2026-12-05)
- Date: 2026-12-05
- Capabilities: plugin-settings, diagnostics-logging; every capability that owns settings or logs (index-scope, embedding-model, vault-index, retrieval, public-api, mcp-endpoint, query-view)

## Context

Every Latent capability after the scaffold needs settings and a log. Copilot Agents, Latent's first consumer and sister plugin, has settled both in its ADRs 0012 (settings sections and change events), 0013 (settings versions and newer data), 0014 (tab sections and button styles), 0015 (one logger with named sources, redaction in core) and 0016 (log file name with a vault path id). Users meet both plugins side by side and attach both logs to bug reports, so the two should behave the same.

Latent differs in three ways. It runs on mobile, where Node and Electron do not exist, so a file log on desktop needs Node code that a phone must never load ([ADR 0001](0001-layers-and-node-only-in-the-desktop-adapter.md), which left the "how" of the lazy load and the question of `obsidian` in `src/adapters/desktop/` open). Its `minAppVersion` (1.15.1) allows Obsidian's declarative settings API (`getSettingDefinitions()`, 1.13), which puts settings into Obsidian's settings search and offers list groups with add, delete and reorder. And its content reaches language models through consumers, so a log must never carry note content.

## Decision

- **Settings as Copilot Agents' ADRs 0012 and 0013.** The stored data (`data.json`) is split into sections, each owned by one capability and declared in its `src/core/` module (`keys`, `read` with a per-field fallback, `write`); sections never share a key. One live value per section, typed change events per section sent when a save is requested. One `settingsVersion` for the whole file, forward migration steps in core (pure, one test each), migrate on load in memory and write only on save; unknown keys kept at every level; a session whose data is newer or unreadable writes nothing and says so. Latent starts at version 1 with no step.
- **Tab as Copilot Agents' ADR 0014, declaratively.** One group per capability (`type: 'group'`, or `'list'` for collections), headed and sorted by a number in core (`order`, gaps left; diagnostics from 900). A capability adds a group module in `src/ui/settings/` and one line in `main.ts`. Values go through the store: the tab maps a control's `key` to the section that owns it. Items for one platform use `visible`. Buttons: at most one call to action per group, only for the button that applies changes; delete or discard uses the warning style (`setDestructive`) and a confirmation dialog; everything else default.
- **Logging as Copilot Agents' ADRs 0015 and 0016.** One logger, `logger.forSource('<capability>')`, levels error, warn, info, debug with the same meaning; no `console.*` in `src/` except the console sink. Redaction in core before any sink: credentials by key and by text pattern, registered secrets (`addSecret`, for the MCP token), and, new in Latent, values under keys that carry note content (`content`, `text`, `body`, `snippet`, `excerpt`, `markdown`, `chunk`, `passage`, `query`) at every level. Log points pass objects as details and never put note content into the message text. The desktop default file is `<OS log folder>/latent/…/<vault>-<id>.log` with ADR 0016's id rule.
- **One sink per platform behind the `LogSink` port.** Desktop: a rotating file (`rotating-file-stream` 3.2.x, classical mode, 5 MB × 3) in `src/adapters/desktop/`. Mobile: a file in the plugin folder through Obsidian's `DataAdapter` (1 MB × 1) in `src/adapters/obsidian/`. Both fall back to the developer console with one notice.
- **The desktop adapter (fills ADR 0001's open points).**
  - `src/adapters/desktop/` does **not** import `obsidian`: `main.ts` passes it the vault facts (plugin id, vault name and base path); it reads the platform, environment and home folder itself. It stays a pure Node/Electron layer and testable under `node:test` without the Obsidian stub. The lint bans `obsidian` there.
  - `main.ts` loads it only through one `await import('./adapters/desktop')` inside `if (Platform.isDesktopApp)` (the Electron app; not `Platform.isDesktop`, which is the UI mode, not the runtime). The bundle stays one CommonJS file; esbuild wraps the adapter and the ESM build of `rotating-file-stream` in `__esm` init wrappers, so their `require()` calls (including subpaths such as `fs/promises`, which the externals must cover) run only on that import.
  - The bundle test proves it: no Node built-in or `electron` is reachable from `main.ts` along static edges; only modules under `src/adapters/desktop/` (and packages reached only from there) import them; the release bundle loads in a sandbox whose `require` knows only `obsidian`.
  - The desktop files reference Node's types; lint (`no-restricted-globals`) keeps Node globals out of every other folder, since `types: []` no longer guarantees it.

## Alternatives considered

- **Design Latent's settings and logging anew.** More freedom, but two sister plugins would differ in behaviour, settings texts and log format, and Copilot Agents' tested code would be rewritten instead of ported.
- **Imperative tab (`display()`) as Copilot Agents.** Works on 1.15, but settings do not appear in Obsidian's settings search, and L4's rule lists would hand-build add, delete and reorder. `display()` is deprecated since 1.13.
- **A log only in the developer console on mobile.** Nothing to attach to a bug report from a phone, which L2's spike needs.
- **Mobile log through `saveData` or `localStorage`.** `data.json` would grow and sync with every line; `localStorage` has size limits and nothing to copy as a file.
- **`obsidian` allowed in the desktop adapter.** Convenient for `FileSystemAdapter`, but it mixes two outside systems in one folder and makes its tests need the stub; the facts are few.
- **A second bundle or a separate desktop file.** Obsidian loads one `main.js` per plugin, and BRAT installs only `main.js`, `manifest.json` and `styles.css`.
- **A separate tsconfig for the desktop folder.** The dynamic import from `main.ts` pulls the folder into the main program anyway.

## Consequences

- A capability adds settings with a core section, a UI group and two lines in `main.ts`; a rename or removal adds a migration step, raises the version and adds a test (AGENTS.md pitfall).
- A capability adds log points through `forSource('<capability>')`, with a test per log point that checks source, level, text and that content keys are redacted.
- Later desktop-only code (L11's MCP server) goes into `src/adapters/desktop/` behind the same lazy load and the same bundle test; it also gets facts, not `obsidian`.
- The settings search finds every setting; a platform-only setting is hidden and unsearchable elsewhere.
- Copilot Agents' ADRs 0012 to 0016 are the model; when Copilot Agents changes one of them, Latent decides separately whether to follow.
- Once accepted, ADR 0001 gets a pointer to this ADR next to its bullet on Node built-ins.
