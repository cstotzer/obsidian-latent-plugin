# Proposal: settings-and-logging

## Why

Every later Latent capability needs settings (index scope rules in `index-scope`, the model in `embedding-model`, the MCP endpoint in `mcp-endpoint`) and a log (the embedding spike must report timings and failures, also from a phone). Both must behave as in Copilot Agents, Latent's first consumer and sister plugin, so the user meets the same settings and the same log in both plugins. Logging must never carry note content: Latent's content reaches language models through consumers, and logs get attached to bug reports.

## What Changes

- A settings store on the plugin data file (`data.json`): sections owned by capabilities with typed change events, one settings version with forward migrations (the framework and version 1, no migration step yet), unknown saved data kept, data from a newer plugin version and unreadable data never overwritten, invalid options falling back on their own, changes saved as they are made, overlapping saves all kept. Ported from Copilot Agents and adapted.
- A settings tab built with Obsidian's declarative settings API (`getSettingDefinitions()`, Obsidian 1.13+), one group per capability in a fixed order, so every setting appears in Obsidian's settings search and later capabilities can use list groups (add, delete, reorder). Copilot Agents' button rule carries over.
- One logger with named sources (`logger.forSource('<capability>')`), levels error, warn, info and debug, a fixed line format, and redaction in core: tokens and credentials as in Copilot Agents, plus a Latent guard that always replaces values under keys that carry note content.
- Desktop: a rotating log file in the operating system's log folder, outside the vault (5 MB, three old files), with "Log-file path" and "Open log folder". It is the first file in `src/adapters/desktop/`, loaded lazily behind `Platform.isDesktopApp`; the bundle test is relaxed for that adapter only and proves the lazy load.
- Mobile: a small log file in the plugin's own folder (1 MB, one old file) through Obsidian's vault adapter, with "Copy log".
- Errors and warnings mirrored to the developer console, everything when the log file cannot be written.
- ADR 0002 (Accepted, Christoph, 2026-12-05), "Settings and logging follow Copilot Agents", which also fills ADR 0001's silence on `obsidian` in `src/adapters/desktop/` and says how the lazy load is allowed.
- Docs: `docs/architecture.md`, `AGENTS.md`, `README.md`.

Out of scope:
- The include/exclude rules, property allowlists and "Excluded files" (`index-scope`), and every other setting of a later capability (model, index on this device, MCP endpoint).
- Any log point of a later capability. This change logs only its own sink problems (source `diagnostics-logging`) and settings load and migration problems (source `plugin-settings`).
- Latent's own `dev:obsidian` script (known gaps L-6, L-7).
- A version bump or a release; edits to `.github/workflows/*`.
- The index: it never goes into `data.json` (`vault-index`).

## Capabilities

### New Capabilities

- `plugin-settings`: the settings store, settings versions and migrations, change events, and the structure of the settings tab (groups, order, platform visibility, button styles).
- `diagnostics-logging`: the logger, levels, line format, redaction (credentials and note content), the desktop and mobile log files, the developer console mirror, and the logging settings.

### Modified Capabilities

None (no main specs exist yet).

## Impact

- **Settings (plugin-settings):** adds `settingsVersion` (written as 1), `logLevel` (error, warn, info, debug; default info; all platforms) and `logFilePath` (absolute path or empty; default empty; desktop only). No migration step.
- **Log output (diagnostics-logging):** adds the log itself and the log points named in `design.md` (sources `plugin-settings` and `diagnostics-logging`).
- **Public API (public-api):** no change. `api.v1` and the `obsidian-latent` types package are untouched.
- **Code:** new `src/core/settings/`, `src/core/diagnostics/`, `src/core/events/`, `src/core/ports/`, `src/adapters/obsidian/`, `src/adapters/desktop/`, `src/ui/settings/`; `src/main.ts` wiring; `eslint.config.mjs`, the architecture fixtures and `tests/bundle.test.cjs`; `build.js` (license banner for the bundled library).
- **Dependencies:** `rotating-file-stream` `3.2.10` (exact; runtime, bundled, desktop adapter only). No other runtime dependency.
- **Docs:** `docs/architecture.md`, `AGENTS.md`, `README.md`, `docs/adr/0002-…` (Accepted), one pointer line in `docs/adr/0001-…` (its decision unchanged).

Known gaps (register kept outside this repo; statuses as they will be after this change merges):
- **L-9** `AGENTS.md` calls `docs/architecture.md` "target until the first changes land": **fixed** (reworded).
- **L-4** ADR 0001 silent on `obsidian` in `src/adapters/embedding/` and `src/adapters/desktop/`: **partly fixed**, the desktop half: ADR 0002 (Accepted) bans `obsidian` in `src/adapters/desktop/`, and this change adds the lint rule and fixture line for it. The embedding half stays with `embedding-runtime` (L2).
- **L-5** ADR 0001's "Also" bullets vs `src/main.ts`'s lint row: **unchanged**. This change imports neither `@huggingface/transformers` nor `@modelcontextprotocol/sdk`; it stays with L2 and L11.
- **L-6, L-7** UI checks borrow Copilot Agents' dev instance: **unchanged**; the manual checks are planned around it.
- **New, found here:** the mobile log file sits in the vault's config folder; file-sync tools that copy the whole vault (iCloud, Syncthing, Dropbox) carry it to other devices, and two phones on one synced vault write the same file. Obsidian's own documentation does not say whether Obsidian Sync copies other files in a plugin folder. See `design.md` D10 and Q7 (accepted: the file name stays `latent.log`).
