# Design: search-cutoff-term-weight

## Context

The relevance cutoff (`search-cutoff`, ADR 0013) decides on each ranking before fusion what is close enough to be a hit. Its keyword half lives in `src/core/retrieval/relevance.ts`: `requiredTerms = (counted) => Math.ceil(counted / 2)`, and `cutKeywords` keeps a `KeywordEntry` when `entry.matched >= required`. `KeywordIndex.search` (`src/core/retrieval/keyword-index.ts`, the one place minisearch is imported) computes `matched` per section: the distinct counted query terms in minisearch's `queryTerms` (a swapped spelling mapped back to its term), a term under 7 letters only when matched as typed or as the last word's prefix (`TYPO_COUNT_LETTERS`, `search-cutoff` design Q3). `search.ts` calls `cutRankings({ …, counted: terms.length, … })`; `related.ts` calls it with `keyword: null, counted: 0`. The weak band of the meaning ranking passes only when its key is in the keyword survivors' set (`confirmed` in `cutRankings`). `links.ts` also calls `KeywordIndex.search` (for its own scoring, no cutoff).

The keyword index holds one minisearch 7.2.0 (BM25+) document per section (fields title, aliases, headings, tags, properties, text), only for notes the index scope let in when they were read (ADR 0004, 0008). Dev vault: 219 notes, 856 sections.

## Goals / Non-Goals

**Goals:**
- A keyword candidate passes when the counted terms it matches carry at least half of the query's total weight, each term weighted by its rarity (issue #81, accepted).
- A term no section the search may return contains is left out (pick 2).
- The weak band follows through the existing `confirmed` set.
- No new memory per note, no new dependency, no API or setting change.

**Non-Goals:**
- Changing which sections the keyword ranking finds or their order (the minisearch call is unchanged).
- The meaning ranking, its thresholds, `related`, the stop-word lists, the fake's rule, the search panel.

## Accepted decisions

- **0. An IDF-weighted half rule rather than a longer stop-word list.** Decided by Christoph on 2026-12-10, issue kinetic-changes #81, section "Decided".
- **1. A fix, not a feature**: branch `fix/search-cutoff-term-weight`, version `0.17.1`, beta `0.17.1-beta.N`. Christoph on 2026-12-11, "fix" (cmsg_01JFeYtwwdns7gBVg3jASaW589kEbq9TKwvaMS5P9Y3LJg), to "Is this a fix or a feature?" (cmsg_01JFeYtwwdns7gBVg3jASaW5B5dYL7QCSpbpcJqR4TJaqH). Declined: `feat/…`, `0.18.0`.
- **2. A query word no section contains is left out of the total weight**; a word reached only by the fuzzy match counts where it counts today (7+ letters), with the weight of the index word it reached. Christoph on 2026-12-11, "leave out" (cmsg_01JFeYtwwdns7gBVg3jASaW5Cti2PY8x4tjScGLqzNvJEV), to "How much does a query word weigh when no section in the index contains it?" (cmsg_01JFeYtwwdns7gBVg3jASaW5US48yp7uzwyd6Z4bPxRMyK). Declined: full weight (no keyword hit could reach half).

## Decisions

### Q1. Where the weights come from (Proposed)

**Pick: from the keyword search itself.** minisearch already returns every document that matches any query term (it scores them all before `filter` and before Latent's `slice(0, candidates)`), and each result names the query terms it matched (`queryTerms`) and the index words it matched (`terms`). So in `KeywordIndex.search`, in the same pass that computes `matched`, count for each counted term the results in which it counts (`df`); `N` is the number of documents the search may return (Q2). No second search, no table to keep up to date, nothing new in `put`, `remove` or `move`, and the weights are always those of what the engine holds right now (a discarded document is never a result).

- **Cost per query:** one extra pass over the results already in hand (results × at most 32 terms), plus `N` (Q2: one `allow` per held note, memoized; the meaning ranking already asks `allow` for every stored section of every query). Microseconds to a millisecond on the dev vault.
- **Cost per note:** none. **Memory:** none kept; a map of at most 32 terms per query. The same on a phone.
- **Where:** only in `keyword-index.ts`; the IDF formula is a pure function in `relevance.ts` (with the rule), so it is tested without minisearch.

Considered:

| Option | Why not |
| --- | --- |
| minisearch's public statistics | 7.2.0's public API (`dist/es/index.d.ts`) has `documentCount`, `termCount`, `has`, `getStoredFields`, `search`, `autoSuggest` and `toJSON`, but no document frequency per term. Its BM25 uses a per-field frequency kept in the private `_index`; reading it is ruled out. `toJSON()` serializes the whole index: far too costly per query. |
| A document-frequency table kept by `KeywordIndex` | Needs the distinct terms of every document kept (to subtract them in `remove`), about one array per section, and the same tokenizing as minisearch's `processTerm`, kept in step by hand. More code and memory for numbers the search already yields. |
| One minisearch search per term (prefix and fuzzy off) | A second scoring of every matching document per term; the main search already has the answer. Also misses the prefix and typo reach that decides whether a term counts. |
| A BM25 library (`wink-bm25-text-search`, `okapibm25`) | A second index of the same text, a new dependency and its own tokenizer; minisearch already is the BM25 index (ADR 0008). |

**No dependency is added.**

### Q2. The weight formula (Proposed)

**Pick: BM25's IDF, `w = ln(1 + (N − df + 0.5) / (df + 0.5))`**, always above 0 for `df ≤ N`, the formula minisearch's own BM25+ uses per field. One document is one section held by the keyword index (a note with no section has its one metadata document), all fields together: a word counts as contained when the section matches it in any field. `df = 0` (no allowed section contains the term, as Q3 counts it) leaves the term out of the total (pick 2).

**`N` and `df` count only the documents the search may return** (its `allow`: the index scope, the search scope and `where`). Reasons: the existing requirement "Excluded notes take no part in the cutoff" says an excluded, undecided or filtered-out note SHALL NOT be counted in any cutoff count, and a document frequency is one; and the weights then describe exactly the set the cut judges. ADR 0004 holds either way (a weight never leaves core; a pass or a fail of an allowed section reveals nothing about an excluded note), but counting allowed documents only makes it obvious. `df` comes from results that already pass minisearch's `filter` (unchanged), and `N` from `allow` over the held notes (sum of their document counts).

Consequence, recorded as finding E3: the same query can weigh its words differently inside a narrow search scope or filter (in a scope where every section says "airflow", "airflow" weighs almost nothing and the other word decides). That is the point of a weight and matches what the scope's sections hold.

Worked example (dev vault order of magnitude, `N` 856): `airflow` in 20 sections → 3.7; `used` in 150 → 1.7; total 5.4, half 2.7: `airflow` alone passes, `used` alone does not.

### Q3. Terms and matching (Proposed)

- **Which terms:** the counted terms as today (`queryTerms`: folded, unique, stop words removed unless all are stop words, at most 32). A term repeated in the query counts once (it is already unique).
- **When a term counts for a section** is unchanged: exact, or as the last word's prefix (3+ letters), or from 7 letters by one edit or a swap (a swapped spelling counts as the term it came from). A shorter term reached only by a typo counts neither for the section nor in `df`.
- **Its weight:** one per query term, computed once per query: `df` is the number of allowed documents in which the term counts by the rule above, whatever index word reached it. So a prefix or a 7+ letter typo weighs by the documents it reaches. Where a term reaches several index words (`lakehous` → `lakehouse`, `lakehouses`), the documents reached by any of them count once; this is pick 2's "the weight of the index word it reached", generalized to several words without picking one arbitrarily.
- **A term with `df` 0** (no allowed section contains it as counted) is left out of the total (pick 2) and counted in `absentTerms` (Q6).
- **A section's weight** is the sum of the weights of the distinct counted terms it matches; `matched` (the count) stays alongside.

### Q4. The rule's edges (Proposed)

- **Pass:** `weight > 0 && weight >= total / 2 − EPSILON`, `EPSILON = 1e-9` (weights are sums of logarithms; two equally rare words must each reach exactly half). A section matching no counted term (only a short typo) never passes, as today (`required` was at least 1).
- **One counted term:** the section's weight is the total: every section matching it passes, as today.
- **No counted term with a weight** (all counted terms absent): no section can carry weight, so no keyword candidate passes, as today (every candidate matched 0 of them, or only by a short typo).
- **All stop words:** they are the counted terms (unchanged) and are weighted like any word; "the who" still finds the note titled "The Who" (it matches both).
- **`Off` and `relevance: 'all'`:** no cut, unchanged (the weights are computed but unused; the keyword search runs as before).
- **`Loose` and `Strict`:** shift only the meaning thresholds, as today. The keyword rule stays the same at all three levels, so the main-spec nesting (`Strict` ⊆ `Normal` ⊆ `Loose`) and the conformance suite's count case still hold. Reason: a level that moved the half (for example 40 % at `Loose`) is a new tuning knob with its own calibration; nothing in #81 asks for it.
- **No tolerance for near-equal weights:** two words of slightly different rarity: only the rarer one alone passes (finding E1). Kept as decided ("at least half"); the measurement watches it.

### Q5. Shapes (Proposed)

- `KeywordEntry` gains `weight: number` (the sum of its matched terms' weights) next to `matched` (kept: tests and the measurement read it).
- `KeywordIndex.search(terms, options)` returns `KeywordRanking = { entries: KeywordEntry[]; total: number; absent: number }` (`total` the query's total weight, `absent` the counted terms left out). Callers: `search.ts` (passes `total` and logs `absent`), `links.ts` (reads `entries`, behaviour unchanged), `tests-model/measure-relevance.cjs`, tests.
- `relevance.ts`: `termWeight(n, df)` (the IDF, 0 for `df` 0) and `passesWeight(weight, total)` (the rule) replace `requiredTerms`; `CutInput.counted` becomes `CutInput.total` (the total weight; `related` passes 0 with `keyword: null`).
- `CutCounts.keywordUnderMatched` keeps its name and now means "under half of the weight".
- Level `note`: `bestPerNote` keeps the best-ranked section per note with its `weight`, as it keeps `matched` today.

### Q6. Logging (Proposed)

| Source | Level | Line | Change | Redaction |
| --- | --- | --- | --- | --- |
| `retrieval` | debug | `Search` (in `search.ts`, where the cut runs) | adds `absentTerms` (count of counted terms with `df` 0); `keywordUnderMatched` now "under half of the weight" | counts only: never a query, term, weight (per term or total), path, title or snippet |

Reason for `absentTerms`: without it a query whose rare word is a typo of a short word, or a word only an excluded note holds, looks in the log exactly like a query whose words all count, and the half moves. It is a count, like `stopWords` and `ignoredTerms`. No new line, no other source. The total weight is not logged: it is a number that, with the counts, says little and invites tuning by log.

### Q7. Measurement (Proposed)

- **New queries** in `tests-model/relevance-queries.json`, group `answerable`, about 8, each with an expected first note, and a new optional field `"rare"`: the query's rare word(s). English on the dev vault: `what is airflow used for` (rare `airflow`, the issue's case), `what is snowflake used for`, `how does debezium work`, `what is terraform used for`, `what is dagster used for` (expected notes `Tools/Workflow Orchestrators/Apache Airflow.md`, `Tools/Databases/Snowflake.md`, `Tools/Data Ingestion/Debezium.md`, `Tools/Terraform.md`, `Tools/Workflow Orchestrators/Dagster.md`). German on the fixture: `Wofür braucht man einen Datenkatalog?`, `Wie funktioniert Partitionierung?`, `Was macht die Orchestrierung?` (fixture notes exist for all three; no new fixture note expected).
- **What `measure-relevance.cjs` adds:** for a query with `rare`, the keyword survivors at each level that contain none of the rare words (a section matched only by the query's common words), reported per query; the run fails that check when any is above 0 at `Normal`.
- **Pass mark:** no keyword survivor of `what is airflow used for` without `airflow`; the new queries' check at 0 at `Normal`; the first-hit count at `Normal` not worse than L17a's (50 of 60 answerable, 50 against 55 at `Off`) on the existing queries; off-topic queries with a hit not more than L17a's (1 of 27 dev, 0 fixture); the paraphrase scenario still passes.
- **No retune here:** the thresholds and `LEVEL_STEP` stay. If the pass mark needs a retune, VERIFY stops for Christoph.
- Running it (opt-in, real model) is VERIFY's; APPLY adds the queries and the check.

### Q8. ADR (Proposed)

**None.** ADR 0008 chose minisearch's BM25+ for the ranking and keeps keyword search in memory on every device; ADR 0013 puts the cutoff's numbers in the model's catalog entry. This change alters how one rule counts, inside `relevance.ts` and `keyword-index.ts`, adds no number to the catalog (the IDF has no tuned constant; the half and the epsilon are the rule) and constrains no other capability.

## Architecture

All in `src/core/retrieval/` (core, no port added): `keyword-index.ts` counts `df` and `N` and builds the weights; `relevance.ts` has `termWeight` and `passesWeight`; `search.ts` wires `total` and logs `absentTerms`; `links.ts` reads `entries`. No adapter, UI or API file changes. `docs/architecture.md` gets one sentence where it describes the cutoff. No platform difference: no Node API, no memory kept; the same code on desktop and mobile.

## Risks / Trade-offs

- **Near-equal weights cut one side** (E1): two informative words of almost the same rarity: a section with only the lighter one fails by keywords. Mitigation: the meaning ranking still passes it if it is close; the measurement's first-hit count shows whether it bites.
- **Weights follow the filter** (E3): a scoped search may weigh words differently from an unscoped one. Accepted (Q2).
- **Tiny indexes:** with a handful of sections all weights are close; the rule then behaves like the count rule. Tests use corpora large enough to separate rare from common.
- **`Off` still computes weights:** a pass over results that is not used; negligible.

## Migration

None: no stored data, no setting, no index format change (`CHUNKER_VERSION`, `FORMAT_VERSION` unchanged; the keyword index is in memory).

## Evidence

### Facts checked on 2026-12-11

| Fact | Where | Holds |
| --- | --- | --- |
| `origin/main` at `371b1de` (PR 29), `manifest.json` `0.17.0`, API `1.0.0` | `git fetch`, `manifest.json` | yes; local `main` was at `2833ee3` and was fast-forwarded |
| No `fix/search-cutoff-term-weight` branch, no open PR | `git branch -a`, `gh pr list` | yes |
| `requiredTerms = ceil(counted / 2)`, `cutKeywords` keeps `matched >= required` | `relevance.ts` | yes |
| `matched` counts distinct reported terms, short typos not counted | `keyword-index.ts` `search` | yes |
| Weak band confirmed by the keyword survivors' set | `relevance.ts` `cutRankings` | yes |
| `related` passes `keyword: null, counted: 0` | `related.ts:136` | yes |
| minisearch 7.2.0 exposes no per-term document frequency publicly | `node_modules/minisearch/dist/es/index.d.ts` | yes (`documentCount`, `termCount` only) |
| minisearch applies `filter` after scoring; Latent slices to `candidates` after | `keyword-index.ts` | yes |
| `allow` is memoized per path; the meaning ranking asks it for every stored section | `hits.ts` `allowFor`, `vector-search.ts` | yes |
| `KeywordIndex.search` is also called by `links.ts` (no cutoff there) | `links.ts:270` | yes (the brief did not name it) |
| The `Search` debug line logs `terms`, `ignoredTerms`, `keywordUnderMatched`, `stopWords`, `cut`, `bands`, `topSimilarity`; no term text | `search.ts` | yes |
| The conformance suite's `relevance` group checks shape and nesting only, no keyword count | `conformance.ts` | yes: unaffected |
| `tests-model/relevance-queries.json` has 103 queries (47 German) | file | yes |

### Requirement → test

| Requirement / scenario | Test |
| --- | --- |
| Rare word alone passes; common word alone does not; rare + common needs the rare one | `tests/retrieval-relevance.test.cjs` (rule on entries with weights); `tests/retrieval-search.test.cjs` (the "airflow used" corpus, end to end, `keyword` mode and default) |
| Two words of equal rarity need either; three of equal rarity, one matched, fails | `tests/retrieval-relevance.test.cjs`; `tests/retrieval-keyword-index.test.cjs` (equal `df` gives equal weights) |
| One word | `tests/retrieval-relevance.test.cjs`, `tests/retrieval-search.test.cjs` |
| A word no section contains is left out | `tests/retrieval-keyword-index.test.cjs` (`absent` 1, `total` without it); `tests/retrieval-search.test.cjs` (`airflow xyzzy`) |
| A query word counts toward the weight as the keyword match reaches it: a 7+ letter typo weighs by what it reaches; a short typo neither counts nor weighs | `tests/retrieval-keyword-index.test.cjs`; `tests/retrieval-search.test.cjs` (`Lakehuose used`, `koche risotto`) |
| Weights: rarer weighs more; they follow put, remove and move; only allowed documents count | `tests/retrieval-keyword-index.test.cjs` |
| Weak band confirmed only by a passing keyword hit (not by the common word alone) | `tests/retrieval-relevance.test.cjs`, `tests/retrieval-search.test.cjs` |
| Keywords alone on a phone without the model | `tests/retrieval-search.test.cjs` (model off) |
| Logged with counts only, `absentTerms` | `tests/retrieval-search.test.cjs` with the recording log |
| No API change | `npm run api:check` (no report diff), `tests/api-conformance.test.cjs` unchanged |

Existing tests that encode the count rule and change: `requiredTerms is half, rounded up` (replaced by `termWeight` and `passesWeight` tests), `keywords: a candidate passes with at least half of the counted terms` and the weak-band test's `counted: 4` case (entries get weights, the input `total`) in `tests/retrieval-relevance.test.cjs`; the `matched` assertions in `tests/retrieval-keyword-index.test.cjs` (read `entries`, gain `weight`); `by keywords alone: … a term count of at least half` in `tests/retrieval-search.test.cjs` (its corpus checked against the weighted rule); `found` in `tests/vault-index-persist.test.cjs` (reads `entries`).

### Findings

- **E1. Near-equal weights.** "At least half" with weights cuts the lighter of two almost equally rare words (by `df` 5 against 6 for example), where the count rule passed both. It is what the decided rule says; whether it costs first hits shows in the measurement (Q7). Belongs to this change's VERIFY; a tolerance, if needed, is a later decision for Christoph, not a gap.
- **E2. The fake keeps the word share.** A consumer that tests against `obsidian-latent/testing` sees the count rule, Latent the weighted one. Out of scope by the brief (the fake has no index); `docs/api.md` already says the fake's cutoff is its own. No gap.
- **E3. Weights follow the call's filter and search scope** (Q2). By design; noted in `AGENTS.md`'s Retrieval pitfall.
- **E4. `links.ts` also calls `KeywordIndex.search`**, which the brief did not list; it only reads `entries` after the shape change, behaviour unchanged.
