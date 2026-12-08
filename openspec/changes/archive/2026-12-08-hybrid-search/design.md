# Design: hybrid-search

## Context

See proposal.md for why. What exists (`origin/main` at `9995490`, PR 16 `docs: update the vault-index spec's Purpose`, `0.6.1`, on top of `87fda99`, PR 15 `feat: index sync`, `0.6.0`; `feat/hybrid-search` cut there):

- `VaultIndex` (`src/core/vault-index/vault-index.ts`, 1,052 lines) is the one run engine: `reconcile(reason)` walks every note, `sync(paths)` the notes events named; per note it asks `IndexScope.decide`, **skips a note whose stamp (`mtime`, `size`) is unchanged without reading it**, else reads it (`NoteReader.read`, `cachedRead`), splits it (`splitSections`, `splitParts`), embeds only parts with no stored vector and stores the note after a second scope check. `applyChanges` removes and moves at once in every state. `execute()` refuses every run (`refused`, `model-missing`) while the model is not complete. `onScopeChange` removes what left scope; `deleteIndex()` clears the store.
- `IndexSync` (`index-sync.ts`) starts runs on its own only while `allowed()`: "Index on this device" on, not paused, model present (ADR 0007 decision 2). With the toggle off or the model missing it applies removals and moves and reads nothing.
- `SectionStore` (`store.ts`): per section `path`, `headings` (`{ text, ordinal }[]`), `part`, `lines`, `hash`, and a row in one flat `Float32Array`; `forEach(visit)` passes a view on each vector; no section text anywhere (ADR 0006).
- `Embedder` (`load`, `embed`, `dispose`): unit-length vectors, so cosine is a dot product. The worker host runs **one request at a time** in a queue; `load` of a loaded model answers `alreadyLoaded`. The model loads lazily in a run and stays loaded (index-sync D11, F12).
- `IndexStatus`: `state` (`idle`, `loading`, `indexing`, `ready`, `error`), `counts`, `notIndexed`, `modelMissing`, `paused`, `deviceOff`, `running`.
- `IndexScope`: `decide(path)` (`pending` while metadata is missing, never in scope), `properties()` (`indexed`, `returnable`, lower-cased), `isReturnable(name)`. `VaultNotes.facts(path)` gives tags (with `#`) and the frontmatter object from the metadata cache.
- `embedded-text.ts`: the cleanup (comments, embeds, links as text), `formatPropertyValue`, `composeHeader` (the header holds `name: value` for indexed properties).
- Lint: `src/core/**` and `src/ui/**` are glob blocks; a subfolder (`src/core/retrieval/`, `src/ui/search/`) needs no new block or fixture (AGENTS.md: only a new **top-level** `src/` folder does).
- `build.js` puts `rotating-file-stream`'s MIT notice in a banner; `tests/bundle.test.cjs` check 6 allows in `main.js` only the catalog's addresses and that banner's licence link.

## Goals / Non-Goals

**Goals:** the search core service (modes, levels, filters, fusion, snippets, partial, errors); the in-memory keyword index fed by the run engine on every device; the search modal; the `retrieval` log; ADR 0008 (Accepted).

**Non-Goals:** `related`, `readSection` (L7b); `api.v1` (L9); metadata in results; idle model unload; a priority lane for queries in the worker; persisting the keyword index; any change to splitting or embedding (`CHUNKER_VERSION` stays 1).

## Accepted picks

Christoph accepted these on 2026-12-07 in the hybrid-search BRIEF thread ("Christoph, 2026-12-07, hybrid-search BRIEF thread, 'All OK, let's go!', 22:15:50Z"). Every fact behind them was re-checked at PROPOSE (Evidence); all hold.

| # | Pick | Where it lands |
|---|---|---|
| 1 | Split: this change is search only; `related-and-read` (L7b) next; `findNote`, outline, `links` stay L8 | Scope; 14 tasks, no split (tasks.md) |
| 2 | Keyword index with `minisearch` 7.2.0 (BM25+, incremental, boosts, prefix, fuzzy) | D3, Libraries |
| 3 | RRF in core, k 60, equal weights; parts merged into their best part first; rank-only scores 0..1 | D7 |
| 4 | Keyword index in memory only, built after the load by reading notes in scope, kept current by the runs; snippets read at query time; `partial` while building | D3, D4, D8, ADR 0008 |
| 5 | Keyword search on every device (F9), also with the model missing or the device toggle off; keyword-only answers say so; ADR 0008 supersedes that part of ADR 0007 decision 2 | D4, D5, ADR 0008 |
| 6 | `where` filters as the API sketch, before ranking; property filters only on returnable properties; unknown kinds `invalid-argument` | D9 |
| 7 | Text handling: lowercase, Unicode words, accents folded, no stemming, prefix on the last word, fuzzy (1 edit) from 5 letters, boosts 3/3/2/2/1; indexed properties keyword-indexed, no others | D2, D3 |
| 8 | Query embedded in the worker; the model loads on the first semantic query; no idle unload; VERIFY measures | D6 |
| 9 | Command "Latent: Search notes", a modal on desktop and phone calling the core service | D10 |
| 10 | Logging source `retrieval`: build at info, each query at debug, failure at warn; never query text, snippets or paths | D12 |
| 11 | `0.7.0` at ARCHIVE, beta `0.7.0-beta.N` at gate V, phone check, no proxy check, no new `data.json` setting | D13 |

## Decisions

Status: decisions marked **accepted pick** carry out the picks above. D1 to D13 answer the brief's open questions Q1 to Q9; PROPOSE drafted them and UPDATE-1 folded in the gate P findings and Christoph's answers to Q-A (a keyword pass first, D4) and Q-B (a hybrid search falls back to keyword when the model cannot load, D6). All are accepted by Christoph on 2026-12-07, hybrid-search gate P, "go UPDATE-1", 22:50:10Z. ADR 0008 is **Accepted** (same go).

### D1. Folders, ports and the service's shapes (Q1) — accepted by Christoph on 2026-12-07

| File | Holds |
|---|---|
| `src/core/retrieval/text.ts` | `foldTerm`, `tokenize`, `queryTerms` (D2) |
| `src/core/retrieval/keyword-index.ts` | `KeywordIndex` (implements `KeywordSink`, D3): one `MiniSearch` instance, the document table, `search` |
| `src/core/vault-index/keyword-sink.ts` | `KeywordSink`, the interface the run engine feeds (D4); in `vault-index` so `vault-index` imports nothing from `retrieval` |
| `src/core/retrieval/request.ts` | `SearchOptions`, `Filter`, `validateRequest` (D9, D11) |
| `src/core/retrieval/errors.ts` | `SearchError` (`code`, message), `SearchErrorCode`, `isSearchError(e)` (by `code`) |
| `src/core/retrieval/filters.ts` | `compileFilter(filter, returnable)` → a predicate over `NoteMeta` (D9) |
| `src/core/retrieval/vector-search.ts` | `rankVectors` (D7) |
| `src/core/retrieval/fusion.ts` | `bestPerSection`, `bestPerNote`, `fuse` (D7) |
| `src/core/retrieval/snippets.ts` | `locateAndSnip` (D8) |
| `src/core/retrieval/search.ts` | `SearchService`: `start()`, `search(query, options)` (D6, D11) |
| `src/ui/search/search-modal.ts`, `open-hit.ts` | the modal and opening a hit (D10) |
| `src/main.ts` | wiring (`KeywordIndex` into `VaultIndex`, `SearchService`), `searchService.start()` inside `onLayoutReady` before `indexSync.start()`, the command `search-notes` "Search notes" |

No new top-level folder, so no new lint block or architecture fixture. `minisearch` is imported only in `src/core/retrieval/keyword-index.ts` (a convention stated in AGENTS.md's new pitfall; no lint rule, since it is a pure library like `picomatch` in core).

**Ports used, none added:** `NoteReader` (`read`, `stamp`), `VaultNotes` (`facts`, `markdownPaths`), `IndexScope` (`decide`, `properties`), `Embedder` (`load`, `embed`), the store as `Pick<SectionStore, 'forEach' | 'counts'>`, `VaultIndex` as `Pick<VaultIndex, 'status'>`, `Log`, a clock.

**Request and response** (core types; L9 maps them to `api.v1` additively, finding F4):

```ts
type SearchMode = 'hybrid' | 'semantic' | 'keyword';
type SearchLevel = 'section' | 'note';
interface SearchOptions { limit?: number; level?: SearchLevel; mode?: SearchMode; where?: Filter; signal?: AbortSignal }
interface SearchResponse { results: SearchHit[]; partial: boolean; mode: SearchMode }   // mode: what ran
interface SearchHit { locator: Locator; title: string; snippet: string; score: number }
interface Locator {
  path: string;
  headings?: string[];            // absent at level 'note'; [] for the text before the first heading
  headingOrdinals?: number[];     // only when some heading is not the first of its name (ADR 0005, F4)
  lines?: [number, number];       // 0-based, inclusive; absent at level 'note'
}
type SearchErrorCode = 'not-ready' | 'invalid-argument' | 'aborted' | 'backend-failed' | 'internal';
```

`Locator` follows the API sketch (`path`, `headings`, `lines`) so L9 can pass it through; `headingOrdinals` is the additive field F4 asked for. The sketch's `Hit.link` (resolved link text) needs the metadata cache and is L9's adapter work; `Hit.meta` is out (proposal).

**Ready, not ready, partial:**
- `not-ready`: `search` before `start()` (called in `onLayoutReady`), and `mode: 'semantic'` when the meaning ranking cannot run (model missing, the vector store empty, or the saved index still loading: the meaning ranking never runs while `status.state === 'loading'`). `mode: 'semantic'` with a model that fails or failed to load ends with `backend-failed` (D6).
- `mode: 'hybrid'` when the meaning ranking cannot run (the cases above, or a model that fails or failed to load, D6) answers by keyword and reports `mode: 'keyword'`. The keyword ranking can always run once started.
- `partial` (D11): the keyword ranking ran and `status.keywordNotIndexed !== 0` (null, not counted yet, counts as partial); or the meaning ranking ran and `status.notIndexed !== 0`.
- At level `note` a hit's locator carries only `path`: no `headings`, no `headingOrdinals`, no `lines` (the spec: no heading path and no line range).

Rejected: a `ready` event the caller must wait for (the sketch's "not ready is an error, partial is a flag" covers it); answering `semantic` by keyword (a caller who asks for meaning must learn it did not get it).

### D2. Text handling (pick 7) — accepted pick; tokenizer details accepted by Christoph on 2026-12-07

- `foldTerm(word)`: `normalize('NFD')`, remove `\p{M}` (combining marks), `ß` → `ss`, lower-case. So `Qualitätsprüfung` → `qualitatsprufung`, `é` → `e`.
- `tokenize(text)`: split at every run of characters that are not letters, digits or combining marks (`/[^\p{L}\p{N}\p{M}]+/u`), so punctuation **and symbols** separate words in any script: `DQ-4711` → `dq`, `4711`; `snake_case` → `snake`, `case`. minisearch's default splits only at `\p{Z}\p{P}`, which keeps `a+b` or `x|y` together; the stricter split gives the same tokens for the query and the text. Empty tokens are dropped.
- Query: the same tokenizer and folding; duplicate terms removed; at most 32 terms (the rest ignored, counted in the debug line). Terms are combined with OR (BM25 rewards sections that hold more of them).
- **Prefix** only on the last query term, and only when it has 3 or more letters (a one- or two-letter prefix expands to most of the vocabulary). **Fuzzy** with at most one edit on terms of 5 or more letters (`fuzzy: (term) => term.length >= 5 ? 1 : false`; minisearch reads a number ≥ 1 as an absolute edit distance). No stemming: no stemmer fits German and English together, and the meaning ranking covers inflection.
- German `ä` folds to `a`, not `ae`: `Müller` and `Mueller` are one edit apart and meet through the fuzzy match (6 letters); `Mueller` vs `Muller` likewise.

### D3. Keyword documents and the keyword index (Q2) — accepted by Christoph on 2026-12-07

- **One document per section**, never per part: the keyword text of a section is short enough for BM25 and a hit points at a section anyway (ADR 0005). The preamble is a section with an empty heading path. A note with **no section** (only frontmatter, or empty after the cleanup) gets one document with an empty heading path and no text, so its title, aliases, tags and indexed properties still match; its hit has `headings: []` and `lines: [0, 0]`.
- **Fields and boosts:** `title` (file name without extension, 3), `aliases` (3), `headings` (the heading path's texts joined, 2), `tags` (tags without `#`, `/` as a word break so `project/alpha` gives `project` and `alpha`, 2), `properties` (`name value` of each property in "Indexed properties", values through `formatPropertyValue`, 1), `text` (1). The note's fields repeat in each of its section documents (a title match therefore lifts every section of that note equally; the text decides among them).
- **Text:** the section's blocks as `splitSections` gives them (comments and embeds removed, links as their display text, code kept), joined with line breaks. The same split as the vectors, so keyword and vector sections share one identity.
- **Ids:** minisearch gets an internal number per document (`idField: 'id'`); a side table maps it to `{ path, headings (with ordinals), lines }`, and per path the document ids, the stamp and the file name. Ids never leave `KeywordIndex`.
- **Changes:** `put(note, sections)` discards the path's old documents (`discard(id)`, no text needed) and adds the new ones; `remove(path)` discards; `move(from, to, sameName)` rewrites the side table's path when the file name is unchanged (no read, nothing re-tokenized), and otherwise discards the documents and forgets the stamp, so the note is read again by the sync that follows its rename event (its title changed). minisearch's `autoVacuum` (default: after 20 discards and 10 % dirt, in batches of 1,000 with 10 ms pauses) cleans up in the background.
- **Search:** `search(terms, { prefix, fuzzy, boost, combineWith: 'OR', filter })`, where `filter` maps the id to its path and asks the query's `allow(path)` (D7), so filtered-out notes never take a candidate slot. Returns the side-table entries in BM25+ order, up to the candidate count.
- **minisearch options:** `fields` as above, `storeFields: []` (nothing stored back), `tokenize` and `processTerm` from D2, `logger` routed to the `retrieval` log at warn (it logs only ids and its own messages), BM25+ defaults (`k` 1.2, `b` 0.7, `d` 0.5).

Rejected: one document per part (a long section would count several times and parts carry no identity of their own); per note (a hit must point at a section); the embedded text with its header as the keyword text (the header repeats title and tags in every part and is capped at 400 characters, so long property values would vanish); reusing minisearch's default tokenizer (symbols stay inside tokens).

### D4. Keeping the keyword index current (Q3) — accepted by Christoph on 2026-12-07

**Pick: the same runs feed a second sink beside the store; a run's embedding is switched on or off per run.** Rejected: a store wrapper that intercepts `removeNote`/`moveNote` (the keyword index holds notes the vector store lacks, with the model missing, so a wrapper that forwards only when the store had the note loses removals); a second engine for keywords (two engines would need their own scope checks, queue and stop rules, against ADR 0007 decision 4).

- **`KeywordSink`** (`src/core/vault-index/keyword-sink.ts`): `stampOf(path)`, `put(note: NoteContent, sections: readonly Section[])`, `remove(path)`, `move(from, to, sameName)`, `paths()`, `reconciled()` (called at the end of a reconcile that was not cancelled; the first call after a start logs the build, D12). `VaultIndexDeps` gains `keywords: KeywordSink`.
- **One removal helper:** every place that removes a note from the store (`applyChanges`, `removeGone`, `removeNotInScope`, `indexNote`, `onScopeChange`, `storeNote`'s missing case) goes through `dropNote(path)`, which removes it from both and returns whether the store had it; `removeGone` and `onScopeChange` walk the union of `store.paths()` and `keywords.paths()`. `applyChanges` moves in both (`keywords.move` whether or not the store had the note).
- **Reading:** `indexNote` decides the scope (unchanged), then computes `vectorStale` (`run.embed` and (`resplit` or the stored stamp differs)) and `keywordStale` (`keywords.stampOf(path)` differs from `reader.stamp(path)`). Neither: counted unchanged, not read. Otherwise the note is read **once**, split once (`StaleMetadata` and split errors as today), the scope is asked again and `keywords.put(note, sections)` runs; the vector part goes on only when `vectorStale` (the parts are composed from the same sections). `applyChanges` returns a path for reading when either stamp differs.
- **Keyword pass first** (Q-A, accepted by Christoph on 2026-12-07): a run with `embed: true` that finds notes in scope whose keyword stamp differs first walks those notes in a **keyword pass** (scope, read, split, second scope check, `keywords.put`; nothing composed or embedded), then does the embedding pass as above, which reads again (`cachedRead`) only the notes whose vectors are stale and asks the scope as today; a note already put in the keyword pass is not put again unless its stamp changed in between. Neither pass has a scope rule of its own. So after a start the keyword index is complete in seconds whatever the embedding does (first build, rebuild after Delete, model or chunker change), and `partial` ends with the keyword pass. A run with `embed: false` is one pass. A cancel or pause stops either pass as today.
- **`run.embed`:** a hand build (`reason: 'user'`) still needs the model and is refused without it (spec unchanged). A run that started on its own gets `embed` from `IndexSync` (D5); `execute()` no longer refuses it when the model is missing but runs it with `embed: false`. With `embed: false` nothing is composed, queued, embedded or stored in the vector store, the model is never loaded, and `noticeIfFirstBuild` does nothing (spec "Automatic runs open no notice"). A keyword-only reconcile settles to `ready` or `idle` by what the store holds (today a finished reconcile always settles to `ready`).
- **Status:** `IndexStatus` gains `keywordNotIndexed: number | null` (notes in scope the keyword index lacks), counted in the same pass as `notIndexed` (`countNotIndexed` becomes one loop for both), set to null at load start. The search reads it for `partial` (D1). The status line shows no keyword count (D13).
- **Joining:** a requested reconcile joins a running reconcile only when the running one embeds or embedding was not asked for; otherwise it is queued, and the queued reconcile embeds when any request for it did.
- **Delete** clears the store and leaves the keyword index (spec MODIFIED): it is not on the device, and rebuilding it needs every note read again.
- **Load:** the keyword index starts empty; the store's load reads no note (unchanged). The first reconcile after the load (reason `load`) reads every note in scope once, for the keyword index, whatever its vector stamps say (in its keyword pass when it embeds); it embeds only notes whose vector stamp also differs. This is the spec's MODIFIED "An unchanged note is not read again" (unless the keyword index lacks it) and "A reconcile catches what events missed".
- Privacy as before: a note is read only after the scope said yes and never while `pending`; `put` happens only after the second scope check; a note that left scope is dropped from both.

### D5. What starts on its own, and ADR 0008 (pick 5, Q3, Q9) — accepted by Christoph on 2026-12-07

`IndexSync` splits `allowed()` into `readAllowed()` (not paused) and `embedAllowed()` (device on, not paused, model present).

- **Starts:** `startOnItsOwn(reason)` starts when `readAllowed()`, with `embed: embedAllowed()`. Reasons as today, plus `device-off` (a keyword-only reconcile after the toggle is switched off; it reads only notes whose keyword stamp differs, usually none). `model-ready` and `device-on` start a reconcile that embeds.
- **Syncs:** a due batch is applied (unchanged) and its reads are synced when `readAllowed()`, with `embed: embedAllowed()`.
- **The 30-minute reconcile** runs while `readAllowed()`, with `embed: embedAllowed()` at each tick.
- **Off and pause:** switching the toggle off stops a running automatic run (`by: 'device-off'`, unchanged) and then starts the `device-off` keyword reconcile; pause stops every run and every read until Resume or a restart (unchanged: "while paused, no note is read").
- **ADR 0008 "Keyword search follows the vault on every device"** (`docs/adr/0008-keyword-search-follows-the-vault-on-every-device.md`, **Accepted** by Christoph on 2026-12-07 at gate P): (1) the keyword index follows the vault on every device, model or not, toggle on or off; "Index on this device" decides whether notes are **embedded** on their own, which supersedes the first sentence of ADR 0007 decision 2 ("decides whether runs start on their own"); a pause still stops all reads; (2) the keyword index lives in memory only and is rebuilt after each start by reading the notes in scope, never stored (ADR 0006 unchanged). ADR 0007's other decisions stay. ADR 0007's text is not edited now; ARCHIVE adds "partly superseded by 0008" to 0007's status line (task 5.2).

Both rules go into one ADR because they are one trade: following the vault on a phone without the model is affordable only because nothing is embedded or stored, and both constrain L9 (status and `partial` at start), L11 and any later change that wants to store or drop the keyword index.

### D6. The model at query time (pick 8, F12) — accepted pick; details accepted by Christoph on 2026-12-07

- `SearchService` calls `embedder.load(entry)` before the first meaning ranking of a session (the host answers `alreadyLoaded` when a run loaded it first). Then `embed([query], { maxTokens: entry.maxTokens })`; the model takes no query prefix (catalog). The vector is unit length, so the score is a dot product.
- The worker host is one queue: a query asked during a run waits for the batch in flight (up to about 2 s on desktop with 16 texts; longer on a phone). Accepted for now; VERIFY measures it (finding F16).
- **A failed `load` or `embed`** (Q-B, accepted by Christoph on 2026-12-07): in the default mode the search answers by keyword and reports `mode: 'keyword'`, logged at warn as `Search failed` (`backend-failed`, `modeAsked: 'hybrid'`, D12); `mode: 'semantic'` ends with `backend-failed`. After a failed `load` the service marks the model **unusable** (`modelFailed`) and does not call `load` again until the model files change (`modelChanged()`, called from `main.ts` where the model's removal, download or import is already reported, the same place that starts the `model-ready` reconcile) or Obsidian restarts; until then the meaning ranking counts as unable to run (hybrid → keyword without waiting for a load, semantic → `backend-failed`). A failed `embed` with a loaded model is not remembered: the next query tries again. The model stays loaded; no idle unload in this change.

### D7. Ranking, candidates and fusion (picks 3, 6; Q4) — accepted pick; candidate count accepted by Christoph on 2026-12-07

- **Allowed notes:** per query, `allow(path)` = `scope.decide(path).inScope` and the compiled filter on `NoteMeta`, cached per path for that query. Both rankings ask it, so the filter acts before ranking and `limit` counts only matching hits.
- **Vector ranking:** one synchronous pass over `store.forEach`: skip sections whose note is not allowed, dot product with the query vector, keep the best part per section (key: path plus heading texts and ordinals), then sort and take the candidates. Synchronous, so a run cannot change the store in the middle. About 1,000 sections in the dev vault; 40,000 sections at 384 dimensions is about 15 million multiply-adds (tens of milliseconds on a phone).
- **Candidates per ranking:** `max(limit × 5, 50)` after parts are merged (more than `limit`, so a hit missing from one ranking can still rise through the other; bounded so snippets and fusion stay cheap).
- **Level `note`:** each ranking is reduced to its best section per note before fusion.
- **Fusion:** `rrf(hit) = Σ over the rankings that ran of 1 / (60 + rank)`, rank from 1; a ranking that did not hold the hit adds nothing. **Score** = `rrf / (n / 61)`, `n` the number of rankings that ran, so a hit first in every ranking scores 1 and every score is in (0, 1]. A one-ranking search gets the same formula with `n` = 1. Ties break by path, then heading path, so a response is deterministic (the spec promises no order).
- **Filling:** hits are taken from the fused list in order until `limit` hits survived D8's checks; a dropped hit (gone, out of scope now) makes room for the next.

Rejected: a weighted sum of normalized scores (needs tuning per vault, pick 3); merging parts after fusion (one section would take several fusion ranks).

### D8. Snippets and the current note (Q5) — accepted by Christoph on 2026-12-07

- For each fused hit in order: `scope.decide(path)` again (finding F13; a hit that is now out or `pending` is dropped, not read), then `reader.read(path)`: `missing` → dropped; `no-metadata` or a read error → kept with an empty snippet and its indexed lines (counted in the debug line).
- The section is found in `splitSections(note)` by its heading texts and ordinals. Found: `lines` are its current lines; the snippet comes from its blocks. Not found (heading renamed or removed since indexing), or the split throws `StaleMetadata`: the snippet comes from the note's first section and `lines` stay as indexed. Not flagged: `stale` belongs to `readSection` (L7b).
- **Window:** the section's cleaned text with whitespace collapsed and Markdown markers dropped (`#`, `>`, list markers at a line's start; `**`, `__`, `~~`, `==`, backticks). The first word whose folded form equals a query term, or starts with the prefix term, starts the window 60 characters earlier (moved to a word start); else the window starts at the section's start. About 200 characters, cut at a word end, `…` where text was cut.
- Snippets are made only for the hits returned (at most 100 reads, through `cachedRead`).
- At level `note` the snippet comes from the note's best section, and the locator carries only `path`.

### D9. Filters (pick 6, Q6) — accepted pick; value types accepted by Christoph on 2026-12-07

- **Where values come from:** at query time, from the metadata cache and the file, never from the stored index: `VaultNotes.facts(path)` (tags with `#`, frontmatter) and `NoteReader.stamp(path).mtime`. A note without metadata matches no filter that needs it (`tag`, `property`).
- **`tag`:** lower-case, `#` stripped from both sides; matches when the note has the tag or a tag below it (`project` matches `project` and `project/alpha`, not `projects`).
- **`folder`:** a vault path prefix at a folder boundary, case-sensitive as the scope's `folder` rule; leading and trailing `/` ignored; an empty folder is `invalid-argument`.
- **`property`:** the name compared case-insensitively with the frontmatter's keys, and refused unless `scope.isReturnable(name)` (anywhere in the tree, checked at validation before any note is looked at). **Types come from the value itself**: a YAML number, boolean, string or list of them. `exists`: the key has a value that is not null, not `''`, not `[]`. `eq`/`ne`: same type only (no coercion), strings trimmed and case-insensitive; a list `eq` a value when it holds it (as the scope's `property` rule); `ne` needs the property to exist. `contains`: a string holds the value as a substring (case-insensitive); a list holds an element equal to it. `lt`/`lte`/`gt`/`gte`: numbers with a number, or ISO dates (`YYYY-MM-DD`, optionally with a time) with an ISO date string, compared as times; anything else does not match.
- **`modified`:** `after` and/or `before` (at least one), ISO date-times; a date that does not parse is `invalid-argument`.
- **`all`, `any`, `not`:** `all: []` matches every note, `any: []` none. At most 8 levels deep and 64 filters in all, else `invalid-argument`.
- Rejected: `app.metadataTypeManager` for the declared property types (undocumented; core cannot reach it; a later change can add it through a port if declared types differ from values in practice, finding F17).

### D10. The search modal (pick 9, Q7) — accepted by Christoph on 2026-12-07

- `SearchModal extends SuggestModal<SearchHit>` (keyboard navigation and the phone layout come with it), placeholder "Search notes by meaning and keywords", `limit` 20.
- **Typing:** `getSuggestions(query)` waits 250 ms after the last keystroke, aborts the previous search (`AbortController`), and every pending call resolves with the newest query's hits, so a slower older answer never replaces a newer one. An empty query shows nothing and runs no search.
- **Shown per hit:** the title, the heading path joined with ` › `, the snippet. A line above the list says "Keyword search only." when `mode` is `keyword` although `hybrid` was asked (with the reason when the service or the status knows it: "The embedding model is not on this device.", "The embedding model could not be loaded." (the service's `modelFailed`, D6) or "The index holds no vectors yet."), and "Partial: some notes are not indexed yet." when `partial`. Empty: "No matching notes." `not-ready`: "The index is starting. Try again in a moment." `invalid-argument` for length: "The query is too long (1,000 characters at most)." Other errors: "Search failed. The log has the details."
- **Opening** (`open-hit.ts`): `workspace.getLeaf(false).openFile(file, { eState: { line } })` with the hit's first line (the section's current line, D8). `eState` is a documented field of `OpenViewState`; the key `line` is the one Obsidian's Markdown view reads to scroll to a line (not documented by name), so it lives only in this file, with a re-check after Obsidian updates (AGENTS.md) and the manual checks on desktop and phone. It works for duplicate headings, where a `Note#Heading` link would open the first heading of that name.
- **After L10:** the modal stays as a quick-search command (no view needed); L10 decides whether it then calls the public API like the query view. It calls the core service directly now because `api.v1` does not exist yet.

### D11. Validation and errors (Q1) — accepted by Christoph on 2026-12-07

`validateRequest` runs before anything is read: the query is a string, not empty after trimming, at most 1,000 characters; `limit` an integer 1 to 100 (default 10); `level` and `mode` from their lists; `where` as D9 (each object exactly one kind, known kinds only, values of the right type, property names returnable). Any other key in `options` is ignored (the sketch's options grow additively). Errors carry a fixed English message without the caller's values. The `signal` is checked before the keyword ranking, after the embed and before each snippet read; aborted → `aborted`. Anything unexpected → `internal`, logged at warn with its kind (never the message, which might quote text).

### D12. Log points (pick 10) — accepted pick; texts accepted by Christoph on 2026-12-07

Source `retrieval` (core, `logger.forSource('retrieval')` wired in `main.ts`):

| Level | Text | Details |
|---|---|---|
| info | `Keyword index built` | `notes`, `sections`, `ms` (from `start()` to the first `reconciled()`), once per start |
| debug | `Search` | `modeAsked`, `mode`, `level`, `limit`, `filters` (kinds used, e.g. `['tag', 'property']`), `terms` (count), `keywordHits`, `vectorHits`, `fused`, `returned`, `dropped`, `partial`, `modelLoaded` (loaded by this query), `ms: { keyword, embed, vector, fuse, snippets, total }` |
| debug | `Search refused` | `code` (`not-ready`, `invalid-argument`, `aborted`), `modeAsked` |
| warn | `Search failed` | `code` (`backend-failed`, `internal`), `modeAsked`, `kind` (the error's name); also once for a hybrid search that fell back to keyword because the model failed to load or embed (`backend-failed`, `modeAsked: 'hybrid'`); later searches answered by keyword while the model is unusable log only their debug `Search` line |
| warn | `Keyword index: <minisearch message>` | minisearch's own warnings (ids only) |

Never the query, a term, a snippet, note text, a heading, a filter value, a property name or a path, at any level; the redaction guard for `query`/`snippet` is a backstop. `vault-index` lines: `Index build started` and `Index build finished` gain `embed` (boolean); the reasons at info gain `device-off`; a run that changed nothing in the saved index (no note embedded, removed or moved) ends at debug like any automatic run that changed nothing. Keyword puts alone do not count as a change: since every start reconcile puts every note into the keyword index, counting them would put every start's end at info; the keyword pass is logged once by `retrieval`'s `Keyword index built` (spec MODIFIED "The index logs its automatic runs"). `embedding-model` lines unchanged.

Refusals log at debug, not warn: a caller's invalid filter or an early query is not a failure of Latent.

### D13. Status texts and the toggle's description — accepted by Christoph on 2026-12-07

`status-message.ts`: the model-missing sentence becomes "Semantic search is not available on this device until the embedding model is downloaded or imported. Keyword search works."; the device-off sentence becomes "Semantic search is not kept up to date on this device; keyword search is." The toggle's description in `vault-index-group.ts`: "Embeds new and changed notes on its own on this device. Off on phones by default. Keyword search follows the vault either way, and Build index works either way." No keyword count in the status line (the modal shows `partial`).

### D14. Version and beta (pick 11) — accepted pick

The gate V step cuts the BRAT beta `0.7.0-beta.N` from `feat/hybrid-search` (runbook 3a, before any bump) for the phone check; ARCHIVE ticks its task, adds "partly superseded by 0008" to ADR 0007's status (0008 was accepted at gate P), and bumps `package.json`, `package-lock.json`, `manifest.json` to `0.7.0` and adds `"0.7.0": "1.15.1"` to `versions.json` as the last commit before the draft PR. No new `data.json` setting, no migration.

## Libraries

| Need | Choice | Why / why not |
|---|---|---|
| Keyword index (BM25) | **`minisearch` 7.2.0** (exact, runtime) — chosen | MIT, no dependencies; BM25+; `add`/`discard`/`replace` one document at a time with background vacuum; field boosts, prefix and fuzzy per term, a `filter` before results are cut; custom `tokenize`/`processTerm`; ESM and CJS builds; about 18 KB minified, 6 KB gzipped (esbuild of `dist/es/index.js`); only standard JavaScript (`Map`, a `u`-flag regular expression with `\p{…}`, `setTimeout` for vacuum), no Node or DOM API, so it loads on a phone. Its MIT notice goes into `build.js`'s banner (no link, so bundle check 6 is unchanged) |
| | Orama 3.1 — rejected | Its own vector store and hybrid search duplicate ours; larger |
| | FlexSearch 0.8 — rejected | No BM25 ranking; a large package |
| | lunr 2.3.9 — rejected | No release since 2020; immutable index rebuilt after every edit |
| | wink-bm25-text-search 3.1.2 — rejected | Rebuild after adds; pulls an English NLP model |
| | Own BM25 — rejected | Prefix and fuzzy matching would have to be written too |
| | Obsidian `prepareFuzzySearch` / `prepareSimpleSearch` — rejected | Match one string, no ranking over a corpus; core cannot import `obsidian` |
| Vector search | **none: a flat pass over the `Float32Array`** — chosen (as `docs/architecture.md` proposed) | Fast enough for tens of thousands of sections; no WASM index in v1 |
| Fusion | **none: RRF in core** — chosen | A few lines; npm `rrf` packages are tiny and unmaintained; a weighted sum needs tuning per vault |
| Accent folding | **`String.prototype.normalize`** — chosen | Built in on every platform; no `diacritics` package needed |

## Platform differences

- The same search, keyword index and modal on desktop (Windows, macOS, Linux) and mobile (iOS, Android). The phone runs keyword search from the first start, also with "Index on this device" off (its default) and no model; the meaning ranking needs the model and vectors on that device.
- The phone embeds a query on one WebAssembly thread (iOS); the first semantic query also loads the model (seconds). VERIFY measures desktop, Christoph the phone (D6).
- Every start reads every note in scope once for the keyword index (D4): on a phone with a large vault that is a background read after start; `partial` covers it, and the phone check notes its time.
- `\p{…}` regular expressions and `normalize('NFD')` exist in every Obsidian runtime (Electron, iOS WebKit, Android WebView).

## Risks / Trade-offs

- [Each start reads every note in scope again, also with an unchanged index (today 2 ms, then no read)] → `cachedRead` and no embedding; VERIFY records the time on the dev vault (219 notes) and the phone check on the phone; storing the keyword index was rejected (pick 4). Finding F15 if a big vault suffers.
- [A query waits behind an embedding batch in the one worker queue] → seconds at most on desktop; measured in VERIFY; a priority lane for queries is later work (F16).
- [Keyword index memory on a large vault] → minisearch holds terms, not text; VERIFY records memory before and after on desktop.
- [Title, aliases and tags repeat in every section document, so a title match lifts all sections of a note] → at level `section` the text and the meaning ranking separate them; at level `note` they collapse into one hit.
- [A query run during the start's keyword pass misses notes] → `partial: true` (D1); the modal says so. The keyword pass runs before any embedding (D4), so this lasts seconds, also during a first build.
- [The keyword pass reads the notes it puts, and the embedding pass reads the stale ones again] → a second `cachedRead` of those notes only in a run that embeds and finds notes the keyword index lacks (after a start, a first build, a rebuild); VERIFY records the start reconcile's time.
- [A model that cannot load on a phone] → after one failed load the default search answers by keyword without retrying (D6) until the model files change or Obsidian restarts; the modal names the reason.
- [A note's metadata (`facts`) changes between ranking and snippet] → the scope is decided again before the snippet; filters use the metadata as of the query's start.
- [The `eState.line` key is not documented] → one file, a manual check on desktop and phone, re-check after Obsidian updates.
- [More moving parts in `VaultIndex`'s run engine (a second sink, `embed` per run)] → the removal helper puts every removal through one place; each MODIFIED scenario has a test; the existing vault-index tests stay green.

## Migration Plan

None for settings (`SETTINGS_VERSION` stays 1). An index saved by `0.6.x` loads unchanged (no format, chunker or fingerprint change); the first start reads each note in scope once for the keyword index. Rollback to `0.6.x` ignores the keyword index (it was never stored).

## Evidence

**Facts the BRIEF task gave, re-checked at PROPOSE (2026-12-07):**

| Brief fact | Checked | Holds |
|---|---|---|
| `origin/main` at `9995490` (PR 16, `0.6.1`) on `87fda99` (PR 15) | `git fetch`, `git rev-parse origin/main`, `git log` | yes; local `main` was at `d499f3a` and was fast-forwarded to `9995490`; `feat/hybrid-search` cut there; the checkout was on `docs/vault-index-purpose`, clean |
| No `retrieval` spec; five specs | `ls openspec/specs` | yes |
| No `feat/hybrid-search`, no open PR | `git branch -a`, `gh pr list` | yes |
| `SectionStore` holds `path`, `headings`, `part`, `lines`, `hash` and a row in one `Float32Array`; no text stored | `store.ts`, `persisted.ts` | yes |
| `NoteReader.read` returns `text`, `headings`, `blocks`, `frontmatter`, `stamp` through `cachedRead`, after the scope said yes | `note-reader.ts` (port and adapter), `vault-index.ts` | yes |
| `Embedder` `load`, `embed`, `dispose`; unit vectors; lazy load in a run, stays loaded | `embedder.ts`, `vault-index.ts` `ensureModel`, worker host | yes; also: the host runs one request at a time (D6) |
| `IndexStatus` fields | `status.ts` | yes |
| `IndexScope.properties()` `indexed`/`returnable` lower-cased; `isReturnable` | `scope.ts` | yes |
| Library versions | `npm pack minisearch@7.2.0` (2026-12-07): 7.2.0, MIT, `dependencies: {}`, `exports` with `import` (`dist/es/index.js`) and `require` (`dist/cjs/index.cjs`), types `dist/es/index.d.ts`; 78 KB unminified ESM, 18,118 bytes minified, 6,091 gzipped; no `require(`, `process`, `Buffer`, `window` or `Intl` in the source; default tokenizer `/[\n\r\p{Z}\p{P}]+/u`; defaults `fuzzy` weight 0.45, `prefix` 0.375, `maxFuzzy` 6, `autoVacuum` on (`minDirtCount` 20, `minDirtFactor` 0.1); the default `logger` calls `console` | the other libraries' versions were not re-queried (the picks rest on their designs, unchanged) |
| Dev vault 219 notes, 866 sections, 1.3 MB vectors, a `Latent DE/` folder | index-sync VERIFY-1 (tasks.md 6.1) | taken from there; not re-measured (no code and no dev instance in PROPOSE) |

**Also found:** `vault-index` reconcile skips unchanged notes without reading them, so the keyword index cannot be filled by today's runs alone: hence the keyword stamp and the read at the first start reconcile (D4). `SuggestModal.getSuggestions` may return a Promise (`obsidian.d.ts` 1.16.0). `OpenViewState.eState` is `Record<string, unknown>` (documented field, undocumented key `line`). `tests/bundle.test.cjs` check 6 allows only the rotating-file-stream licence link besides the catalog's addresses (D1, Libraries). No `browser_evaluate` or measurement was made in PROPOSE.

### Requirement → test

| Requirement | Test (`tests/`) |
|---|---|
| (retrieval) Search combines meaning and keywords | `retrieval-search.test.cjs` with `tests/fixtures/retrieval/` (German and English notes) and a fake embedder that returns fixed vectors per text: an exact code found by keyword only, a paraphrase by meaning only, a section found by both first; `mode` `hybrid` |
| A search can use one ranking only | same: `keyword` (embedder `load` and `embed` never called), `semantic` |
| Search works without the model | same: model missing / empty store / saved index loading → `mode` `keyword`; `semantic` → `not-ready`; no download port touched; a `load` that rejects: two hybrid searches answer by keyword with `mode` `keyword` and `load` called once, `semantic` → `backend-failed`, `modelChanged()` allows one new `load` |
| Keyword matching ignores case and accents and tolerates small typos | `retrieval-text.test.cjs` (`foldTerm`, `tokenize`, `ß`, symbols, scripts); `retrieval-keyword-index.test.cjs` (accents, prefix ≥ 3, fuzzy ≥ 5, a 3-letter typo not matched) |
| Keyword matches in titles, aliases, headings and tags weigh more | `retrieval-keyword-index.test.cjs` (title above text; property not in "Indexed properties" not searchable) |
| A long section is one hit | `retrieval-fusion.test.cjs` (`bestPerSection`); `retrieval-search.test.cjs` (a three-part section once) |
| Search can return notes instead of sections | `retrieval-fusion.test.cjs` (`bestPerNote`); `retrieval-search.test.cjs` (locator with `path` only: no headings, no ordinals, no lines) |
| A search returns at most the asked number of hits | `retrieval-search.test.cjs` (default 10 of 40) |
| Scores rank within one response | `retrieval-fusion.test.cjs` (scores in (0, 1], first-in-both = 1, non-increasing, deterministic ties) |
| Filters apply before ranking | `retrieval-search.test.cjs` (limit 3 with a tag filter returns 3 matching) |
| Filters by tag, folder, property and modification time | `retrieval-filters.test.cjs` (each kind and operator, nested tags, value types, ISO dates, `all`/`any`/`not`, empty lists) |
| A property filter needs a returnable property | `retrieval-request.test.cjs` (anywhere in the tree → `invalid-argument`, nothing read) |
| An invalid request is refused | `retrieval-request.test.cjs` (empty, 1,001 characters, limit 0/101/2.5, unknown level/mode/kind, two kinds, bad date, depth and size caps) |
| Excluded or undecided notes are never returned | `retrieval-search.test.cjs`: a scope change between indexing and query (not returned, not read); a `pending` note kept in the store (not returned) |
| Results never carry internals | `retrieval-search.test.cjs`: no keys beyond the allowed ones on each hit and locator, at both levels; no part, id, vector or model field; `headingOrdinals` only for an ordinal > 1 |
| Each hit carries a snippet from the current note; A hit points at the note as it is now | `retrieval-snippets.test.cjs` (window around a match, start fallback, Markdown cleaned, ~200 characters, lines moved, heading renamed → note start and indexed lines, missing note dropped and the next hit fills) |
| An incomplete answer is flagged as partial | `retrieval-search.test.cjs` (keyword index part-way, `keywordNotIndexed` null, `notIndexed` > 0 with semantic; complete → false) |
| A search before the index has started is not ready | `retrieval-search.test.cjs` (before `start()`) |
| The model loads on the first query by meaning | `retrieval-search.test.cjs` (counting embedder: no `load` at start, one `load` over two hybrid queries; none for keyword) |
| A search can be stopped | `retrieval-search.test.cjs` (abort during embed → `aborted`) |
| A failed search has a stable code | `retrieval-search.test.cjs` (`load` or `embed` rejects with `semantic` → `backend-failed`, with `hybrid` → keyword and one warn `Search failed`; unexpected throw → `internal`; `isSearchError` by code) |
| The search modal finds and opens notes | `search-modal.test.cjs` over the obsidian stub (`SuggestModal`, debounce with fake timers, newest answer wins, the mode and partial line with each reason including the failed load, error texts, `openFile` with `eState.line`); `plugin-load.test.cjs` (command `search-notes` registered) |
| Search logs counts and times; Search logs never carry the query | `retrieval-search.test.cjs` and `retrieval-keyword-index.test.cjs` with the recording log (each D12 line: source, level, text, details; a query with private words and a folder filter → none of them, no path, at debug) |
| (vault-index) A keyword index follows the vault on every device; MODIFIED "The index follows vault changes", "Indexing on this device can be switched off", "The index starts on its own when it can", "A build needs the downloaded model" | `vault-index-keywords.test.cjs` (new; recording `KeywordSink`): start reconcile reads every note once, embeds none with unchanged vectors; with an empty store and `embed: true` every note is put into the sink before the first `embed` call (keyword pass first); edit, delete, rename (same name: no read; new name: read), folder move, scope change, `pending` never read; `index-sync.test.cjs`: device off and model missing → keyword-only runs (`embed: false`, `load` never called), the `device-off` reason, pause reads nothing, joining rule |
| The keyword index is never stored on the device | `vault-index-persist.test.cjs` (saved records unchanged by a keyword put; `fake-indexeddb` holds no keyword data or text; no vault or plugin-folder write by the sink) |
| MODIFIED "An unchanged note is not read again" | `vault-index-keywords.test.cjs` (a note the sink lacks or holds with an older stamp is read once after a start, then not again; a second build in the same session reads nothing) |
| MODIFIED "A reconcile catches what events missed" | `index-sync.test.cjs` (the 30-minute timer armed with the device off or the model missing, with `embed: false`; stopped while paused and at unload); `vault-index-keywords.test.cjs` (start reconcile after one note changed: every note read once, only that note embedded, `load` only for it) |
| MODIFIED "The index logs its automatic runs" | `index-sync.test.cjs` with the recording log (reason `device-off` at info; a start reconcile that only put notes into the keyword index ends at debug; a reconcile that embedded, removed or moved ends at info; no path) |
| MODIFIED "A build runs on the user's action or on its own", "Automatic runs open no notice" | `vault-index-sync.test.cjs` (device off at load: reads for keywords, no embed); `vault-index-notice.test.cjs` (a keyword-only run into an empty index opens no notice) |
| MODIFIED "The index can be deleted on this device" | `vault-index-persist.test.cjs` (Delete leaves the keyword sink untouched) |
| MODIFIED "Without the model…", "The status shows when the index is paused or not kept up to date" | `vault-index-status-message.test.cjs` (the two new sentences); `vault-index-group.test.cjs` (toggle description) |

## Findings for later changes

No new known gap; each item names where it belongs.

- **F4 (L9, extended):** `Locator.headingOrdinals`, `SearchResponse.mode` and `IndexStatus.keywordNotIndexed` need a mapping in `api.v1` (additive), with the earlier `idle`, `loading`, `modelMissing`, `paused`, `deviceOff`, `running`.
- **F12 (closed here for desktop; phone open):** no idle unload; reopen only if the phone check shows memory pressure (pick 8).
- **F13 (closed here for search; L7b, L9, MCP, query view carry it):** every surface re-asks the scope per result.
- **F15 (later, if a big vault suffers):** the keyword pass at every start reads every note; measure on a vault of thousands of notes before considering a stored keyword index (would need a new ADR next to 0006 and 0008).
- **F16 (later, if VERIFY or the phone shows it):** queries wait behind an embedding batch in the worker's one queue; a priority lane for query embeds.
- **F17 (later):** property types from the value, not from Obsidian's declared types (`metadataTypeManager`, undocumented); revisit if declared types differ from YAML values in practice (for example dates written as text).
- **F18 (L10):** the query view decides whether the "Search notes" modal then calls the public API too.
- **S1, F10 (later, carried):** whole-bucket rewrites; orphaned `latent-index-*` databases.
