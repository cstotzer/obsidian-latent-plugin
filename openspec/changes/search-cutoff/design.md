# Design: search-cutoff

## Context

Latent L17a (issue kinetic-changes #79). `search` and `related` fill up to `limit` for any query. Three causes in `src/core/retrieval/`: `rankVectors` (`vector-search.ts`) keeps the top `candidateCount(limit)` sections however low their cosine and returns them **without** the cosine; `queryTerms` (`text.ts`) keeps stop words and minisearch combines them with `OR` (plus prefix and one-edit fuzzy matching); and `fuse` (`fusion.ts`) turns both rankings into reciprocal rank fusion divided by what first place would get, so the top hit always scores near `1.0`. A cutoff on today's `score` is impossible: the information is gone before it. The cutoff has to sit on the raw cosine (meaning) and on term coverage (keywords), before fusion.

Facts checked on 2026-12-10 at `1e53f10` (all facts the brief lists still hold): `origin/main` at `1e53f10` (PR 27, `0.15.0`, API `1.0.0`); no `feat/search-cutoff` before this change, no open PR, no `0.16.0*` tag. `ModelEntry` has `id`, `label`, `revision`, `dtype`, `dimensions`, `maxTokens`, `pooling`, `normalize`, `queryPrefix`, `passagePrefix`, `files` and no relevance field. `queryTerms(query)` returns `{ terms, dropped }` (unique folded terms, at most 32), no stop words anywhere. `rankVectors(store, query, allow, candidates, skip?)` returns `RankedSection[]` without scores; `related.ts` calls it for all three target kinds and then `fuse([ranking], level)`; `links.ts` calls `queryTerms` and `rankVectors` to order neighbours (its query never drops one). `search.ts` logs one debug line `Search`, `related.ts` one `Related`, both source `retrieval`. `SETTINGS_VERSION` is `1`; the groups are "Embedding model" (100), "Index scope" (200), "Index" (300), "Search scopes" (400), "Diagnostics" (900); no "Search" group. `mapResponse` / `mapHit` in `src/api/mapping.ts` copy fields by name, so a new core field does not reach `api.v1`. The dialogs show "No matching notes." (search) and "No related notes found." (related) for an empty answer. npm `stopword` is `3.1.5` (MIT, published 2025-06-13), not a dependency; `minisearch` `7.2.0`. Also found: `stopword`'s package has no `sideEffects` field, but its `browser`/`module` entry is plain ES modules with one file per language (`export const eng = [...]`), so esbuild drops the unused lists; the union of the five lists is 1,159 words, and the German list holds some content words (`zeit`, `jahr`, `menschen`, `beispiel`, `startseite`, `schlecht`; finding F4).

## Goals / Non-Goals

**Goals:** `search` and `related` can answer `[]`; an off-topic query returns nothing by meaning and almost nothing by keywords; an answerable query keeps its right first hit; thresholds per model in the catalog; one four-step setting; calibrated numbers; counts in the existing debug lines; no API change.

**Non-Goals:** any `api.v1` change (`relevance` option, `match`, `cut`, `supports('relevance')`: L17b); the query view's empty state (L17b); `links` (its query only orders); a raw-number setting; z-score or jump detection; a cross-encoder; the stored keyword index, the chunker, `CHUNKER_VERSION`, `FORMAT_VERSION`; notes exempt from indexing by a property; L11, L16.

## Accepted picks (Christoph, 2026-12-09)

From the PM draft "search can answer no match" (status line: "accepted by Christoph 2026-12-09 (all picks as recommended)"; issue #79: "Decided: picks 1, 2, 5, 6, 7, 8 as recommended"), quoted in the runs file's picks row. The runs file and the brief agree; no pick differs.

| # | Pick | Christoph's answer |
| --- | --- | --- |
| 1 | Per-model preset `ModelEntry.relevance { floor, weakBand, drop, relatedDrop }` plus a four-step setting "Result cutoff" Off / Loose / Normal / Strict, no raw number | accepted (declined: a fixed preset with no setting; a raw number) |
| 2 | On by default at `Normal` | accepted (declined: off by default) |
| 3 | Expose a band (`match`) and a `cut` count, not the raw cosine | L17b; here core computes both and keeps them inside |
| 4 | A per-call `relevance` option in the API and the MCP tools | L17b |
| 5 | `related`: a note or section target gets the relative drop only; free text gets the floor too | accepted (declined: a separate measured floor for note targets) |
| 6 | Stop words through `stopword`: English, German, French, Italian, Spanish; query side only | accepted (declined: a hand list in core) |
| 7 | Calibrate in the change: about 100 queries, English and German, opt-in script | accepted (declined: ship the draft's 0.80 / 0.02 / 0.07) |
| 8 | Two changes: L17a core (this), L17b API, between L10 and L11 | accepted |

Routine, kept as in the draft (not put to him): logging under `retrieval` in the existing `Search` and `Related` lines (counts, bands, `topSimilarity` rounded; never a query, term, stop word, path or per-hit score); the setting through the settings store like every other; `public-api` untouched until L17b; no migration.

## Decisions (accepted by Christoph on 2026-12-10)

At gate P Christoph asked to be guided through the important questions only ("Guide me through the important questions only, one-by-one. list options and your picks", cmsg_01JFeYtwwdns7gBVg3jASaW5Ci9GgpQGeLm7shFGFWUCUf) and answered "a", the pick below, to each of five. The other questions were presented as routine, kept as proposed, and he raised nothing on them.

### Q1. The rule's home and shape (accepted by Christoph on 2026-12-10)

Routine for its shape and order of steps, kept as proposed, accepted at gate P (cmsg_01JFeYtwwdns7gBVg3jASaW52XM76cWAPjP99A33PYcvcU). The `links` part: Christoph's question 3 of 5, "Should `links` get the cutoff?", answer "a": no, `links` unchanged, not cut (F3 stays a later fix) (cmsg_01JFeYtwwdns7gBVg3jASaW5HjNW67jXQs5PsiMwv6nzbq).

- **One module, `src/core/retrieval/relevance.ts`**, pure and synchronous, no `obsidian`, no library: `thresholdsFor(preset, level)` (Q2), `cutMeaning(scored, thresholds, { floor: boolean, drop: number, confirmed })`, `cutKeywords(matched, counted)` and `combine(...)`, which returns the survivors of each ranking (still in rank order), a band per survivor, and the counts (Q4, Q9). `search.ts` and `related.ts` call it; nothing else decides a cutoff.
- **The cosine reaches the cut:** `rankVectors` becomes `scoreVectors` returning `{ section, similarity }[]` (same order, same `candidates` cut, same `skip`); a thin `rankVectors` keeps its signature for `links.ts`, which **does not cut**: its query only orders neighbours ("A query only orders the links", spec) and dropping neighbours there would contradict that requirement.
- **The keyword side reports matched terms:** `KeywordIndex.search` returns `{ section, matched }[]`, where `matched` is the number of distinct counted terms minisearch reports in the result's `queryTerms` (a swapped spelling counts as the term it was made from), a term of fewer than 7 letters only when it matched exactly or as the last word's prefix (Q3). The minisearch call itself is unchanged. `links.ts` keeps reading `section`.
- **Order of steps:** rank → (level `note`: reduce to the best section per note, keeping its similarity or match count) → keep the top `candidateCount(limit)` (unchanged, `max(limit × 5, 50)`) → **cut** → `fuse` over the survivors → `fillHits` (scope check again, read, snippet, `limit`). Cutting after the candidate cap keeps the work bounded and changes nothing when fewer than the cap survive, which is always the case at `Normal` on the measured vault. The drop is measured from the best candidate in the cap, which is the best allowed section overall.
- **`fuse` and `fillHits` see only survivors:** `fuse` is unchanged; `ScoredSection` gains an optional `band` that `fuse` carries from the survivors (the better band wins when a section is in both rankings: `strong` > `weak` > `keyword`), and `hitOf` copies it onto the core `SearchHit`.
- **`mode` and `partial` keep their meaning:** `mode` names the rankings that ran, even when the cut emptied one; `partial` still means notes missing from the index, never "the cut removed something".

### Q2. Levels (accepted by Christoph on 2026-12-10)

Christoph's question 1 of 5, "What should "Off" do?", answer "a": exactly today's behaviour, stop words included (cmsg_01JFeYtwwdns7gBVg3jASaW5G9iKd3mkFkuYBLvo69CFWq).

- `thresholdsFor(preset, level)`: `Normal` is the preset. `Strict` raises `floor` by `LEVEL_STEP` and lowers `drop` and `relatedDrop` by `LEVEL_STEP`; `Loose` does the opposite. `LEVEL_STEP` is one constant in `relevance.ts`, provisionally `0.02` (the measured margin between the closest off-topic best hit, 0.795, and the floor); the calibration (Q8) confirms or changes it. Drops never go below `0.01`.
- `weakBand` is the same width at every level (it moves with the floor), and the keyword rule is the same at every level, so `Strict` ⊆ `Normal` ⊆ `Loose` holds for what passes the cut.
- **`Off` is today's behaviour exactly:** no floor, no drop, no weak band, **stop words kept**, no half rule, no bands, `cut` 0. The cut is skipped entirely (the same calls as today). Reason: `Off` is the escape hatch and the reference for "today's ranking"; mixing stop word removal into it would make it neither. The draft's numbers suggest stop words help at every other level, so `Loose` removes them too.

### Q3. Keywords (accepted by Christoph on 2026-12-10)

Routine, kept as proposed, accepted at gate P (cmsg_01JFeYtwwdns7gBVg3jASaW52XM76cWAPjP99A33PYcvcU).

- **Lists:** `stopword`'s `eng`, `deu`, `fra`, `ita` and `spa` arrays, imported in one file only, `src/core/retrieval/stop-words.ts` (like `minisearch` in `keyword-index.ts`, kept by an AGENTS.md pitfall line, as for minisearch). At module load they are folded with `foldTerm` into one `Set` (so `für` matches the folded query term `fur`, `ß` → `ss`). One union, not language detection: a query mixes languages often enough, and a word that is a stop word in one of five languages is rarely the only informative word.
- **Counted terms:** `queryTerms(query, { stopWords: true })` tokenizes and folds as today, removes duplicates, removes stop words, **then** caps at `MAX_QUERY_TERMS` (32), so a long question keeps its informative words; it returns `{ terms, dropped, stopWords }` (`stopWords` the number removed). Without the option (links, `Off`) it is today's function. If every term is a stop word, all terms count (`stopWords` 0).
- **What counts as matched:** a counted term that minisearch reports matched by any of its matching rules (exact, prefix of the last word, one edit, or the swapped spelling): the spec promises typo tolerance, and "Lakehuose architecture" must still find "Lakehouse". **A typo match (one edit or the swapped spelling) counts only for a term of 7 letters or more** (accepted by Christoph on 2026-12-10, "i'm fine with your first proposal", cmsg_01JFeYtwwdns7gBVg3jASaW5TxKvCX97okycKcy9UYGbYr, after APPLY-1's calibration): shorter terms are still matched by minisearch (the call is unchanged, so they stay candidates and appear in snippets) but do not count toward half. Reason: in the calibration one-edit matches of short words let three off-topic queries through (`backe` → `back`, `koche` → `woche`, `grades` → `grade`); with the 7-letter rule APPLY-1 measured 1 of 27 off-topic queries with a hit and the same 50 of 60 answerable first hits. Typo tolerance from 5 letters is common (Meilisearch); not counting typos of 5 and 6 letters toward coverage is Latent's own tweak, and the 7 is fitted to the query set. The length is the folded counted term's, a constant in `keyword-index.ts`, where `matched` is computed. Declined: typo matches never count (49 of 60).
- **Half, rounded up:** `required = ceil(n / 2)`: 1 → 1, 2 → 1, 3 → 2, 4 → 2, 5 → 3. One informative word must match; two need one.
- **Snippets** use the counted terms, so a question's snippet is placed on `capital`, not on `the`.

### Q4. Bands and `cut` in core (accepted by Christoph on 2026-12-10)

Routine, kept as proposed, accepted at gate P (cmsg_01JFeYtwwdns7gBVg3jASaW52XM76cWAPjP99A33PYcvcU).

- **Bands:** `strong` (meaning survivor at or above the effective floor), `weak` (in `[floor − weakBand, floor)`, within the drop, and also a keyword survivor of the same search), `keyword` (keyword survivor that is not a meaning survivor). Stored as an optional `band` on `ScoredSection` and on the core `SearchHit`; absent at `Off`.
- **`cut`:** the number of distinct fusion keys (sections, or notes at level `note`) that were among some ranking's candidates and survived in none; 0 at `Off`. Stored as `cut` on the core `SearchResponse` (core only).
- **Not in `api.v1`:** `mapHit` and `mapResponse` copy fields by name and stay unchanged; a test pins that a hit from `api.v1.search` has no `band` key and the response no `cut` key. L17b adds `match` and `cut` there.

### Q5. `related` (accepted by Christoph on 2026-12-10)

Routine, kept as proposed, accepted at gate P (cmsg_01JFeYtwwdns7gBVg3jASaW52XM76cWAPjP99A33PYcvcU).

- **Note or section target:** drop only, with the level's `relatedDrop`, measured from the best neighbour; no floor and no weak band. With a drop only, the best neighbour always survives, so such a call returns `[]` only when it has no candidate at all (as today). Reason: note-to-note similarities sit on a higher scale (best neighbour 0.89 / 0.93 / 0.96 at p10 / p50 / p90) that the query floor does not fit.
- **Free-text target:** the query floor and the query `drop`, as a `semantic` search. The weak band needs a keyword confirmation that `related` (meaning only, by spec) does not have, so a free-text related call passes nothing from the band.
- `related` never removes stop words (it has no keyword ranking).

### Q6. The setting (accepted by Christoph on 2026-12-10)

Christoph's question 2 of 5, "Where does "Result cutoff" go?", answer "a": a new "Search" group with one dropdown, between "Index" and "Search scopes" (cmsg_01JFeYtwwdns7gBVg3jASaW5Lgswr2gvc29sibTVrQXb4a). The key `resultCutoff` and its description: routine, kept as proposed, accepted at gate P (cmsg_01JFeYtwwdns7gBVg3jASaW52XM76cWAPjP99A33PYcvcU).

- Key `resultCutoff`, values `'off' | 'loose' | 'normal' | 'strict'`, default `'normal'`, stored in `data.json` (synced: the level is a preference about answers, not about the device).
- Its own `SettingsSection`, `resultCutoffSection` in `src/core/retrieval/settings.ts` beside `searchScopesSection` (sections never share a key); `read` falls back to `normal` per field and names `resultCutoff` when it fell back; no migration, `SETTINGS_VERSION` stays `1`.
- A new group "Search" (`searchTabGroup`, `order: 350`, between "Index" 300 and "Search scopes" 400), module `src/ui/settings/search-group.ts`, one dropdown row "Result cutoff" with the description: "How close a note must be to your search to be shown. Off shows the closest notes even when none is about your search. Loose, Normal and Strict show fewer, less related notes as they get stricter." Options `Off`, `Loose`, `Normal (recommended)`, `Strict`. No button. Same on desktop and mobile.
- The services read the level through a getter (`cutoff: () => CutoffLevel`) and the preset through `relevance: () => RelevancePreset` (from `DEFAULT_MODEL` in `main.ts`), so a change applies to the next call without a restart.
- A change is saved through the settings store like every setting; there is no per-change log line today and none is added. A bad stored value is logged by the existing `plugin-settings` fall-back warn (name only).

### Q7. The dialogs (accepted by Christoph on 2026-12-10)

Christoph's question 4 of 5, the dialogs' empty text, answer "a": "No notes match closely enough." only when the cutoff removed results, else today's text (cmsg_01JFeYtwwdns7gBVg3jASaW5VZS6XhumUwmudJatXsSng7).

- "Latent: Search notes": an empty answer with `cut > 0` shows "No notes match closely enough."; otherwise "No matching notes." as today.
- "Latent: Show related notes": an empty answer with `cut > 0` shows "No notes match closely enough."; otherwise "No related notes found." as today (for a note target the cut cannot empty the list, so this shows only for a note whose neighbours are all filtered out, which stays "No related notes found.").
- No link to weaker matches (L17b does that in the query view). The dialogs log nothing new.

### Q8. Calibration (accepted by Christoph on 2026-12-10)

Routine, kept as proposed, accepted at gate P (cmsg_01JFeYtwwdns7gBVg3jASaW52XM76cWAPjP99A33PYcvcU).

- **Script:** `tests-model/measure-relevance.cjs`, npm script `measure:relevance` (`node tests-model/measure-relevance.cjs <vault> [<vault>…]`), like `test:model`: needs `.models/` (fetched by `tests-model/helpers.cjs`), not in CI, not a `*.test.cjs` file (so `test:model` does not run it). It reads each vault through the real chunker and reader (`loadSource` of `core/vault-index`), embeds with the real model in Node as `test:model` does, builds a real `KeywordIndex`, and runs every query through `relevance.ts` at each level.
- **Query set:** `tests-model/relevance-queries.json`, about 100 queries, at least a third German: answerable on the dev vault, answerable on the German fixture, near misses (tech, not in either), off topic. Queries only, written for this file; no vault text in the repo.
- **Vaults:** the dev vault `/Users/chrigu/Projects/data-engineering-wiki-latent` (path as an argument, never in the repo) and a small German fixture vault `tests-model/fixtures/relevance-de/` (about 20 short notes on data engineering topics, written for this change, so German answerable queries have something to find; the dev vault has only 5 German notes). A real German-heavy vault is not available: finding F6.
- **Output:** per group: the best cosine (min, median, max), hits kept per level (min / median / max), off-topic queries with any hit per level, answerable queries whose expected first note is not first; the cosine distribution of random section pairs; note-to-note best and tenth neighbours. It prints numbers only, no note text or path except the expected-note check (pass/fail per query id).
- **How the numbers land:** APPLY runs it, writes the table into this file's "Calibration" section and sets `DEFAULT_MODEL.relevance` and `LEVEL_STEP`. If no floor keeps at least 90 % of the answerable queries' first hits while dropping every off-topic query at `Normal`, APPLY stops and reports (UPDATE). One exception: `off-en-03` (`who won the 2022 football world cup`) may keep hits, because it matches real words in a scratch note of the dev vault (accepted by Christoph on 2026-12-10, cmsg_01JFeYtwwdns7gBVg3jASaW5TxKvCX97okycKcy9UYGbYr).

### Q9. Logging (accepted by Christoph on 2026-12-10)

Routine, kept as proposed, accepted at gate P (cmsg_01JFeYtwwdns7gBVg3jASaW52XM76cWAPjP99A33PYcvcU).

Source `retrieval`, in the existing debug lines, no new line, details only (never in the message):

| Line | New fields |
| --- | --- |
| `Search` | `relevance` (`off`/`loose`/`normal`/`strict`), `belowFloor` (meaning candidates under the floor that did not survive: below the band, or in the band without a keyword match), `belowDrop` (meaning candidates past the floor test but more than `drop` below the best), `keywordUnderMatched` (keyword candidates matching fewer than half), `stopWords` (removed from the query), `cut`, `bands` (`{ strong, weak, keyword }` of the hits returned), `topSimilarity` (best meaning candidate, rounded to two decimals; `null` when no meaning ranking ran) |
| `Related` | `relevance`, `belowFloor` (0 for a note or section target), `belowDrop`, `cut`, `topSimilarity` |

Never the query, a term, a stop word, a path, a heading or a per-hit score or similarity, at any level. `topSimilarity` is a number about the model, not content; it is what a user sends to re-calibrate. The recording-log test proves the fields and that no query word, stop word or path appears (redaction already replaces a `query` key; these lines carry none). `public-api`'s `API call` line is untouched (L17b).

### Q10. ADR (accepted by Christoph on 2026-12-10)

Christoph's question 5 of 5, "ADR 0013", answer "a": accept as drafted (cmsg_01JFeYtwwdns7gBVg3jASaW52XM76cWAPjP99A33PYcvcU).

Yes: [ADR 0013](../../../docs/adr/0013-relevance-thresholds-belong-to-the-model.md), "Relevance thresholds belong to the model; the user picks a level", status **Accepted** (by Christoph on 2026-12-10, cmsg_01JFeYtwwdns7gBVg3jASaW52XM76cWAPjP99A33PYcvcU). It constrains every future model (each needs measured numbers in its catalog entry), L17b's API option (a level, never a number) and L11's MCP tools, and spans retrieval, embedding-model and plugin-settings.

## Libraries

| Library | Use | Decision |
| --- | --- | --- |
| `stopword` 3.1.x (MIT, 62 languages as ISO 639-3 arrays, ES module per language) | the five stop word lists, folded at load | **Added**, production dependency, pinned exactly (`3.1.5`). esbuild keeps only the five imported lists: about 19 KB of word lists in `main.js` (raw sizes: `eng` 2.1 KB, `deu` 8.2 KB, `fra` 2.8 KB, `ita` 4.5 KB, `spa` 1.7 KB), less minified. Plain JavaScript, no Node built-in; `tests/bundle.test.cjs` gains a check that no other list reaches `main.js` |
| A hand list in core (~150 English and German words) | — | Rejected (pick 6): no dependency, but grows by hand and Latent's model is multilingual |
| minisearch's own `processTerm` / `stopWords` | — | Not a list, only the hook; the stored index must stay unchanged, so the filter runs on the query terms before minisearch |
| A cross-encoder reranker | — | Out: a second model download, more worker time and phone memory |

## Platform differences

The cutoff is pure core code and runs the same on desktop and mobile. Keyword search runs on every device (ADR 0008), so on a phone without the model the stop words and the half rule still apply, and only they do. `stopword` is plain JavaScript (bundle checks 1 to 3 stay green). No Windows/macOS/Linux difference.

## Measurements (the PM draft, 2026-12-10; replaced by "Calibration")

Pinned model (granite-embedding-97m-multilingual-r2, int8, CLS, unit vectors) in Node on the dev vault (219 notes, 980 sections), with an approximated chunker (numbers can move by about 0.01). 32 queries: 15 answerable (12 English, 3 German), 5 near misses, 12 off topic (2 German).

| Group | Best hit (cosine) | Notes ≥ 0.80 in the top 10 |
| --- | --- | --- |
| Answerable (15) | 0.798 to 0.931 | 0 to 10; 14 of 15 have at least 1 |
| Near miss (5) | 0.777 to 0.825 | 0 to 5 |
| Off topic (12) | 0.718 to 0.795 | 0 for all 12 |

Random section pairs: 0.75 median, 0.81 p90, 0.92 p99. Relative drop 0.05 takes "what is change data capture" from 6 notes to 1 and "Amazon MSK" from 10 to 1; broad queries keep 5 to 10. Per-query z-score: off-topic up to 4.2, answerable down to 3.2 (no separation). Note-to-note: best neighbour 0.89 / 0.93 / 0.96, tenth 0.84 / 0.89 / 0.92 (p10 / p50 / p90). Keywords: stop words removed takes off-topic keyword hits from 64–446 to 0–41; the half rule leaves 0 to 3, while answerable queries keep 9 to 99.

Limits: one mostly English vault, 32 hand-written queries, an approximated chunker. Hence pick 7.

## Calibration

Run on 2026-12-10 by APPLY-1 at `49a4d4c` with `npm run measure:relevance -- <dev vault>` and the preset as drafted (0.80 / 0.02 / 0.07 / 0.05, `LEVEL_STEP` 0.02). 103 queries, 47 of them German. Dev vault: 219 notes, 856 sections. German fixture: 21 notes, 31 sections.

**The stop condition of Q8 is met, so neither the preset nor `LEVEL_STEP` was set from this run (task 4.1 stays open).** On the dev vault 4 of 27 off-topic queries still return hits at `Normal`, at every floor from 0.775 to 0.84 (more below), because they survive by keywords, not by meaning:

| Query id | Counted terms | Matched in the vault by |
| --- | --- | --- |
| `off-de-01` | `backe`, `sauerteigbrot` | `back` (one edit from `backe`) |
| `off-de-03` | `koche`, `risotto` | `woche` (one edit from `koche`) |
| `off-en-09` | `bouldering`, `grades` | `grade` (one edit from `grades`) |
| `off-en-03` | `won`, `2022`, `football`, `world`, `cup` | `won`, `world`, `cup` and others, as typed |

Task 6.1 expects no hit for `Wie koche ich Risotto`, which this rule cannot give.

**UPDATE-2 (2026-12-10):** typo matches now count only for terms of 7 letters or more (Q3), and `off-en-03` is an accepted exception to the off-topic criterion (Q8), both accepted by Christoph. APPLY-1's uncommitted measurement of that rule: 1 of 27 dev off-topic queries with a hit (`off-en-03`), 50 of 60 answerable with the expected note first. The next APPLY implements the rule and re-runs the calibration (task 4.1); its table replaces the one below.

| Vault, group (queries) | Best cosine min / median / max | `Off` | `Loose` | `Normal` | `Strict` |
| --- | --- | --- | --- | --- | --- |
| dev, answerable (39): expected note first | 0.811 / 0.885 / 0.952 | 34 | 32 | 32 | 32 |
| dev, answerable: expected note among the hits | | 36 | 38 | 38 | 36 |
| fixture, answerable (21): expected note first | 0.757 / 0.825 / 0.881 | 21 | 20 | 18 | 18 |
| dev, near miss (16): with any hit | 0.754 / 0.787 / 0.817 | 16 | 12 | 6 | 4 |
| dev, off topic (27): with any hit | 0.711 / 0.751 / 0.790 | 27 | 6 | 4 | 4 |
| fixture, near miss (16): with any hit | 0.698 / 0.748 / 0.780 | 16 | 0 | 0 | 0 |
| fixture, off topic (27): with any hit | 0.664 / 0.703 / 0.783 | 27 | 1 | 0 | 0 |

Hits kept per query (min / median / max): dev answerable 2 / 10 / 10 at `Normal`, fixture answerable 0 / 1 / 3. The paraphrase scenario passes at `Normal`.

Floor sweep at `Normal`, all vaults (drop 0.05, 0.07 and 0.09 give the same counts). "Lost" counts answerable queries whose expected note is first at `Off` (55) and not first at the floor:

| Floor | Expected note first (of 60) | Lost | Off topic with a hit | Near miss with a hit |
| --- | --- | --- | --- | --- |
| 0.775 | 52 | 4 | 7 | 15 |
| 0.785 | 52 | 4 | 5 | 11 |
| 0.790 to 0.840 | 49 to 51 | 5 to 7 | 4 | 4 to 7 |

Similarities: random section pairs p50 / p90 / p99 0.758 / 0.812 / 0.876 (dev) and 0.740 / 0.793 / 0.869 (fixture). Note-to-note best neighbour p10 / p50 / p90 0.877 / 0.909 / 0.951 (dev), tenth 0.835 / 0.869 / 0.896 (dev).

## Risks / Trade-offs

- **The thin margin** (closest off-topic 0.795 vs. floor 0.80): the weak band plus a keyword confirmation, and `Loose` for vaults that need it.
- **A main-spec scenario on the edge:** "A paraphrase found by meaning" (English query, German note, no shared word) relies on meaning alone; if its cosine falls under the floor at `Normal`, the calibration shows it (it is in the query set), and APPLY stops and reports rather than weakening the scenario.
- **Behaviour change for callers:** fewer than `limit`, even none, by default. Within the contract; documented in `docs/api.md`; Copilot Agents is the one consumer and treats `[]` as "nothing found" already.
- **Stop words that carry meaning** (F4): only the keyword query loses them; the meaning ranking sees the whole query.
- **The conformance suite** runs against the backend at the default `Normal`. Its cases check shapes, codes and order, no counts; if one fails because results are fewer, APPLY stops: that case is L17b's to fix, never weakened here.

## Evidence

**Facts → where checked:** listed under Context (git, `ModelEntry`, `queryTerms`, `rankVectors`, `links.ts`, debug lines, settings groups, `mapHit`, dialog texts, `stopword` 3.1.5 package contents and list sizes, minisearch 7.2.0); PM draft and research scripts read 2026-12-10 (`latent/drafts/search-relevance-cutoff.md`, `latent/research/2026-12-10-search-cutoff/`); research scripts not re-run in PROPOSE (calibration is APPLY's task).

**Requirement → test:**

| Requirement | Test |
| --- | --- |
| A search answers with nothing when nothing is close enough | `tests/retrieval-search.test.cjs`: fixed vectors, off-topic query at `normal` → `results: []`, `partial` false, `cut > 0`; manual check |
| A hit by meaning must reach the model's floor | `tests/retrieval-relevance.test.cjs`: just below, at, above the floor |
| A hit just below the floor needs a keyword match | `retrieval-relevance` and `retrieval-search`: band with and without keyword survivor; `semantic` passes none |
| Hits far below the best one are dropped | `retrieval-relevance`: drop edge cases |
| Stop words do not count as keyword matches | `tests/retrieval-stop-words.test.cjs`: each language, folded `für`, only stop words, cap after removal; index unchanged |
| A keyword hit matches at least half of the query's words | `retrieval-relevance` (1–5 terms) and `tests/retrieval-keyword-index.test.cjs` (matched count with prefix, fuzzy, swapped; typo matches of terms under 7 letters not counted) |
| The cutoff runs before fusion and the limit | `retrieval-search`: three survivors, `limit` 10 → 3; one-ranking survivor ranked by it |
| A search by keywords alone applies only the keyword rule | `retrieval-search`: no model, `normal` → keyword rule only, mode `keyword` |
| Related to a note or section drops only distant neighbours | `tests/retrieval-related.test.cjs`: drop only, never empty with candidates |
| Related to a free text needs the floor | `retrieval-related`: text below floor → `[]` |
| The user sets how strict the cutoff is | `tests/retrieval-settings.test.cjs` (section read/fallback/write), `tests/search-group.test.cjs` (fake context: dropdown, options, save) |
| Strict passes no more than Normal and Loose no fewer | `retrieval-relevance`: `thresholdsFor` monotone; survivors nested on a fixed set |
| Off keeps today's results | `retrieval-search`, `retrieval-related`: `off` equals the pre-change ranking (existing expectations) |
| Excluded notes take no part in the cutoff | `retrieval-search`: an excluded best note neither sets the drop nor counts in `cut` |
| The cutoff is logged with counts only | `retrieval-search`, `retrieval-related` with the recording log: fields, rounding, no query word, stop word or path |
| The search modal / related list (empty text) | `tests/search-modal.test.cjs`, `tests/related-modal.test.cjs` |
| The settings tab has six groups (plugin-settings) | `tests/settings-tab-groups.test.cjs`: "Search" between "Index" and "Search scopes" |
| Each model carries its relevance thresholds (embedding-model) | `tests/embedding-catalog.test.cjs` |
| No API change | `npm run api:check` no diff; conformance suite green; `api.v1` hit has no `band`, response no `cut` |

**Findings** (none is a new known gap; each names where it belongs):

- **F1 (L17b):** core computes `band` and `cut`; L17b exposes them as `Hit.match` and `SearchResponse.cut`, adds the per-call `relevance` option and `supports('relevance')`, adds `relevance` and `cut` to the `API call` debug line, and updates the fake and the conformance suite (an off-topic query returns `[]` with `cut > 0`; `all` restores the fill).
- **F2 (L17b):** at `Off` core assigns no band; L17b decides what `match` says under `relevance: 'all'` (omit, or bands from the `Normal` thresholds without cutting).
- **F3 (later, retrieval):** `links`' query ordering keeps stop words, so a neighbour that matches only `the` gets a score in keyword-only mode. Harmless (it only orders), but inconsistent with search; a small later change could use the counted terms there.
- **F4 (this change's calibration; later if needed):** `stopword`'s German list holds content words (`zeit`, `jahr`, `menschen`, `beispiel`, `startseite`, `schlecht`). The calibration watches the German queries; a short keep-list in `stop-words.ts` is the fix if one hurts.
- **F5 (L11):** the MCP tools' descriptions must say that an empty list means "not in the vault", and pass `relevance`, `match` and `cut` (with L17b).
- **F6 (later, human):** the German numbers come from a small hand-written fixture vault; a real German-heavy vault would make them firmer. A beta tester's `topSimilarity` debug values are the cheap way.
- **F7 (query view, L17b):** until L17b, the panel shows its own "No matching notes." for a cut answer, as it cannot see `cut` through `api.v1`.

## Open Questions

None is open: Q1 to Q10 and ADR 0013 were accepted by Christoph at gate P on 2026-12-10 (see "Decisions").
