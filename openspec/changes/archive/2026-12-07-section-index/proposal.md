# Proposal: section-index

## Why

Latent's purpose is search over note sections behind a stable API. The embedding model runs on desktop and phone (`embedding-model`), and `index-scope` decides which notes may be indexed, but nothing builds an index yet. This change builds the first one: the in-scope notes split into sections at headings (a section is what a result will point at: a note path plus its heading path, never a chunk id), each section's text composed with the note's title, aliases, tags, heading path and only the properties the user allowed, embedded on the device and held in memory, with a status and progress. Retrieval (L7), persistence and sync (L6) and the public API (L9) all build on it.

The product requirement "the index follows vault changes and survives restarts" (L-FR-5) is only partly met here: this index is built by hand and lives in memory until Obsidian closes. **L6 (`index-sync`: persistence, vault-event sync including a rename into an excluded folder, automatic start) must land before L7 serves anything from the index**, because until then a note renamed, edited or deleted after a build is still in memory as it was.

## What Changes

- **Sections at headings.** Every heading (H1 to H6) starts a section; text before the first heading is a section with no heading path; frontmatter is never part of a section; a heading with no body has no section of its own but stays in its children's heading path; sibling headings with the same text get an ordinal, so each section has a unique identity; small sections are not merged. The structure comes from Obsidian's metadata cache (headings and blocks with positions) and the note's cached text; no Markdown library.
- **Long sections are split into parts** at block boundaries (paragraph, list, code, …) by a character budget of 1,500 characters per embedded text, header included (measured on the dev vault and German text, see design D3). A single block over the budget is not split; the embedder cuts it at the model's 512 tokens, and such cut texts are counted.
- **Embedded text.** A short header (title, aliases, tags, heading path, and only the properties listed in "Indexed properties"), then the section body after a light cleanup (Obsidian and HTML comments dropped, wiki links reduced to their display text, image and file embeds dropped, code kept). The embedded text is never logged.
- **Content hash.** SHA-256 of each embedded text, through the existing `Sha256Factory` port; L6 will diff by it.
- **In-memory store** in core: one flat `Float32Array` (384 floats per section) plus the section metadata (path, heading path with ordinals, part, line range, hash), behind a store contract L6 can persist. No vector library.
- **Built by hand only:** a "Build index" button and the command "Build the index", on desktop and phone. A build waits for Obsidian's metadata cache, asks the index scope before reading each note (an excluded note is never read; a note not decided yet is skipped and counted), embeds in batches in the worker, can be cancelled, and refuses when the model is not downloaded (pointing to the "Embedding model" group). It never downloads.
- **Scope changes** (ADR 0004): when the index scope announces a change, notes that left scope are removed from the index at once and a running build is cancelled; notes that entered scope wait for the next build, and the status says how many in-scope notes are not indexed.
- **Status and the settings group "Index"** (order 300, between "Index scope" and "Diagnostics"): a status line (state, progress, notes and sections, notes not indexed, last run), "Build index" (the group's call-to-action) and "Cancel"; a progress notice during a build like the download's. Same rows on every platform.
- **Logging** under the source `vault-index` (counts at info, failures at warn, paths of failed notes at debug only; no path of an out-of-scope note and no note text at any level).
- **ADR 0005 (Accepted by Christoph on 2026-12-07, gate P): "A section is a note path plus its heading path"**, the identity rule that binds L6, L7 and L9.
- Docs: `docs/architecture.md`, `AGENTS.md` (pitfall "Vault index"), `README.md` ("Building the index").

## Capabilities

### New Capabilities

- `vault-index`: splits in-scope notes into sections, composes and embeds each section's text on the device, holds the index, builds it on the user's action, reacts to scope changes, reports its status and logs counts.

### Modified Capabilities

- `plugin-settings`: the settings tab gains a fourth group, "Index", between "Index scope" and "Diagnostics" (requirement "The settings tab has one group per capability, in a fixed order"), and the button style rule gets the Index group's scenario (requirement "Buttons in the settings tab follow one style rule").

## Settings, log output, public API

- **Settings:** none added, none changed, no migration; the "Index" group holds a status line and two buttons. The group reads "Indexed properties" (from `index-scope`) through the scope service.
- **Log output:** new source `vault-index` (design D11). Existing sources unchanged.
- **Public API:** none. No `api.v1` call, option, field or event is added; the status is shaped like the API sketch's `IndexStatus` so L9 only maps it.

## Out of scope

- Persistence, vault-event sync, renames, periodic resync, automatic start, "Index on this device", rebuild on model change (L6).
- Search, keyword index, `related`, `readSection`, `links` (L7, L8); the public API and its status mapping (L9); the query view (L10).
- Merging small sections; a chunking setting; non-Markdown files.
- Edits to `.github/workflows/*` or `.github/scripts/*`; Latent's own `dev:obsidian` script.

## Known gaps

None fixed or partly fixed. L-6 and L-7 (UI checks borrow Copilot Agents' dev instance) and L-8 (Settings in its own window on Obsidian 1.15) shape the manual checks. No new gap: what this change cannot do is listed in design.md "Findings for later changes", each with the change it belongs to.

## Impact

- New: `src/core/vault-index/` (sections, parts, embedded text, hash, store, status, the build service, the tab group info), `src/core/ports/note-reader.ts`, `src/adapters/obsidian/note-reader.ts`, `src/ui/settings/vault-index-group.ts`, `src/ui/vault-index/build-notice.ts`, a German/English Markdown fixture and fakes under `tests/`.
- Changed: `src/main.ts` (wiring, command), `src/ui/settings/context.ts` (index actions), docs.
- No new dependency. Bundle grows by the core code only.
- ADR 0005 (Accepted by Christoph on 2026-12-07, gate P) in `docs/adr/`.
- Version `0.3.0` → `0.4.0` at ARCHIVE, with the phone beta `0.4.0-beta.1` cut from the branch before the bump.
