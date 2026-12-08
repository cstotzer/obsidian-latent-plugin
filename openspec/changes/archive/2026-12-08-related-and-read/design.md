# Design: related-and-read

## Context

See proposal.md for why. What exists (`origin/main` at `b5fef6d`, PR 17 `feat: hybrid search`, `0.7.0`; `feat/related-and-read` cut there):

- `SearchService` (`src/core/retrieval/search.ts`, 339 lines) holds the query-time model state (`loaded`, `loading`, `modelFailed`, `generation`, `modelChanged()`), `allowFor` (scope plus filter, cached per path), `embedQuery`, and `fill` / `hitOf` (fused sections → hits after a fresh scope check and a read for the snippet). Its errors are `SearchError` (`errors.ts`) with the codes `not-ready`, `invalid-argument`, `aborted`, `backend-failed`, `internal`, fixed messages, and `isSearchError` by code.
- `rankVectors(store, query, allow, candidates)` (`vector-search.ts`): one synchronous pass over `store.forEach`, best part per section (`bestPerSection`), sorted, cut. `fuse(rankings, level)` gives rank-only scores in (0, 1]; `bestPerNote` reduces a ranking to notes.
- `locateAndSnip(note, section, terms)` (`snippets.ts`) re-finds a section by heading texts and ordinals through `splitSections` and returns a snippet and the current lines; with no terms the snippet comes from the section's start; a section not found falls back to the first section without a flag.
- `SectionStore` (`vault-index/store.ts`): per row `path`, `headings` (`{ text, ordinal }[]`), `part` (null for a one-part section), `lines`, `hash`; `sectionsOf(path)` and `vectorsOf(path)` (a copy, same order), `stampOf(path)`, `hasNote`, `forEach`, `counts`. Vectors are unit length.
- `splitSections(note)` (`vault-index/sections.ts`) ends a section at the **next heading of any level** and drops a section whose cleaned text is empty (a heading with no body). Its heading-path builder (`ranges`) and consistency check are private.
- `findCleanup` (`vault-index/embedded-text.ts`) returns one list `removed` mixing comments (`%%`, `<!-- -->`, comment blocks), embeds and link brackets, plus `code` ranges.
- `KeywordIndex` (`retrieval/keyword-index.ts`) holds every note in scope on every device (ADR 0008): per section id `{ path, headings, lines }` as of its last read, per path the ids and the stamp. A note with no section holds one placeholder document with `headings: []` and `lines: [0, 0]`.
- `NoteReader.read(path)` gives `NoteContent` (`text`, `headings` with `level`, `line`, `offset`, `endOffset`; `blocks`; `bodyStart`; `stamp`) or `missing` / `no-metadata`. `IndexScope.decide(path)` answers `not-markdown` for a non-`.md` path, decides path rules without metadata, and `pending` when a metadata rule needs facts it lacks.
- The command "Search notes" (`search-notes`) uses `SearchModal extends SuggestModal<SearchHit>`; `openHit` holds the one `eState.line` use.

## Goals / Non-Goals

**Goals:** `related` and `readSection` as core services; the codes `not-found` and `excluded`; the command "Show related notes"; their log lines; ADR 0009 (Accepted 2026-12-08).

**Non-Goals:** `findNote`, the outline, `links` (L8); `api.v1` (L9); the query view (L10); MCP (L11); linked-note options; embedding a note target at query time; idle unload; a priority lane for query embeds; any change to splitting, embedding or search's ranking.

## Accepted picks

Christoph accepted these on 2026-12-08 in the related-and-read BRIEF thread ("Christoph, 2026-12-08, related-and-read BRIEF thread, 'All OK, propose', 11:59:25Z"). Every fact behind them was re-checked at PROPOSE (Evidence); all hold.

| # | Pick | Where it lands |
|---|---|---|
| 1 | One change, about 13 tasks, `0.8.0`; `readSection` splits off as `read-section` only above 15 tasks; `findNote`, outline, `links` stay L8 | Scope; 13 tasks, no split (tasks.md) |
| 2 | Targets `{ path }`, `{ locator }`, `{ text }`; a note's vector is the mean of its stored rows (parts included), renormalized; a section's the mean of its parts; one pass over the store | D3 |
| 3 | Meaning only; text embedded like a query; nothing to rank → `not-ready` with a reason; a note or section target needs stored vectors, not the model | D2, D5 |
| 4 | A note target leaves out the source note, a section target only that section; links neither hidden nor boosted | D4 |
| 5 | Options as search without `mode`: `limit` 10 (max 100), `level` default `note`, `where` before ranking, `signal`; rank-only scores; parts merged; snippets from the section start; every hit re-checked with the scope | D4 |
| 6 | A stale source → `partial: true`; no stored vectors → `not-ready`; excluded or `pending` → `excluded`; not a note → `not-found`; a section not stored → `not-found` | D5 |
| 7 | A section read returns the heading with everything under it, to the next heading of the same or a higher level; no headings → whole body; preamble; `maxChars` 20,000 with `truncated` | D6, ADR 0009 |
| 8 | Markdown as written minus frontmatter and comments; embeds and links stay; no properties | D6, ADR 0009 |
| 9 | Re-found by heading texts and ordinals; `stale` from the locator's lines or the keyword index's lines; missing heading → `not-found`; excluded → `excluded`; no model, every device, while the index builds | D7 |
| 10 | Command "Latent: Show related notes" for the active note, a list like "Search notes"; no UI for `readSection` until L9/L11 | D8 |
| 11 | Log source `retrieval`: each call at debug, failures at warn; never paths, heading texts, query or note text | D10 |
| 12 | No new library; reuse `rankVectors`, `bestPerSection`/`bestPerNote`, `compileFilter`, `locateAndSnip`, `findCleanup`, `splitSections` | Libraries |
| 13 | `0.8.0` at ARCHIVE, beta `0.8.0-beta.N` at gate V, phone check, no proxy check, no new setting, ADR 0009 only if a choice binds L9/L11 | D11, Q9, ADR 0009 |

## Decisions

Status: decisions marked **accepted pick** carry out the picks above. D1 to D11 answer the brief's open questions Q1 to Q9 and were proposed at PROPOSE; all of them, with the UPDATE-1 wording fixes (D1, D5, D6, D7) and the two points beyond picks 6 and 8 (D5's `partial` for notes missing from the saved index, D6's `<!-- -->` and comment blocks), are accepted by Christoph on 2026-12-08, related-and-read gate P, "go UPDATE-1, all accepted", 12:33:52Z. ADR 0009 is Accepted (2026-12-08), on the same answer.

### D1. Services, files and shapes (Q1) — accepted by Christoph on 2026-12-08, related-and-read gate P, "go UPDATE-1, all accepted", 12:33:52Z

| File | Holds |
|---|---|
| `src/core/retrieval/query-embedder.ts` (new) | `QueryEmbedder`: the query-time model state moved out of `SearchService` unchanged (`load` shared by concurrent callers, `modelFailed` until `modelChanged()`, the generation guard), `unavailable()` (`model-missing`, `model-failed` or null), `embed(text, signal)` → `{ vector, modelLoaded, cut }`. One instance, shared by search and related, so a model loaded or failed for one is loaded or failed for the other |
| `src/core/retrieval/hits.ts` (new) | `hitOf` and `fillHits(scored, { limit, level, signal, terms }, deps)` moved out of `SearchService` unchanged (fresh scope check, read, `missing` dropped, `no-metadata` kept without snippet, snippet through `locateAndSnip`) |
| `src/core/retrieval/related.ts` (new) | `RelatedService`: `start()`, `related(target, options)` |
| `src/core/retrieval/read-section.ts` (new) | `SectionReader`: `start()`, `readSection(locator, options)` |
| `src/core/retrieval/request.ts` | `validateRelated`, `validateReadSection` next to `validateRequest`, sharing the `limit`, `level` and filter checks |
| `src/core/retrieval/errors.ts` | codes `not-found`, `excluded`; `NotReadyReason`; `SearchError.reason` (only on `not-ready`) |
| `src/core/retrieval/search.ts` | uses `QueryEmbedder` and `hits.ts`; behaviour, log lines and tests unchanged; `keywordOnlyReason()` asks `QueryEmbedder.unavailable()` |
| `src/core/retrieval/vector-search.ts` | `rankVectors(…, skip?)`: an optional `skip(section)` asked per row after `allow` (additive); `meanVector(rows, dimensions)` (D3) |
| `src/core/retrieval/keyword-index.ts` | `heldLines(path, headings)` (D7) |
| `src/core/vault-index/sections.ts` | `headingTree(note)` exported (D6) |
| `src/core/vault-index/embedded-text.ts` | `Cleanup.comments` (D6) |
| `src/ui/search/related-modal.ts` (new), `search-modal.ts` | the related list (D8); `renderHit` shared |
| `src/main.ts` | one `QueryEmbedder` (its `modelChanged()` where `searchService.modelChanged()` is called today), `RelatedService` and `SectionReader` kept as plugin fields `relatedService` and `sectionReader` (the read-only hooks of the manual checks), both `start()`ed next to `searchService.start()` in `onLayoutReady`, the command `show-related-notes` |

Two services instead of a larger `SearchService`: `search.ts` is already 339 lines; `related` shares the model state and the hit filling, which move into their own files; `readSection` shares nothing with ranking. No new port: `NoteReader`, `VaultNotes`, `IndexScope`, `Embedder`, the store as `Pick<SectionStore, 'forEach' | 'counts' | 'sectionsOf' | 'vectorsOf' | 'stampOf'>`, `KeywordIndex` as `Pick<KeywordIndex, 'heldLines'>`, `VaultIndex` as `Pick<VaultIndex, 'status'>`, `Log`, a clock. No new top-level folder, so no lint block or architecture fixture.

**Shapes** (core types; L9 maps them additively, finding F4):

```ts
type RelatedTarget = { path: string } | { locator: Locator } | { text: string };
interface RelatedOptions { limit?: number; level?: SearchLevel; where?: Filter; signal?: AbortSignal }  // level default 'note'
// Response: SearchResponse { results: SearchHit[]; partial: boolean; mode: 'semantic' }
interface ReadSectionOptions { maxChars?: number; signal?: AbortSignal }  // maxChars 1..100,000, default 20,000
interface SectionText { locator: Locator; text: string; stale: boolean; truncated?: true }
type SearchErrorCode = 'not-ready' | 'invalid-argument' | 'aborted' | 'backend-failed' | 'internal' | 'not-found' | 'excluded';
type NotReadyReason = 'starting' | 'loading' | 'no-vectors' | 'source-not-indexed' | 'model-missing';  // used by related and section reads (a section read: `starting`, `loading`)
// SearchError gains `reason?: NotReadyReason`, set only with `not-ready`
```

- `related` returns `SearchResponse` with `mode: 'semantic'`, so L9 and L11 map one envelope; a caller learns that meaning ran from the mode.
- **Validation** (`invalid-argument`, before anything is read; unknown option keys ignored as for search): the target is an object with exactly one of `path`, `locator`, `text`; `path` a non-empty string; `locator` an object with a non-empty `path`, `headings` absent or an array of strings, `headingOrdinals` absent or an array of whole numbers ≥ 1 of the same length as `headings`, `lines` absent or two whole numbers `[a, b]` with `0 ≤ a ≤ b`; `text` trimmed non-empty and at most 10,000 characters; `limit`, `level` and `where` as for search, `level` defaulting to `note`; `maxChars` a whole number 1 to 100,000. A `{ locator }` target with no `headings` is treated as a note target (`{ path }`).
- **Messages** are fixed and never hold what the caller sent: `not-found` "The note or section was not found.", `excluded` "The note is excluded from Latent's index.", and the existing ones (`not-ready` for related: "The index is not ready for this request.").
- `SectionText.truncated` is present only when true (the API sketch's shape gains it additively).

### D2. Query vectors (Q2) — accepted pick; details accepted by Christoph on 2026-12-08, related-and-read gate P, "go UPDATE-1, all accepted", 12:33:52Z

- **Note target:** `store.sectionsOf(path)` and `store.vectorsOf(path)`; the mean of all rows, **each row (part) weighted equally**, then divided by its length. Equal weight per part, not per section: a part holds up to `CHAR_BUDGET` characters, so a long section already weighs more by having more parts, which is close to weighting by length without storing lengths (the store holds no text, ADR 0006). A note stored with no rows (empty body) answers `not-ready` with `source-not-indexed`, as a note not stored at all: there is nothing to rank against.
- **Section target:** the rows whose heading path (texts and ordinals; ordinals default to 1 when `headingOrdinals` is absent) equals the locator's; their mean, renormalized. No such row → `not-found`. The locator's `lines` are not used.
- **A zero mean** (parts that cancel out exactly; not seen in practice): answered with no hits and `partial: false` rather than a division by zero.
- **Text target:** `QueryEmbedder.embed(text)` with `maxTokens: entry.maxTokens` (512). A longer text is cut at the model's limit by the worker as for every embedded text; the response does not flag it (the envelope stays search's), the debug line does (`textCut`, from the returned token count equal to the cap). The 10,000-character cap keeps a request bounded; about 2,000 characters already fill 512 tokens, so most of a long draft does not count, which the README says.

Rejected: comparing every source section with every candidate (pick 2: cost grows with sections × sections, and long notes weigh more); weighting parts by line count (lines are hints and say little about text length).

### D3. Ranking and exclusion (Q3) — accepted pick; details accepted by Christoph on 2026-12-08, related-and-read gate P, "go UPDATE-1, all accepted", 12:33:52Z

- `allow(path)` as search's (`scope.decide(path).inScope` and the compiled filter, cached per call), and for a note target also `path !== source`. `skip(section)` for a section target: the row's path and heading path equal the source's. Both act inside the one `rankVectors` pass before scoring, so `limit` counts only allowed hits and the source never takes a candidate place.
- Candidates `candidateCount(limit)` (`max(limit × 5, 50)`), as search's vector ranking; at level `note` the ranking is cut only after `bestPerNote`. Scores: `fuse([ranking], level)`, so related scores follow the same rank-only rule as a semantic search (first hit 1, then non-increasing, in (0, 1]).
- `fillHits` as search's (D1): each hit is asked about the scope again before it is read for its snippet, `terms` empty, so the snippet comes from the section's start.
- At level `note` a section target's own note may be a hit through another of its sections (pick 4).

### D4. What is left out and the options (picks 4, 5) — accepted pick

As D3. No link graph is read: linked notes are neither hidden nor boosted (a v1.x option).

### D5. Readiness matrix (Q4) — accepted by Christoph on 2026-12-08, related-and-read gate P, "go UPDATE-1, all accepted", 12:33:52Z

The order of checks: validation → started → (path or section target) scope of the target → existence → index state → stored vectors → (text target) model. So an excluded target always answers `excluded`, whatever the index state.

| Situation | `{ path }` / `{ locator }` | `{ text }` |
|---|---|---|
| Before `start()` (layout not ready) | `not-ready` `starting` | `not-ready` `starting` |
| Target out of scope or `pending` | `excluded` | — |
| Target path not a Markdown note (`not-markdown`), or no such file (`reader.stamp` null) | `not-found` | — |
| Saved index loading (`status.state === 'loading'`) | `not-ready` `loading` | `not-ready` `loading` |
| No vectors on the device (`counts().sections === 0`) | `not-ready` `no-vectors` | `not-ready` `no-vectors` |
| Target note not stored, or stored with no rows | `not-ready` `source-not-indexed` | — |
| Section heading path not among the stored rows | `not-found` | — |
| Model not on the device | answers (no `load`) | `not-ready` `model-missing` |
| "Index on this device" off, vectors kept | answers (no `load`) | answers (loads the model if it is there) |
| Model failed to load earlier (`modelFailed`) or fails now | answers (no `load`) | `backend-failed` |
| Stored stamp differs from the file's (`store.stampOf` vs `reader.stamp`) | answers, `partial: true` | — |
| Notes in scope not in the saved index (`status.notIndexed !== 0`, null counts) | `partial: true` | `partial: true` |
| Aborted | `aborted` | `aborted` |

This lines up with a `semantic` search (hybrid-search D1, D11): `not-ready` when the meaning ranking cannot run, `backend-failed` when the model cannot load, `partial` when the saved index lacks notes in scope. The `partial` rule for `notIndexed` extends pick 6 (which named only a stale source) so that L9 maps one rule for both calls; accepted by Christoph on 2026-12-08, related-and-read gate P, "go UPDATE-1, all accepted", 12:33:52Z. `existence` comes after the scope so that a missing path under an excluded folder answers `excluded` like an existing one (a path in scope may reveal that it does not exist; that is no private content). The spec says it in "An excluded target is never used" and "An excluded note is never read" (also when no note exists at that path); `not-found` for a path holds only for a path in scope.

### D6. Section extent and text (Q5) — accepted pick; details accepted by Christoph on 2026-12-08, related-and-read gate P, "go UPDATE-1, all accepted", 12:33:52Z (ADR 0009)

- **Heading tree** (`headingTree(note)` in `sections.ts`, the heading-path builder `ranges` already uses, exported and used by `ranges` so both agree): per heading of `NoteContent.headings` its heading path with ordinals, `level`, `line`, `offset`, and the consistency check of `splitSections` (a `StaleMetadata` throw when the metadata cache does not match the text). The split's output does not change (`CHUNKER_VERSION` stays 1; the existing sections tests stay green).
- **Find:** the heading whose path (texts and ordinals) equals the locator's. Not there → `not-found`.
- **Extent:** from the heading's `offset` to the `offset` of the next heading whose `level` is ≤ its level, or the text's end. `headings: []`: from `bodyStart` to the first heading's `offset` (or the end); `not-found` when that range holds only whitespace. No `headings`: from `bodyStart` to the end. A `#` line inside a code block or a callout is not in `headings`, so it is not a boundary (as in the index).
- **Text:** the extent with comment ranges removed (`Cleanup.comments`: the `%%` pairs, `<!-- -->` and comment blocks that `findCleanup` already finds, kept in their own list next to `removed`; embeds and link brackets are not removed; `<!-- -->` and comment blocks go beyond pick 8's `%%` so that a read and the index agree on what a comment is, accepted by Christoph on 2026-12-08, related-and-read gate P, "go UPDATE-1, all accepted", 12:33:52Z), `\r\n` turned into `\n`, trailing blank lines dropped. Frontmatter is never in an extent (`bodyStart`).
- **Lines:** `[heading line (or the first non-blank line of the preamble or body), last non-blank line of the extent]`, from the text's own line breaks (comments removed from the text do not change the lines, which point into the file).
- **`maxChars`:** whole lines are kept while the text stays within `maxChars` (counted after `\n` normalisation); when the first line alone is longer, it is cut at `maxChars` (never half a surrogate pair); `truncated: true`. The locator keeps the whole extent's lines.
- **Metadata out of step** (`StaleMetadata`, the note changed between Obsidian's parse and the read): `not-ready` with the reason `loading`; the next call a moment later finds them in step. A `no-metadata` read is answered the same way. The spec says it in "Related and section reads have stable codes" (reasons `starting` and `loading` for a section read).

Rejected: up to the next heading of any level (pick 7); Obsidian's `resolveSubpath` / `getSectionInfo` in an adapter (they resolve `#A#B` to the **first** matching heading, so ordinals would still need our tree; `getSectionInfo` is for a rendered element; core cannot import `obsidian`, and the metadata cache's headings already come through `NoteReader`); remark/mdast or `markdown-it` (a second parse that could disagree with Obsidian's headings, ADR 0005).

### D7. `stale` (Q6) — accepted pick; details accepted by Christoph on 2026-12-08, related-and-read gate P, "go UPDATE-1, all accepted", 12:33:52Z

- **Own lines now:** the current indexed-style section for the heading path, from `splitSections(note)` (null when the heading has no body of its own): the lines the section has as the index splits it, up to the next heading of any level, the words the spec uses in "A section read reports when its lines moved" and "… when it changed since indexing". **Extent lines now:** D6.
- **Against the locator:** when the locator has `lines`, `stale` when they equal neither the own lines nor the extent lines. A locator from `search` carries own lines, one from `readSection` extent lines; both pass when nothing moved.
- **Against the keyword index:** `heldLines(path, headings)` → `{ held: false }` when the keyword index does not hold the note (still building after a start, paused before it read the note, or its stamp is outdated by a changed "Indexed properties", in which case the lines are still the last read's and count); else `{ held: true, lines }` with the held own lines for that heading path, or `lines: null` when the note's copy has no such section (the placeholder document of a note with no section is ignored). When held, `stale` also when the held lines and the current own lines differ (one null and the other not counts as different).
- **Whole-note locator** (no `headings`): only the locator's `lines` against the extent lines.
- The note's stamp against the keyword index's stamp is **not** used: it would mark every edit anywhere in the note, also far from the section, as stale for every section. So an edit inside a section that moves no line is not stale; the returned text is current either way.
- While the keyword index is being built (`partial` in search), a note it has not read yet has `stale` from the locator alone, and without locator lines `stale: false`.

`KeywordIndex.heldLines` lives in `retrieval`, so `read-section.ts` imports it within the capability; `vault-index` still imports nothing from `retrieval` (hybrid-search D1).

### D8. The related list (Q7) — accepted by Christoph on 2026-12-08, related-and-read gate P, "go UPDATE-1, all accepted", 12:33:52Z; the level of the list call changed in UPDATE-2, accepted by Christoph on 2026-12-08, related-and-read APPLY-1 thread, "Ah OK, at the Heading…", 15:58:13Z

- `RelatedModal extends SuggestModal<SearchHit>` (keyboard navigation and the phone layout come with it). On open it runs `related({ path: activeFile.path }, { level: 'section', limit: 100, signal })` once and keeps the best hit per note in rank order, 20 notes at most, so each entry carries its heading path and lines and opens at its section (the spec's "opens its note at the section"; at level `note` a hit has neither, and the note would open at its top). A note whose sections fill several of the 100 places takes one entry; when fewer than 20 notes are among them, the list is shorter. Core `related` and its default level `note` stay as they are; only the list asks for sections. The input filters the fetched hits by their title and heading path (case-insensitive substring, no new call); placeholder "Filter related notes"; abort on close.
- Each hit is shown by `renderHit` (moved out of `SearchModal` and used by both: title, heading path joined with ` › `, snippet) and opened by `openHit`, which opens the note at the section's first text line, as "Search notes" does.
- **Texts:** a line above the list "Partial: some notes are not indexed yet." when `partial`; empty: "No related notes found."; `not-ready` by reason: `starting` and `loading` "The index is starting. Try again in a moment.", `no-vectors` "The index holds no vectors on this device. Build the index to see related notes.", `source-not-indexed` "This note is not in the index yet."; `excluded` "This note is excluded from Latent's index."; other errors "Related notes failed. The log has the details." While the call runs, "Finding related notes…".
- **Command:** `show-related-notes`, "Show related notes", with `checkCallback`: offered only while `workspace.getActiveFile()` is a Markdown file; on desktop and phone.
- **Note only:** no section target in this change (the heading at the cursor needs the editor). The section and text targets are checked through the core service in VERIFY.
- **After L10** (F18): the list stays as a quick command next to "Search notes"; L10 decides whether both then call the public API.

### D9. Spec (Q8) — accepted by Christoph on 2026-12-08, related-and-read gate P, "go UPDATE-1, all accepted", 12:33:52Z

ADDED in `retrieval` (28 requirements, each under 500 characters as `openspec validate --strict` asks): related — "Related notes are found by meaning", "A related target is compared as a whole", "Related leaves out the source", "Related returns notes by default", "Related filters and hits work as in a search", "Related needs stored vectors, not the model, for a note or section", "Related for free text needs the model", "Related says why it is not ready", "A related target that is not indexed yet", "A related answer missing notes is partial", "A related target that does not exist is not found", "An excluded target is never used", "A related call can be stopped"; section read — "A section is read as it is now", "A section read returns the Markdown without frontmatter and comments", "A section read needs no model", "A long section read is cut and says so", "A section read reports when its lines moved", "A section read reports when it changed since indexing", "A missing section is not found", "An excluded note is never read"; both — "Related and section reads have stable codes", "An invalid related or read request is refused", "The related list opens related notes", "Related calls log counts and times", "Section reads log counts and times", "Related and read refusals log at debug, failures at warn", "Related and section read logs never carry paths or text". MODIFIED: "Excluded or undecided notes are never returned" (now names related hits; both scenarios kept, one added). UPDATE-1 added the scenarios "A missing note under an excluded folder" and "A note Obsidian has not read yet" and sharpened the wording of the stale, excluded and not-found requirements; still 28 ADDED. Search's requirements on codes and logs stay as they are: search never answers `not-found` or `excluded`, and the new calls get their own code and log requirements, so no search scenario changes.

### D10. Log points (pick 11) — accepted pick; texts accepted by Christoph on 2026-12-08, related-and-read gate P, "go UPDATE-1, all accepted", 12:33:52Z

Source `retrieval` (core, the `Log` already wired for search):

| Level | Text | Details |
|---|---|---|
| debug | `Related` | `target` (`path`, `section`, `text`), `level`, `limit`, `filters` (kinds), `candidates`, `returned`, `dropped`, `unread`, `partial`, `modelLoaded`, `textCut`, `ms: { embed, vector, snippets, total }` |
| debug | `Related refused` | `code` (`not-ready`, `invalid-argument`, `aborted`, `not-found`, `excluded`), `target` (or `invalid`), `reason` (with `not-ready`) |
| warn | `Related failed` | `code` (`backend-failed`, `internal`), `target`, `kind` (the error's name) |
| debug | `Section read` | `stale`, `truncated`, `chars` (returned length), `whole` (no heading path), `ms` |
| debug | `Section read refused` | `code` (`not-ready`, `invalid-argument`, `aborted`, `not-found`, `excluded`), `reason` |
| warn | `Section read failed` | `code` (`internal`), `kind` |

`not-found` and `excluded` log at debug, not warn: they are expected answers to a caller's question (an MCP client exploring locators would otherwise fill the log with warnings), as search's refusals do (hybrid-search D12). Never a path, a heading text, the target or query text, a snippet, a filter value or note text, at any level; the redaction guard for `text`/`query`/`snippet` is a backstop. Existing `retrieval`, `vault-index` and `embedding-model` lines stay; the model load for a text target logs `embedding-model`'s existing line.

### D11. Version and beta (pick 13) — accepted pick

The gate V step cuts the BRAT beta `0.8.0-beta.N` from `feat/related-and-read` (runbook 3a, before any bump) for the phone check; ARCHIVE ticks its task (ADR 0009 is already Accepted at gate P; nothing to record) and bumps `package.json`, `package-lock.json`, `manifest.json` to `0.8.0` and adds `"0.8.0": "1.15.1"` to `versions.json` (the same minimum app version as `0.7.0`) as the last commit before the draft PR. No new `data.json` setting, no migration, no proxy check (no network request).

### Q9. ADR 0009 — accepted by Christoph on 2026-12-08, related-and-read gate P, "go UPDATE-1, all accepted", 12:33:52Z

Drafted: [ADR 0009](../../../docs/adr/0009-a-section-read-returns-the-heading-with-everything-under-it.md) "A section read returns the heading with everything under it" (**Accepted** 2026-12-08). Why an ADR and not only design: the extent (D6) differs from ADR 0005's indexed section, the text boundary and "excluded before not found" will be published by L9 (`api.v1`) and L11 (`read_section`) and constrain L8's outline, so they bind three later changes and cannot change within `api.v1`. ADR 0005 says only how a section is identified. Christoph kept the ADR and accepted it at gate P (2026-12-08, "go UPDATE-1, all accepted", 12:33:52Z).

## Libraries

| Need | Choice | Why / why not |
|---|---|---|
| Vector ranking for related | **none: `rankVectors`, a flat dot-product pass** — chosen | About a millisecond per thousand sections at 384 dimensions (hybrid-search VERIFY-1: 3 to 6 ms for the vector stage over 866 rows, which included more than the pass); one store, no second index to keep in step |
| | `hnswlib-wasm`, `usearch` (WASM builds), Orama's vector index — rejected | Approximate nearest-neighbour indexes pay off from hundreds of thousands of vectors; they add WebAssembly or a second store to build, persist and keep current per device (ADR 0006), and approximate answers would differ from search's exact ones |
| Section extent | **none: the metadata cache's headings (`NoteContent.headings` with levels) and `headingTree`** — chosen | Already read with the note; the same headings the index uses (ADR 0005) |
| | remark/mdast, `markdown-it` — rejected | A second Markdown parse that can disagree with Obsidian's headings (code blocks, callouts, setext); tens of KB in the bundle |
| | Obsidian `resolveSubpath` / `getSectionInfo` (adapter) — considered, rejected | First match only (no ordinals), `getSectionInfo` is for rendered elements; core cannot import `obsidian` (D6) |
| Comment removal | **`findCleanup`** (comment ranges kept apart) — chosen | The index's own comment boundary, so a read and the index agree on what a comment is |
| Reused | `bestPerSection`, `bestPerNote`, `fuse`, `candidateCount`, `compileFilter`, `locateAndSnip`, `splitSections` | — |

## Platform differences

- The same services and list on desktop (Windows, macOS, Linux) and mobile (iOS, Android). On a phone with "Index on this device" off (its default) and no index, `related` answers `not-ready` `no-vectors` and the list says so; `readSection` works on every device from the first start (it reads through `NoteReader`, as snippets do).
- A text target loads the model on its first use: seconds on a phone (one WebAssembly thread on iOS). The list never uses a text target.
- A note target's mean is computed on the main thread from a copy of its rows (`vectorsOf`): a few hundred floats per section; negligible.
- Line endings: notes written on Windows with `\r\n` are returned with `\n` (D6); line numbers are the file's either way.

## Risks / Trade-offs

- [A note mean blurs a note about several subjects] → `level` `section` and a section target are there for that; the mean is what pick 2 chose; VERIFY looks at a long mixed note in the dev vault.
- [Moving the model state and the hit filling out of `SearchService` could change search] → moved unchanged; every existing `retrieval-search` test stays green without edits; the search log lines are asserted as before.
- [`stale` misses an edit inside a section that moves no line] → by choice (D7); the returned text is current, and `stale` answers "do your lines still point here".
- [A related call for a big note while a run embeds] → no worker call for a note target; a text target waits behind an embedding batch like a search query (F16, unchanged).
- [A large extent (a top-level heading over a whole note)] → `maxChars` 20,000 by default, `truncated`.
- [The list on a phone with stored vectors but "Index on this device" off shows stale related notes] → `partial` when notes in scope are not in the saved index; the list says so.

## Migration Plan

None (`SETTINGS_VERSION` stays 1, no format or chunker change, nothing stored). Rollback to `0.7.x` removes the command; nothing to clean up.

## Evidence

**Facts the BRIEF task gave, re-checked at PROPOSE (2026-12-08):**

| Brief fact | Checked | Holds |
|---|---|---|
| `origin/main` at `b5fef6d` (PR 17, `0.7.0`); no open PR | `git fetch`, `git rev-parse origin/main`, `gh pr list` | yes; local `main` was at `9995490` and was fast-forwarded to `b5fef6d`; `feat/related-and-read` cut there; the checkout was on the merged `feat/hybrid-search`, clean |
| Six specs; `openspec/changes/` holds only `archive/`; ADRs 0001–0008 Accepted, next 0009 | `ls openspec/specs openspec/changes docs/adr` | yes |
| No `related` or `readSection` code; `SearchErrorCode` has five codes | `src/core/retrieval/` | yes |
| `SectionStore` per row `path`, `headings`, `part`, `lines`, `hash`; `vectorsOf` a copy in `sectionsOf` order; unit vectors | `store.ts`, `embedder.ts` | yes; also `stampOf(path)` |
| `splitSections` ends a section at the next heading of any level | `sections.ts` `ranges` | yes; also: a heading with no body has no section, and the heading-path builder is private (D6) |
| `KeywordIndex` holds every note in scope on every device with per-section lines and the stamp | `keyword-index.ts` | yes; also the placeholder document of a note with no section (D7), and no read port for a section's lines yet |
| `locateAndSnip` re-finds by heading texts and ordinals and falls back without flagging | `snippets.ts` | yes |
| "Search notes" is a `SuggestModal`; `open-hit.ts` holds the one `eState.line` | `search-modal.ts`, `open-hit.ts` | yes |

**Also found:** `findCleanup`'s `removed` mixes comments, embeds and link brackets, so the text boundary of pick 8 needs comment ranges of their own (D6). `IndexScope.decide` answers `not-markdown` before any rule and decides path rules without metadata, which lets an excluded path answer `excluded` whether or not the file exists (D5). No `browser_evaluate` or measurement was made in PROPOSE: the timing of a flat pass is taken from hybrid-search VERIFY-1 (vector stage 3 to 6 ms over 866 rows), and VERIFY measures related on the dev vault.

### Requirement → test

| Requirement | Test (`tests/`) |
|---|---|
| Related notes are found by meaning; A related target is compared as a whole | `retrieval-related.test.cjs` with `tests/fixtures/retrieval/` (German and English notes) and a fake embedder returning fixed vectors per text: an unlinked German note found for an English note; a text target ranked; `mode` `semantic` |
| Related leaves out the source | same: note target (no hit from the note at level `section`), section target (that section absent, a sibling present) |
| Related returns notes by default; Related filters and hits work as in a search | same: default `level` `note` and `limit` 10, one hit per note, no heading path or lines; `where` before ranking; a non-returnable property → `invalid-argument`; parts merged; scores in (0, 1] non-increasing; snippet from the section start; hit keys as search's |
| Related needs stored vectors, not the model, for a note or section; Related for free text needs the model; Related says why it is not ready | same: device off with stored vectors answers with `load` never called; no vectors → `not-ready` `no-vectors`; text without the model → `model-missing`, no download port touched; text loads the model once over two calls and shares the load with search (`QueryEmbedder`); a failing `load` → `backend-failed` |
| A related target that is not indexed yet; A related answer missing notes is partial; A related target that does not exist is not found | same: stale stamp → `partial: true`; `notIndexed` > 0 → `partial`; not stored → `source-not-indexed`, no `load`/`embed`; unknown heading path → `not-found`; a `.txt` path and a missing path in scope → `not-found` |
| An excluded target is never used | same: a rule saved after indexing → `excluded`, the note not read; a `pending` target → `excluded`; a missing path under an excluded folder → `excluded` |
| Excluded or undecided notes are never returned (MODIFIED) | same: a hit excluded after indexing is not returned and not read; existing search tests unchanged |
| A section is read as it is now; A section read returns the Markdown without frontmatter and comments; A section read needs no model | `retrieval-read-section.test.cjs` with the fake note reader: extent to the next same-or-higher heading (sub-headings included), a skipped level, the last heading to the end, the preamble, `headings: []` with no preamble → `not-found`, the whole body, a duplicate heading's second occurrence, frontmatter, `%%` inline and block comments and `<!-- -->` absent, embeds and links present, a `#` line in a code block not a boundary, CRLF → `\n`, the returned locator's lines; no embedder or store in its deps |
| A long section read is cut and says so | same: `maxChars` at a line boundary, one long first line cut, no half surrogate, `truncated` only when cut, locator lines of the whole extent |
| A section read reports when its lines moved; A section read reports when it changed since indexing | same with a `heldLines` fake: locator lines from search (own) and from a read (extent) both not stale; a line added above → stale with the new lines; keyword-held lines differ → stale; held without the section → stale; not held and no locator lines → false; `retrieval-keyword-index.test.cjs` (`heldLines`: held, not held, placeholder ignored) |
| A missing section is not found | same: renamed heading → `not-found`, no fallback text; a `.txt` path, a missing file → `not-found` |
| An excluded note is never read | same: excluded and `pending` → `excluded` for an existing and a non-existing heading, the reader not called; a rule saved during the read → `excluded` |
| Related and section reads have stable codes; An invalid related or read request is refused; A related call can be stopped | `retrieval-read-section.test.cjs` (before `start()` → `not-ready` `starting`; `no-metadata` and `StaleMetadata` → `not-ready` `loading`); `retrieval-request.test.cjs` (`validateRelated`, `validateReadSection`: two target kinds, empty and 10,001-character text, bad locator fields, `maxChars` 0 and 100,001, `level` default); `retrieval-related.test.cjs` (abort during embed → `aborted`; before `start()` → `not-ready` `starting`); `isSearchError` for the two new codes |
| The related list opens related notes | `related-modal.test.cjs` over the obsidian stub (one call on open at level `section` with `limit` 100, the best hit per note kept in rank order and at most 20 entries, filtering without a second call, the partial line, each not-ready reason, excluded, empty and error texts, `openFile` with `eState.line`, abort on close); `plugin-load.test.cjs` (command `show-related-notes` registered, `checkCallback` false without a Markdown active file) |
| Related calls log counts and times; Section reads log counts and times; Related and read refusals log at debug, failures at warn; Related and section read logs never carry paths or text | `retrieval-related.test.cjs` and `retrieval-read-section.test.cjs` with the recording log (each D10 line: source, level, text, details; a text target with private words and an excluded read with a private heading → none of them, no path, at debug) |
| (vault-index, no requirement change) the split is unchanged | existing `vault-index-*` and sections tests green; a new test that `headingTree` gives the heading paths `splitSections` uses, and that `Cleanup.comments` ⊆ `removed` |

## Findings for later changes

No new known gap; each item names where it belongs.

- **F4 (L9, extended):** `related`, `RelatedTarget`, `RelatedOptions` (`level` default `note`), `readSection`, `SectionText.truncated`, `ReadSectionOptions.maxChars`, the codes `not-found` and `excluded`, and `not-ready`'s `reason` need a mapping in `api.v1` (additive), with `supports('related-text')` for the text target as the API sketch proposes.
- **F13 (closed here for related and readSection; L9, MCP, query view carry it):** every surface re-asks the scope per result and per target.
- **F16 (later, unchanged):** a text target waits behind an embedding batch like a search query.
- **F18 (L10):** the query view decides whether "Search notes" and "Show related notes" then call the public API.
- **R1 (L8):** the outline will list headings with no body of their own; `readSection` reads them, `related` answers `not-found` for them (no stored rows). L8 decides whether the outline marks them or whether a section target then widens to the sections under the heading.
- **R2 (L10, v1.x):** a section target in the related list (the heading at the cursor) and a text target (the selection) need the editor; out of this change.
- **R3 (L9):** a related text target longer than about 2,000 characters is cut at the model's 512 tokens without a flag in the response; L9 decides whether `api.v1` exposes it (for example `RelatedResponse.textCut`).
