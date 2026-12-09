# Proposal: query-view

## Why

Today a person reaches Latent's index only through two dialogs that close on the first click: "Search notes" (no filters) and "Show related notes". A **search panel** stays open beside the note being read, adds the filters that `where` and named search scopes already offer, finds a note by a half-remembered name, and shows whether the index is ready, so the person can see what agents will see.

Because the panel uses **only `api.v1`**, it is also the first consumer of the public API inside Latent: whatever the panel needs and the API cannot give shows up as a gap in the contract before outside plugins (Copilot Agents, the MCP endpoint) hit it. This change is L10 of the roadmap.

## What Changes

- **A search panel** (an Obsidian `ItemView`) in the right sidebar, opened by a ribbon icon and the new command "Latent: Open search view"; a second open reveals the panel that is there. On a phone it opens in the right drawer. The "Search notes" and "Show related notes" dialogs stay as they are.
- **Search box**: searches as the user types, after the dialog's 250 ms pause; the newest query wins, earlier calls are stopped through `signal`.
- **Filter row**: a "+ Filter" button adds a **tag**, **folder** or **property** chip whose value the user types (a property chip: name, operator and value); × removes a chip; all chips narrow together (`{ all: [...] }`). A **scope picker** beside it when the user has named search scopes ("No scope" by default; an unusable scope is shown but cannot be chosen). No date filter and **no suggestions from the vault** (they would show tag and folder names of excluded notes). A refused filter is shown at its chip.
- **"Notes named like this"**: above the search hits, up to 3 notes found by `findNote` (title, alias or path), each opening at its top; shown also while the index builds, without the model and when the search itself fails.
- **Search hits** (up to 20): title, heading path, the snippet as the API returns it, and a score bar (the hit's score relative to the best hit's; rank only, never a number). A click or Enter opens the note at the section's first line, as the dialog does. A line says when the answer is keyword only or partial.
- **Status line** at the bottom, from `status()` and `onStatusChange`: state, progress, notes and sections, and whether search by meaning is available.
- **Empty search box**: only the filter row and the status line.
- **View state**: the panel keeps its query, chips and scope in the leaf's view state (Obsidian's workspace), so they come back after a reload; no plugin setting.
- **Only `api.v1`**: the panel gets the same `LatentV1` object other plugins get (in-process, from the composition root), imports no core service, and turns errors into text only through `isLatentError` and the error's `code`. This is [ADR 0010](../../../docs/adr/0010-the-public-api-grows-by-version-namespace.md)'s decision 7 (accepted), so no new ADR; this change adds its guard: a lint rule keeps the panel's folder (`src/ui/query-view/`) from importing `src/core/`, `src/adapters/` or other `src/ui/` folders (except `open-hit.ts`).
- `openHit` (`src/ui/search/open-hit.ts`) takes any hit with a locator, core's or the contract's, so the panel opens hits through the one place that knows the `eState.line` key; the dialogs and their tests are unchanged.

## Capabilities

### New Capabilities

- `query-view`: the search panel: how it opens, the search box, filter chips and scope picker, notes found by name, hits and opening them, the status line, the empty box, view state, privacy, errors and logging. The capability name is already listed in `openspec/config.yaml`.

### Modified Capabilities

None. `retrieval` (the two dialogs) and `public-api` (the contract) keep every requirement; the panel uses `api.v1` as any caller does.

## Settings (plugin-settings)

None. No new key in `data.json`, no migration, `SETTINGS_VERSION` unchanged. The panel's query, chips and scope live in Obsidian's view state of its leaf (`workspace.json`), not in Latent's settings.

## Log output (diagnostics-logging)

One new source, **`query-view`**, errors only: one warn line `Query view call failed` per unexpected failure of an API call (any code but `aborted`, `not-ready`, `invalid-argument`), with the call's name and the error's `code` as details. Never a query, a filter value, a scope name, a path, a title, an alias or a snippet. The API's own `API call` debug lines (source `public-api`) are unchanged.

## Public API (public-api)

**Unchanged.** No call, option, field, event or feature is added; `apiVersion` stays `1.0.0` (ADR 0011); both API reports (`etc/obsidian-latent.api.md`, `etc/obsidian-latent-testing.api.md`) stay unchanged. Where the panel would need more than `api.v1` gives (the list of returnable properties, which filter of a `where` was refused, why search is keyword only, whether indexing is paused), the design lists it as a finding for a later, additive API change; the panel does without.

## Out of scope

- Related notes for the open note in the panel (a later change).
- Cleaning snippets (raw HTML, callout markers): a later change cleans them in core for every caller.
- A date filter; suggestions in chips; any new API call (for example one listing tags, folders or returnable properties).
- Any change to the "Search notes" and "Show related notes" dialogs' behaviour, to core retrieval, snippets or scope rules.
- The MCP endpoint (L11), L12, Copilot Agents.

## Known gaps

None fixed, partly fixed or found. Where `api.v1` falls short for the panel, design.md lists findings for later changes (no new known gap, as asked).

## Impact

- New: `src/ui/query-view/` (the view, its rendering and its filter chips), `src/api/contract.ts` (the contract types and `isLatentError` re-exported for `src/ui/`), `styles.css` rules, `tests/query-view-*.test.cjs`, an `ItemView` stand-in in `tests/helpers/obsidian-stub.cjs`, an architecture fixture and its lines.
- Changed: `src/main.ts` (register the view, ribbon icon, command, the `query-view` log source), `src/ui/search/open-hit.ts` (structural hit type), `eslint-rules/folder-boundaries.mjs` (the query-view rule), `AGENTS.md`, `docs/architecture.md`, `README.md`.
- No dependency added. Release-worthy (changes `main.js` and `styles.css`): `0.15.0` at ARCHIVE, beta `0.15.0-beta.N` at gate V.
