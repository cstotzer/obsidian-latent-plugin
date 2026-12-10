# Proposal: search-cutoff

## Why

An agent that asks Latent about something the vault does not hold gets ten confident-looking notes anyway, because nothing in the ranking can say "nothing relevant". `search` and `related` fill up to `limit` for any query: the meaning ranking keeps the nearest sections however far they are, the keyword ranking matches stop words ("what", "is", "the") in hundreds of sections, and reciprocal rank fusion turns both into ranks, so the first hit always scores near `1.0`. On the dev vault (219 notes, 980 sections) "What is the capital of Australia" matches 446 sections by keywords and fills every slot by meaning. Every unrelated hit costs an agent context and invites a wrong answer.

Measurements on the dev vault show that the pinned model's cosines are compressed (two random sections score 0.75 median, 0.92 at p99), so the usual "0.7 means related" keeps everything, while a floor of about 0.80 drops every off-topic query and keeps 14 of 15 answerable ones. The number belongs to the model, so it lives in the model's catalog entry; the user only picks how strict.

## What Changes

- **A relevance cutoff before fusion** (one module in core, `src/core/retrieval/relevance.ts`):
  - **Meaning:** a candidate survives when its cosine is at least the model's `floor` and within `drop` of the best candidate. A candidate in a narrow band below the floor (`weakBand`) survives only when the keyword ranking also kept it (band `weak`).
  - **Keywords:** English, German, French, Italian and Spanish stop words are removed from the query (query side only; the stored keyword index is unchanged). A keyword candidate survives when it matches at least half of the remaining terms. A query made only of stop words keeps all its words.
  - **Fusion** (reciprocal rank fusion, unchanged) runs over the survivors only. Nothing left is `results: []`, a complete answer.
  - Each core hit carries a band (`strong`, `weak`, `keyword`) and each core response a count of candidates the cutoff dropped (`cut`), **inside core only**; `api.v1` does not expose them in this change.
- **`related`:** a note or section target gets only the relative drop (`relatedDrop`; its scale sits higher, so its best neighbour always survives); a free-text target gets the floor and the query `drop` too.
- **A per-model preset:** `ModelEntry` gains `relevance: { floor, weakBand, drop, relatedDrop }`, next to the pinned files. The granite entry's numbers come from the calibration in this change (draft measurement: 0.80 / 0.02 / 0.07 / 0.05). A catalog test fails for an entry without one.
- **One setting, no raw numbers:** "Result cutoff" with `Off` / `Loose` / `Normal` (default) / `Strict`, in a new settings group "Search". `Loose` and `Strict` shift the floor and the drops by a fixed step around the preset; `Off` is today's behaviour exactly.
- **The dialogs:** "Search notes" and "Show related notes" say "No notes match closely enough." when the cutoff left nothing.
- **Calibration:** an opt-in script `npm run measure:relevance` (real model, like `test:model`, not in CI) over about 100 queries in English and German (answerable, near misses, off topic) on the dev vault and a small German fixture vault; its numbers go into design.md and the preset.
- **The `stopword` package** (MIT, 3.1.x) as a production dependency, imported in one core file, five language lists only.
- Clears the hybrid-search follow-up "ranking tuning for natural-language queries (no stop words)".

**Behaviour change (not breaking):** with the default `Normal`, `search` and `related` may return fewer hits than `limit`, or none. `limit` was always "at most", so this is within the contract; it is documented in `docs/api.md`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `retrieval`: the relevance cutoff for `search` and `related` (floor, weak band, relative drop, stop words, half the terms, levels), the empty answer, the setting "Result cutoff" and its group, the dialogs' empty text, the new detail fields of the `Search` and `Related` debug lines.
- `plugin-settings`: the tab gains a sixth group, "Search" (retrieval), between "Index" and "Search scopes".
- `embedding-model`: every model in the catalog carries its relevance thresholds.

## Settings (plugin-settings)

One new key, `resultCutoff` (`off` | `loose` | `normal` | `strict`, default `normal`), stored in `data.json` with the vault's plugin data like every synced setting. A new key with a default: **no migration**, `SETTINGS_VERSION` stays `1`. A stored value that is not one of the four falls back to `normal` and is logged by the existing `plugin-settings` warn line (name only, never the value). No raw number is stored or shown.

## Log output (diagnostics-logging)

No new log line. The existing debug lines `Search` and `Related` (source `retrieval`) gain: `relevance` (the level that ran), the counts `belowFloor`, `belowDrop`, `keywordUnderMatched`, `stopWords`, `cut`, the bands returned (`strong`, `weak`, `keyword`) and `topSimilarity` rounded to two decimals. Never a query, term, stop word, path, heading or per-hit score, at any level. Source `public-api` is untouched (L17b adds to its `API call` line).

## Public API (public-api)

**No change.** No call, option, field, event or `supports()` feature is added; `packages/obsidian-latent/`, its two API reports and the conformance suite are unchanged; `apiVersion` stays `1.0.0` (ADR 0011). `createLatentV1` keeps mapping hits field by field, so neither the band nor `cut` reaches a caller. Behaviour note only: `search` and `related` may now return fewer than `limit` hits, even none, documented in `docs/api.md`.

## Out of scope

- Any change to `api.v1`, the types package, its reports or `apiVersion`: the `relevance` option, `match`, `cut` and `supports('relevance')` are L17b `search-cutoff-api`.
- The query view's empty state and weak styling (L17b).
- `links`: its query only orders neighbours and never drops one; it keeps today's terms and ranking.
- A raw-number setting; a per-query z-score or jump detection (`autocut`); a cross-encoder reranker.
- The stored keyword index, the chunker, `CHUNKER_VERSION`, `FORMAT_VERSION`.
- Notes exempt from indexing by a frontmatter property (a later idea).
- The MCP endpoint (L11), plugin exclusions (L16), Copilot Agents.

## Known gaps

None of the open known gaps is fixed, partly fixed or touched. The change clears the hybrid-search follow-up "ranking tuning for natural-language queries (no stop words)" (a roadmap follow-up, not a gap row). Findings that later changes must pick up are listed in design.md ("Findings"), each with where it belongs; none is a new gap.

## Impact

- Code: `src/core/retrieval/` (new `relevance.ts` and `stop-words.ts`; `search.ts`, `related.ts`, `vector-search.ts`, `keyword-index.ts`, `fusion.ts`, `hits.ts`, `settings.ts`), `src/core/embedding/catalog.ts`, `src/ui/settings/` (new `search-group.ts`), `src/ui/search/` (empty text), `src/main.ts` (one section, one group, the setting handed to the services).
- Tests: new `tests/retrieval-relevance.test.cjs`, `tests/retrieval-stop-words.test.cjs`, `tests/search-group.test.cjs`; `tests/embedding-catalog.test.cjs`, `tests/bundle.test.cjs`, the existing retrieval tests; a new opt-in `tests-model/measure-relevance.cjs` with its query set and a German fixture vault.
- Dependencies: `stopword` 3.1.x (production, MIT; about 20 KB of word lists in `main.js`).
- Docs: `AGENTS.md`, `docs/architecture.md`, `docs/api.md`, `README.md`.
- Release-worthy: ARCHIVE bumps to `0.16.0`; gate V cuts the BRAT beta `0.16.0-beta.N` from `feat/search-cutoff` before that.
