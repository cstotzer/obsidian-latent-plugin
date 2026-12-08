# Proposal: related-and-read

## Why

Since `hybrid-search` (PR 17, `0.7.0`) Latent answers a query, but two questions of the product's goals are still open:

- **"What else is about this?"** (product goal 2): related notes for a note, a section or a draft, found by meaning whether they are linked or not. This is what an agent or the query view shows next to a note.
- **"Give me that section again."** Every hit carries a locator (path, heading path, line hint; ADR 0005). A consumer that stored one, or an MCP client that got one from `search`, needs to read the section's text as it is now, also after lines moved, and to learn when the note changed since it was indexed.

The public API (L9), the MCP endpoint (L11: `related`, `read_section`) and the query view (L10) will map these two calls; L8 adds the outline option and `findNote` on top of `readSection`. This change is **L7b**, the second half of roadmap row L7 (split at the hybrid-search BRIEF). Christoph accepted its scope on 2026-12-08 in the related-and-read BRIEF thread (picks 1 to 13: "All OK, propose", 11:59:25Z).

## What Changes

- **`related(target, options)`** as a core service: the target is a note (`{ path }`), a section (`{ locator }`) or free text (`{ text }`). A note's query vector is the mean of its stored section vectors (parts included), renormalized; a section's is the mean of its parts' vectors; free text is embedded in the worker like a search query (the model loads on first use). One flat pass over the stored vectors ranks the candidates by meaning only; no keyword ranking.
- **What is left out:** a note target leaves out every section of the source note; a section target leaves out only that section (other sections of the same note may appear). Linked notes are neither hidden nor boosted.
- **Options** as search without `mode`: `limit` (default 10, at most 100), `level` (**default `note`** for `related`; search keeps `section`), `where` (the search filters, applied before ranking; property filters only on returnable properties), `signal`. The response is search's envelope (`results`, `partial`, `mode`, always `semantic`); rank-only scores between 0 and 1; a long section's parts merged into their best part; snippets from the section's start; every hit checked with the index scope again before it is returned.
- **Readiness:** a note or section target needs **stored vectors, not the model** (it also answers with "Index on this device" off when vectors from an earlier build are kept); a text target needs the model. With nothing to rank (the saved index loading, no vectors on the device, the source note not in the index, the model missing for a text target) the call answers `not-ready` with a reason the caller can read. A source note whose stored vectors are older than the file answers from them with `partial: true`. Nothing is embedded at query time for a note or section target.
- **`readSection(locator, options)`** as a core service: it reads the current note through `NoteReader` after a fresh scope check and returns `{ locator, text, stale, truncated? }`. The text is the heading line with everything under it **up to the next heading of the same or a higher level** (as Obsidian folds it); a locator without `headings` gives the whole note body, `headings: []` the text before the first heading. The Markdown is returned as written, **minus the frontmatter and comments**; embeds and links stay. `maxChars` (default 20,000) cuts at a line boundary and sets `truncated: true`. The returned locator carries the current lines of that extent.
- **Found, stale, not found:** a section is found again by heading texts and ordinals (ADR 0005), never by lines. `stale: true` when its current lines differ from the locator's lines or from the lines the keyword index holds for it. A heading path not in the note is `not-found` (no guess); an excluded or undecided note is `excluded`, never `not-found`, so a caller cannot probe an excluded note's headings. `readSection` needs no model and no vectors, works on every device and while the index is built.
- **Two new error codes**, `not-found` and `excluded`, added to the core error type and its `isSearchError` check (additive; no rename). A `not-ready` error carries an optional `reason`.
- **A related list:** the command **"Latent: Show related notes"** (desktop and phone) for the active Markdown note opens a list like "Search notes" (title, heading path, snippet; Enter or a click opens the hit at its section; the not-ready and excluded answers shown as text). `readSection` gets no UI in this change (L9, L11); VERIFY checks it through the core service.
- **Logging**, source `retrieval`: one debug line per `related` call and per `readSection` call (kinds, counts, flags, times), refusals at debug, failures at warn. Never a path, a heading text, the target or query text, a snippet or note text.
- **ADR 0009** (Accepted at gate P, 2026-12-08) "A section read returns the heading with everything under it", because the extent and the text boundary of `readSection` will be published by L9 and L11 and differ from the indexed section of ADR 0005.
- Docs: `docs/architecture.md` (the `retrieval` part), `AGENTS.md` (status line, the "Retrieval" pitfall), `README.md` ("Related notes").

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `retrieval`: ADDED requirements for `related` (targets, meaning only, what is left out, options and level, readiness, a source not indexed yet, codes), for `readSection` (extent, text form, cut, stale, not found, excluded, no model), for the related list and for their log lines. MODIFIED: "Excluded or undecided notes are never returned" (it now names related hits and targets).

`vault-index`, `index-scope`, `plugin-settings`, `embedding-model` and `diagnostics-logging` keep their requirements. `vault-index` gains two internal helpers (the heading tree with ordinals and levels, and the comment ranges of the cleanup) that change no behaviour: the split and the embedded text stay as they are (`CHUNKER_VERSION` stays 1).

## Settings, log output, public API

- **Settings:** none. No new key in `data.json`, no migration, `SETTINGS_VERSION` stays 1.
- **Log output:** source `retrieval` (core): debug `Related` (target kind `path`, `section` or `text`, level, filter kinds, `limit`, candidates, returned, dropped, `partial`, `modelLoaded`, `textCut`, ms per stage: embed, vector, snippets, total); debug `Related refused` (code, target kind, reason); warn `Related failed` (code, target kind, error kind); debug `Section read` (stale, truncated, characters, ms); debug `Section read refused` (code); warn `Section read failed` (code, error kind). Never paths, heading texts, query or target text, snippets or note text, at any level. Existing `retrieval`, `vault-index` and `embedding-model` lines stay (design D10).
- **Public API:** none in this change. The core shapes (`RelatedTarget`, `RelatedOptions`, `ReadSectionOptions`, `SectionText`, the codes `not-found` and `excluded`, the `reason` of `not-ready`) are designed so L9 can map them to `api.v1` additively (design D1).

## Out of scope

- `findNote`, the outline option of `readSection`, `links` (L8); `api.v1`, the types package, the API report (L9); the query view (L10); the MCP endpoint (L11).
- A `related` option to hide or boost linked notes, property boosts, `listNotes` (v1.x); returning properties or `fields`.
- Embedding a note or section target at query time; idle model unload; a priority lane for query embeds (F16).
- Any change to how sections are split or embedded (`CHUNKER_VERSION` stays 1); changes to search's ranking or snippets (S1, S2 of hybrid-search stay later work).
- A UI for `readSection`; a section target in the related list.
- Edits to `.github/workflows/*` or `.github/scripts/*`; Latent's own `dev:obsidian` script (L-6, L-7).

## Known gaps

None fixed or partly fixed. L-6 and L-7 (UI checks borrow Copilot Agents' dev instance) and L-8 (Settings in its own window on Obsidian 1.15) shape the manual checks. No new gap: what this change cannot do is listed in design.md "Findings for later changes", each with the change it belongs to.

## Impact

- New: `src/core/retrieval/related.ts` (`RelatedService`), `src/core/retrieval/read-section.ts` (`SectionReader`), `src/core/retrieval/query-embedder.ts` (the model at query time, moved out of `SearchService`), `src/core/retrieval/hits.ts` (turning ranked sections into hits, moved out of `SearchService`), `src/ui/search/related-modal.ts`, `docs/adr/0009-a-section-read-returns-the-heading-with-everything-under-it.md` (Accepted 2026-12-08), tests.
- Changed: `src/core/retrieval/errors.ts`, `request.ts`, `search.ts` (uses the moved parts; behaviour unchanged), `vector-search.ts` (a section skip), `keyword-index.ts` (a read of a section's held lines), `src/core/vault-index/sections.ts` (the heading tree), `embedded-text.ts` (comment ranges), `src/ui/search/search-modal.ts` (shared hit rendering), `src/main.ts` (wiring, the command `show-related-notes`), `docs/architecture.md`, `AGENTS.md`, `README.md`.
- No new dependency. Version `0.7.0` → `0.8.0` at ARCHIVE; the BRAT beta `0.8.0-beta.N` is cut from `feat/related-and-read` at gate V.
