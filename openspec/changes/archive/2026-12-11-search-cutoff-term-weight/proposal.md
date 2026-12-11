# Proposal: search-cutoff-term-weight

## Why

Since `0.16.0` a keyword hit must match at least half of the query's counted words. Counting words treats a rare word and a common one alike: a natural question such as "what is airflow used for" leaves two words after stop-word removal (`airflow`, `used`), one is enough, and every section that says "used" passes the cutoff by keywords. On the dev vault (`0.16.0`, `Normal`) 6 of the search panel's 20 hits and 74 of the 89 keyword survivors matched only `used` (SQL Guide, Write Toggle, OLAP, README, Databricks among them), filling the panel, and an agent's answer, with noise. The meaning ranking cannot help: with question phrasing the best similarity sits at the floor (0.800, against 0.89 for "what is apache airflow"), so the keyword ranking decides what comes back. Weighting each word by its rarity, as BM25 already does for the ranking itself, keeps the rare word decisive and the common word harmless, without a longer stop-word list that would never be complete in five languages (issue kinetic-changes #81).

## What Changes

- **The keyword half of the relevance cutoff counts words by weight, not by number.** Each counted query term gets a weight from its rarity among the sections the search may return (BM25's inverse document frequency). A keyword candidate passes when the weight of the counted terms it matches is at least close to half of the query's total weight (and more than zero; the exact mark, a fixed tolerance below the half so that two words of nearly the same rarity are treated alike, is in design.md Q4). A rare word alone still passes ("airflow"); a common word alone does not ("used").
- **A query word that no section the search may return contains weighs as a word one section contains** (Christoph's answer A at gate V, replacing pick 2's "left out"), so one incidental word cannot decide alone, and "airflow xyzzy" finds no section by keywords alone: the meaning ranking still finds the Airflow note where the model runs, and a phone without the model returns nothing for it. A word of 7 or more letters reached only by a typo or a swap still counts where it counts today, with the weight of the sections it reaches.
- **The weak band follows**: a section just below the meaning floor is still confirmed only by a passing keyword hit of the same search, now under the weighted rule.
- **A filtered search by keywords alone can come back empty** where it found something before: when a filter or search scope leaves only sections that lack one of the query's words, that word weighs as absent and no section passes by keywords. "Show weaker matches" in the search panel, or `relevance: 'all'`, brings those sections back.
- One-word queries and all-stop-word queries behave as today; `Off` (and a call's `relevance: 'all'`) runs no cutoff, as today; the keyword rule is the same at `Loose`, `Normal` and `Strict`.
- The `Search` debug line gains one count, `absentTerms` (counted query terms no section the search may return holds, each weighed as one section); `keywordUnderMatched` keeps its name and now counts keyword candidates under that weighted mark.
- The calibration set `tests-model/relevance-queries.json` gains question-style queries in English and German; `npm run measure:relevance` checks that no keyword survivor of such a query matches only its common word.
- `AGENTS.md` ("Retrieval") and `docs/architecture.md` describe the weighted rule; the meaning of the `keyword` match in the TSDoc of `Match` (`packages/obsidian-latent/src/v1.ts`) and in `docs/api.md` is reworded: it shares the query's rarer words, those that carry most of its weight (wording only); `docs/api.md`'s "Relevance" gains one sentence that a narrow `where` or `scope` can give `results: []` with `cut` above 0 by keywords alone, answered by `relevance: 'all'`.

Only `search` changes; `related` runs no keyword ranking and is untouched. Which sections the keyword ranking finds and their order do not change; only the cut does.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `retrieval`: "A keyword hit matches at least half of the query's words" becomes a weighted rule (renamed "A keyword hit matches at least half of the query's weight"), and a new requirement "A query word counts toward the weight as the keyword match reaches it" holds the matching rule (exact, last-word prefix, typos from 7 letters) as it applies to the weights; "A search by keywords alone applies only the keyword rule" and "The cutoff is logged with counts only" follow the new wording and count.

## Out of scope

- The meaning ranking, the floor, the drops, the weak band's width, the thresholds and ADR 0013's catalog numbers (no retune here: a needed retune is a stop for Christoph).
- The stop-word lists (pick 0: weight, not a longer list).
- The setting "Result cutoff" and its group; the levels' meaning.
- `related` (no keyword ranking).
- The fake's own cutoff rule in `obsidian-latent/testing` (it has no index weights; `docs/api.md` "The fake" stays as it is).
- The search panel, the search and related dialogs.
- Which sections the keyword ranking finds and their order.
- L11, L12.

## Public API

**None.** No call, option, field, feature name or default changes; `apiVersion` stays `1.0.0` (ADR 0011); both API reports stay as they are. Hits still carry a band (`match`), never a weight or a similarity (ADR 0013). Only the description of the `keyword` band is reworded (TSDoc of `Match` and `docs/api.md`): no new value, no shape, no `supports()` feature, and `npm run api:check` shows no report diff. What a caller sees changes only in which keyword hits pass at a level other than `all`.

## Settings

None. No new setting, no migration.

## Log output

Source `retrieval`, the existing debug line `Search`: a new count `absentTerms`; `keywordUnderMatched` now means "keyword candidates under the weighted pass mark (close to half of the query's weight)". No new line. Never a query, term, weight, path, title or snippet at any level.

## Known gaps

None fixed, partly fixed or found. Findings that are not gaps are in design.md ("Evidence").

## Impact

- Code: `src/core/retrieval/keyword-index.ts` (term weights from the one keyword search, the result shape), `src/core/retrieval/relevance.ts` (the weighted rule, `KeywordEntry.weight`, `cutRankings` takes the total weight), `src/core/retrieval/search.ts` (passes the total weight, logs `absentTerms`), `src/core/retrieval/links.ts` (reads the new result shape, behaviour unchanged).
- Tests: `tests/retrieval-relevance.test.cjs`, `tests/retrieval-keyword-index.test.cjs`, `tests/retrieval-search.test.cjs`, `tests/vault-index-persist.test.cjs` (result shape only); the conformance suite's `filters` query in `packages/obsidian-latent/src/testing/conformance.ts` becomes the one word `platform` (test only, no API change, no report diff); opt-in `tests-model/measure-relevance.cjs`, `tests-model/relevance-queries.json`.
- Docs: `AGENTS.md`, `docs/architecture.md`, `docs/api.md` (the `match` row and one sentence under "Relevance"), the TSDoc of `Match` in `packages/obsidian-latent/src/v1.ts` (wording only).
- No dependency added, no ADR. Release-worthy (changes `main.js`): version `0.17.1` (a fix, Christoph's pick 1) at ARCHIVE; the BRAT beta `0.17.1-beta.N` is cut at gate V from the branch.
