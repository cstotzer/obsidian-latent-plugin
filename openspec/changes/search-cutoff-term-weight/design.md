# Design: search-cutoff-term-weight

## Context

The relevance cutoff (`search-cutoff`, ADR 0013) decides on each ranking before fusion what is close enough to be a hit. Its keyword half lives in `src/core/retrieval/relevance.ts`: `requiredTerms = (counted) => Math.ceil(counted / 2)`, and `cutKeywords` keeps a `KeywordEntry` when `entry.matched >= required`. `KeywordIndex.search` (`src/core/retrieval/keyword-index.ts`, the one place minisearch is imported) computes `matched` per section: the distinct counted query terms in minisearch's `queryTerms` (a swapped spelling mapped back to its term), a term under 7 letters only when matched as typed or as the last word's prefix (`TYPO_COUNT_LETTERS`, `search-cutoff` design Q3). `search.ts` calls `cutRankings({ …, counted: terms.length, … })`; `related.ts` calls it with `keyword: null, counted: 0`. The weak band of the meaning ranking passes only when its key is in the keyword survivors' set (`confirmed` in `cutRankings`). `links.ts` also calls `KeywordIndex.search` (for its own scoring, no cutoff).

The keyword index holds one minisearch 7.2.0 (BM25+) document per section (fields title, aliases, headings, tags, properties, text), only for notes the index scope let in when they were read (ADR 0004, 0008). Dev vault: 219 notes, 856 sections.

## Goals / Non-Goals

**Goals:**
- A keyword candidate passes when the counted terms it matches carry at least close to half of the query's total weight (a fixed tolerance below the half, accepted decision 3), each term weighted by its rarity (issue #81, accepted).
- A term no section the search may return contains weighs as a term one section contains (accepted decision 4), so an incidental word cannot decide alone.
- The weak band follows through the existing `confirmed` set.
- No new memory per note, no new dependency, no API or setting change.

**Non-Goals:**
- Changing which sections the keyword ranking finds or their order (the minisearch call is unchanged).
- The meaning ranking, its thresholds, `related`, the stop-word lists, the fake's rule, the search panel.

## Accepted decisions

- **0. An IDF-weighted half rule rather than a longer stop-word list.** Decided by Christoph on 2026-12-10, issue kinetic-changes #81, section "Decided".
- **1. A fix, not a feature**: branch `fix/search-cutoff-term-weight`, version `0.17.1`, beta `0.17.1-beta.N`. Christoph on 2026-12-11, "fix" (cmsg_01JFeYtwwdns7gBVg3jASaW589kEbq9TKwvaMS5P9Y3LJg), to "Is this a fix or a feature?" (cmsg_01JFeYtwwdns7gBVg3jASaW5B5dYL7QCSpbpcJqR4TJaqH). Declined: `feat/…`, `0.18.0`.
- **2. A query word no section contains is left out of the total weight** (replaced by decision 4 for the word no section contains; its fuzzy-match half stays in force); a word reached only by the fuzzy match counts where it counts today (7+ letters), with the weight of the index word it reached. Christoph on 2026-12-11, "leave out" (cmsg_01JFeYtwwdns7gBVg3jASaW5Cti2PY8x4tjScGLqzNvJEV), to "How much does a query word weigh when no section in the index contains it?" (cmsg_01JFeYtwwdns7gBVg3jASaW5US48yp7uzwyd6Z4bPxRMyK). Declined: full weight (no keyword hit could reach half).
- **3. A tolerance for near-equal weights** (gate P, UPDATE-1): two words of about the same rarity are treated alike, so a candidate passes a little below the exact half (Q4). Accepted by Christoph on 2026-12-11, "ok" (cmsg_01JFeYtwwdns7gBVg3jASaW565J6LY5qj3ab1mvdhCUFZT), to "Should UPDATE-1 add the near-equal tolerance?" (cmsg_01JFeYtwwdns7gBVg3jASaW5BxY3iPw1a8bRLy6bQVJyEN), with the gate P go for UPDATE-1 "go" (cmsg_01JFeYtwwdns7gBVg3jASaW5DT5RQDZEXWGcZyWvSrDRQX). Declined: the strict half (which single-word section survives, "spark" or "streaming" alone, would hang on a small difference in document frequency, and on a phone without the model nothing brings it back). The value of the constant (0.8) stays Proposed (Q4).
- **4. A query word no allowed section contains weighs as a word found in one section** (gate V, UPDATE-2; replaces decision 2's "left out"). Its weight is that of a word with `df` 1 and it is part of the query's total weight; no section matches it, so it adds to the total and to no section's weight. Accepted: "airflow xyzzy" no longer passes a section by keywords alone (the meaning ranking still finds the Airflow note where the model runs; a phone without the model returns nothing for it). Accepted by Christoph on 2026-12-11, "A" (cmsg_01JFeYtwwdns7gBVg3jASaW5LKcJLF6Y3n9B5tKA47Kr33), to W1 of the VERIFY-1 report (cmsg_01JFeYtwwdns7gBVg3jASaW5Sf4wPDujSMmojrbMFi3Hn7). Declined: C (the weighted rule plus the old half-of-the-words count) and keeping decision 2. Reason (VERIFY-1): with absent words left out, one incidental word decided alone (`best recipe for lasagna`: every section with `best` passed), 13 of 27 dev off-topic queries had a hit against L17a's 1; weighing them as one section gave 1 and 0. Confirmed after APPLY-2, 2026-12-11, "let's go with A" (cmsg_01JFeYtwwdns7gBVg3jASaW5Vag27HJfiqxorrwL2sdkSM): APPLY-2 found that the rule, with `N` and `df` over the sections the call may return (Q2), empties the conformance suite's two-word `filters` query (E5); the rule stays and the suite's query becomes one word. Declined: B, a word absent only when no held section has it.

## Decisions

### Q1. Where the weights come from (Proposed)

**Pick: from the keyword search itself.** minisearch already returns every document that matches any query term (it scores them all before `filter` and before Latent's `slice(0, candidates)`), and each result names the query terms it matched (`queryTerms`) and the index words it matched (`terms`). So in `KeywordIndex.search`, in the same pass that computes `matched`, count for each counted term the results in which it counts (`df`); `N` is the number of documents the search may return (Q2). No second search, no table to keep up to date, nothing new in `put`, `remove` or `move`, and the weights are always those of what the engine holds right now (a discarded document is never a result).

- **Cost per query:** one extra pass over the results already in hand (results × at most 32 terms), plus `N` (Q2: one `allow` per held note, memoized by `allowFor` in `hits.ts`). When the meaning ranking runs it already asks `allow` for every stored section, so `N` adds only a sum over memoized answers. **In keyword-only mode** (mode `keyword`, the default mode on a phone without the model, without vectors, or while the saved index loads) no meaning ranking runs and the pass of `allow` over every held note is new per query: one memoized `allow` per held note (219 on the dev vault), each an `IndexScope` decision and, with a `where`, one `facts` read for that note. Microseconds to about a millisecond on the dev vault.
- **`links.ts`** (Proposed pick): `KeywordIndex.search` always computes the weights, one shape for every caller; `links.ts` gets them and leaves them unused. Its `allow` is a lookup in its own set of candidate paths, so the extra `N` pass and the `df` counting cost it a set lookup per held note and a pass over results it already has: negligible. Considered: an option so that only `search` asks for weights (saves that negligible cost, adds a branch and a second result shape to test).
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

**Pick: BM25's IDF, `w = ln(1 + (N − df + 0.5) / (df + 0.5))`**, always above 0 for `df ≤ N`, the formula minisearch's own BM25+ uses per field. One document is one section held by the keyword index (a note with no section has its one metadata document), all fields together: a word counts as contained when the section matches it in any field. `df = 0` (no allowed section contains the term, as Q3 counts it): the term weighs as one with `df` 1, `termWeight(max(N, 1), 1)` (accepted decision 4; the `max` is Q4's edge for `N` 0).

**`N` and `df` count only the documents the search may return** (its `allow`: the index scope, the search scope and `where`). Reasons: the existing requirement "Excluded notes take no part in the cutoff" says an excluded, undecided or filtered-out note SHALL NOT be counted in any cutoff count, and a document frequency is one; and the weights then describe exactly the set the cut judges. ADR 0004 holds either way (a weight never leaves core; a pass or a fail of an allowed section reveals nothing about an excluded note), but counting allowed documents only makes it obvious. `df` comes from results that already pass minisearch's `filter` (unchanged), and `N` from `allow` over the held notes (sum of their document counts).

Consequence, recorded as finding E3: the same query can weigh its words differently inside a narrow search scope or filter (in a scope where every section says "airflow", "airflow" weighs almost nothing and the other word decides). That is the point of a weight and matches what the scope's sections hold.

Worked example (dev vault order of magnitude, `N` 856): `airflow` in 20 sections → 3.7; `used` in 150 → 1.7; total 5.4, half 2.7, pass mark with the tolerance (Q4) 0.8 × 2.7 = 2.16: `airflow` alone passes, `used` alone (1.7) does not. Two words of nearly equal rarity, `spark` 2.65 and `streaming` 3.35: total 6.0, mark 0.8 × 3.0 = 2.4, so either alone passes.

### Q3. Terms and matching (Proposed)

- **Which terms:** the counted terms as today (`queryTerms`: folded, unique, stop words removed unless all are stop words, at most 32). A term repeated in the query counts once (it is already unique).
- **When a term counts for a section** is unchanged: exact, or as the last word's prefix (3+ letters), or from 7 letters by one edit or a swap (a swapped spelling counts as the term it came from). A shorter term reached only by a typo counts neither for the section nor in `df`.
- **Its weight:** one per query term, computed once per query: `df` is the number of allowed documents in which the term counts by the rule above, whatever index word reached it. So a prefix or a 7+ letter typo weighs by the documents it reaches. Where a term reaches several index words (`lakehous` → `lakehouse`, `lakehouses`), the documents reached by any of them count once; this is pick 2's "the weight of the index word it reached", generalized to several words without picking one arbitrarily.
- **A term with `df` 0** (no allowed section contains it as counted) weighs `termWeight(max(N, 1), 1)`, the weight of a term one section contains, and that weight is part of the total (accepted decision 4); no section carries it. It is counted in `absentTerms` (Q6). Example: 100 sections, `airflow` in 10 (2.26), `xyzzy` in none (4.21): total 6.47, mark 0.8 × 3.24 = 2.59, so `airflow xyzzy` passes no section by keywords; a word in very few sections can still carry a section next to an absent word (in 2: 3.70 ≥ 3.16), as two near-equal words do. A term of 7+ letters reached by the fuzzy match has `df` above 0 and weighs by what it reaches, unchanged.
- **A short term reached only by a typo** (`koche` → `Woche`) counts for no section and has `df` 0, so it is an absent term: it weighs as one section in the total and in no section's weight (follows from decision 4). A section then needs its other words to carry close to half of the total: `koche risotto` still passes the sections with `risotto` when `risotto` is rare enough (100 sections, `risotto` in 2: 3.70 against 4.21, mark 0.8 × 3.96 = 3.16), and a section with only `Woche` never passes.
- **A section's weight** is the sum of the weights of the distinct counted terms it matches; `matched` (the count) stays alongside.

### Q4. The rule's edges (Proposed)

- **Pass:** `weight > 0 && weight >= TOLERANCE × total / 2 − EPSILON`, `TOLERANCE = 0.8`, `EPSILON = 1e-9` (weights are sums of logarithms; the epsilon keeps a mark reached exactly from failing by rounding). The tolerance is accepted (decision 3); its value 0.8 is Proposed. It is one fixed constant in `relevance.ts` next to the rule, the same at every level. A section matching no counted term (only a short typo) never passes, as today (`required` was at least 1).
- **What the tolerance keeps:** rare + common still needs the rare word (`airflow` 3.7, `used` 1.7: 1.7 < 0.8 × 2.7); two near-equal words pass either (`spark` 2.65 ≥ 0.8 × 3.0); three equal words with one matched still fail (1/3 of the total < 0.4); one word passes (its weight is the total). For two words the lighter one alone passes when it weighs at least two thirds of the heavier one.
- **One counted term:** the section's weight is the total: every section matching it passes, as today.
- **All counted terms absent:** the total is above 0 and no section carries any of it, so no keyword candidate passes, as today (every candidate matched 0 of them, or only by a short typo).
- **`N` 0** (the search may return no document; Proposed pick): there are no candidates; an absent term weighs `termWeight(max(N, 1), 1)` = `ln(4/3)` ≈ 0.29, so the total stays defined and above 0 (`termWeight(0, 1)` alone would be negative). Considered: weighing an absent term 0 when `N` is 0 (also defined, but a second special case for a ranking that is empty anyway). Test: `KeywordIndex.search` with an `allow` that refuses every note gives `entries` empty, `absent` the number of terms and `total` above 0.
- **All stop words:** they are the counted terms (unchanged) and are weighted like any word; "the who" still finds the note titled "The Who" (it matches both).
- **`Off` and `relevance: 'all'`:** no cut, unchanged (the weights are computed but unused; the keyword search runs as before).
- **`Loose` and `Strict`:** shift only the meaning thresholds, as today. The keyword rule stays the same at all three levels, so the main-spec nesting (`Strict` ⊆ `Normal` ⊆ `Loose`) and the conformance suite's count case still hold. Reason: a level that moved the half (for example 40 % at `Loose`) is a new tuning knob with its own calibration; nothing in #81 asks for it.
- **Why a constant, not a catalog number:** like the half and the epsilon, `TOLERANCE` is part of the rule, not a threshold of the model's scores (ADR 0013 puts those in the catalog); it does not change with the model and is not a level. A value other than 0.8, or none, found necessary in VERIFY's measurement is a stop for Christoph, as a retune is.

### Q5. Shapes (Proposed)

- `KeywordEntry` gains `weight: number` (the sum of its matched terms' weights) next to `matched` (kept: tests and the measurement read it).
- `KeywordIndex.search(terms, options)` returns `KeywordRanking = { entries: KeywordEntry[]; total: number; absent: number }` (`total` the query's total weight, absent terms included; `absent` the counted terms no allowed section holds, each weighed as one section). Callers: `search.ts` (passes `total` and logs `absent`), `links.ts` (reads `entries`, behaviour unchanged), `tests-model/measure-relevance.cjs`, tests.
- `relevance.ts`: `termWeight(n, df)` (the IDF, 0 for `df` 0; unchanged by decision 4: `keyword-index.ts` asks it for an absent term with `termWeight(max(N, 1), 1)`) and `passesWeight(weight, total)` (the rule) replace `requiredTerms`; `CutInput.counted` becomes `CutInput.total` (the total weight; `related` passes 0 with `keyword: null`).
- `CutCounts.keywordUnderMatched` keeps its name and now means "under the weighted pass mark" (Q4).
- Level `note`: `bestPerNote` keeps the best-ranked section per note with its `weight`, as it keeps `matched` today.

### Q6. Logging (Proposed)

| Source | Level | Line | Change | Redaction |
| --- | --- | --- | --- | --- |
| `retrieval` | debug | `Search` (in `search.ts`, where the cut runs) | adds `absentTerms` (count of counted terms with `df` 0, each weighed as one section); `keywordUnderMatched` now "under the weighted pass mark" | counts only: never a query, term, weight (per term or total), path, title or snippet |

Reason for `absentTerms`: without it a query whose rare word is a typo of a short word, or a word only an excluded note holds, looks in the log exactly like a query whose words all count, and such a word raises the mark with weight no section carries. It is a count, like `stopWords` and `ignoredTerms`. No new line, no other source. The total weight is not logged: it is a number that, with the counts, says little and invites tuning by log.

### Q7. Measurement (Proposed)

- **New queries** in `tests-model/relevance-queries.json`, group `answerable`, about 8, each with an expected first note, and a new optional field `"rare"`: the query's rare word(s). English on the dev vault: `what is airflow used for` (rare `airflow`, the issue's case), `what is snowflake used for`, `how does debezium work`, `what is terraform used for`, `what is dagster used for` (expected notes `Tools/Workflow Orchestrators/Apache Airflow.md`, `Tools/Databases/Snowflake.md`, `Tools/Data Ingestion/Debezium.md`, `Tools/Terraform.md`, `Tools/Workflow Orchestrators/Dagster.md`). German on the fixture: `Wofür braucht man einen Datenkatalog?`, `Wie funktioniert Partitionierung?`, `Was macht die Orchestrierung?` (fixture notes exist for all three; no new fixture note expected).
- **What `measure-relevance.cjs` adds:** for a query with `rare`, the keyword survivors at each level that contain none of the rare words (a section matched only by the query's common words), reported per query; the run fails that check when any is above 0 at `Normal`. **How it knows what a section contains:** a `KeywordEntry` carries no terms, so per query with `rare` the script runs a second `keywords.search(rareTerms, { allow: () => true, candidates: Infinity })` and takes the set of section keys it returns; a keyword survivor whose section key is not in that set counts as one without a rare word. The script only; nothing in `src/`.
- **A query whose `rare` check is reported only:** a query may carry `"rareCheck": "report"` (Proposed shape; absent means the check can fail the run). Its survivors without a rare word are still reported per level, but they do not fail the run. Only `q-en-03` `how does debezium work` carries it (gate V, UPDATE-2, W2 of the VERIFY-1 report): `does` (29 sections) and `work` (90) are no stop words and together weigh 5.6 of 10.5, above the mark 4.2, so 6 sections without `debezium` pass under every variant; the rule works as designed, the expected note is first, and a longer stop-word list is out (pick 0). Its query, `expect` and `rare` stay.
- **Pass mark:** no keyword survivor of `what is airflow used for` without `airflow`; the new queries' check at 0 at `Normal`, except `q-en-03`, which is reported only (above); the first-hit count at `Normal`, with `TOLERANCE` as in `relevance.ts`, not worse than L17a's on **L17a's existing 60 answerable queries** (50 first at `Normal`, against 55 at `Off`; the runs file's "50 of 55" is the same result); the 8 new queries are reported on their own (expected note first, and the `rare` check at 0 at `Normal`) and are not added to that count, so the run counts 68 answerable queries but compares 60; off-topic queries with a hit not more than L17a's (1 of 27 dev, 0 fixture); the paraphrase scenario still passes.
- **No retune here:** the thresholds, `LEVEL_STEP` and `TOLERANCE` stay. If the pass mark needs a retune, or a `TOLERANCE` other than 0.8 (or none), VERIFY stops for Christoph.
- Running it (opt-in, real model) is VERIFY's; APPLY adds the queries and the check.

### Q8. ADR (Proposed)

**None.** ADR 0008 chose minisearch's BM25+ for the ranking and keeps keyword search in memory on every device; ADR 0013 puts the cutoff's numbers in the model's catalog entry. This change alters how one rule counts, inside `relevance.ts` and `keyword-index.ts`, adds no number to the catalog (the IDF has no tuned constant; the half, the tolerance and the epsilon are the rule, Q4) and constrains no other capability.

## Architecture

All in `src/core/retrieval/` (core, no port added): `keyword-index.ts` counts `df` and `N` and builds the weights; `relevance.ts` has `termWeight` and `passesWeight`; `search.ts` wires `total` and logs `absentTerms`; `links.ts` reads `entries`. No adapter or UI file changes; in the API package only the TSDoc wording of `Match` (`keyword`) changes, with its row in `docs/api.md` (no shape, no report diff), and one line of the conformance suite: the `filters` group's query in `packages/obsidian-latent/src/testing/conformance.ts` becomes `platform` (test only, E5). `docs/architecture.md` gets one sentence where it describes the cutoff. No platform difference: no Node API, no memory kept; the same code on desktop and mobile.

## Risks / Trade-offs

- **Near-equal weights** (E1): handled by the tolerance (Q4). What remains: two words whose weights differ by more than the tolerance (the lighter under two thirds of the heavier) still cut the lighter one alone, which is the intent (it is the common word); and a tolerance too loose would let a common word back in. Mitigation: VERIFY's measurement checks the constant (first hits at `Normal`, the `rare` check at 0); another value is a stop for Christoph.
- **Weights follow the filter** (E3): a scoped search may weigh words differently from an unscoped one. Accepted (Q2).
- **A filtered search by keywords alone can come back empty** (E5): when a filter, a search scope or the index scope leaves only sections that lack one of the query's words, that word is absent for the call and no section reaches the mark. Accepted with decision 4 (pick A after APPLY-2); `relevance: 'all'`, the setting `Off` and the search panel's "Show weaker matches" bring those sections back.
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
| The conformance suite's `filters` group searches `platform pipeline` (two words) with filters that leave only the Lakehouse note, which has no `pipeline` | `conformance.ts:332`, APPLY-2 (2026-12-11) | yes: affected (no hit under decision 4, E5); its query changes to `platform` (APPLY-2's probe: 2011 pass, no `api:check` diff) |
| `tests-model/relevance-queries.json` has 103 queries (47 German) | file | yes |

### Requirement → test

| Requirement / scenario | Test |
| --- | --- |
| Rare word alone passes; common word alone does not; rare + common needs the rare one | `tests/retrieval-relevance.test.cjs` (rule on entries with weights); `tests/retrieval-search.test.cjs` (the "airflow used" corpus, end to end, `keyword` mode and default) |
| Two words of equal rarity need either; three of equal rarity, one matched, fails | `tests/retrieval-relevance.test.cjs`; `tests/retrieval-keyword-index.test.cjs` (equal `df` gives equal weights) |
| Two words of nearly equal rarity need either (the tolerance) | `tests/retrieval-relevance.test.cjs` (`passesWeight`); `tests/retrieval-search.test.cjs` (end to end) |
| One word | `tests/retrieval-relevance.test.cjs`, `tests/retrieval-search.test.cjs` |
| A word no section contains still weighs (as a word in one section) | `tests/retrieval-keyword-index.test.cjs` (`absent` 1, `total` includes the weight of a one-section word; `N` 0: `total` above 0); `tests/retrieval-search.test.cjs` (`airflow xyzzy` by keywords alone: no section) |
| A query word counts toward the weight as the keyword match reaches it: a 7+ letter typo weighs by what it reaches; a short typo neither counts nor weighs | `tests/retrieval-keyword-index.test.cjs`; `tests/retrieval-search.test.cjs` (`Lakehuose used`, `koche risotto`) |
| Weights: rarer weighs more; they follow put, remove and move; only allowed documents count | `tests/retrieval-keyword-index.test.cjs` |
| Weak band confirmed only by a passing keyword hit (not by the common word alone) | `tests/retrieval-relevance.test.cjs`, `tests/retrieval-search.test.cjs` |
| Keywords alone on a phone without the model | `tests/retrieval-search.test.cjs` (model off) |
| Logged with counts only, `absentTerms` | `tests/retrieval-search.test.cjs` with the recording log |
| No API change | `npm run api:check` (no report diff, the testing report included); the conformance suite's `filters` query is one word (`platform`), the rest of the suite, the fake and `tests/api-conformance.test.cjs` unchanged |
| A filtered search by keywords alone can be empty; with no cutoff it returns the sections (E5) | `tests/retrieval-search.test.cjs` |

Existing tests that encode the count rule and change: `requiredTerms is half, rounded up` (replaced by `termWeight` and `passesWeight` tests), `keywords: a candidate passes with at least half of the counted terms` and the weak-band test's `counted: 4` case (entries get weights, the input `total`) in `tests/retrieval-relevance.test.cjs`; the `matched` assertions in `tests/retrieval-keyword-index.test.cjs` (read `entries`, gain `weight`); `by keywords alone: … a term count of at least half` in `tests/retrieval-search.test.cjs` (its corpus checked against the weighted rule); `found` in `tests/vault-index-persist.test.cjs` (reads `entries`).

### Findings

- **E1. Near-equal weights.** The strict half with weights would cut the lighter of two almost equally rare words (by `df` 5 against 6 for example), where the count rule passed both. Fixed in this change by the tolerance (accepted decision 3, Q4); VERIFY's measurement (Q7) checks the constant 0.8. Not a gap.
- **E2. The fake keeps the word share.** A consumer that tests against `obsidian-latent/testing` sees the count rule, Latent the weighted one. Out of scope by the brief (the fake has no index); `docs/api.md` already says the fake's cutoff is its own. No gap.
- **E3. Weights follow the call's filter and search scope** (Q2). By design; noted in `AGENTS.md`'s Retrieval pitfall.
- **E4. `links.ts` also calls `KeywordIndex.search`**, which the brief did not list; it only reads `entries` after the shape change, behaviour unchanged.
- **E5. A filtered search by keywords alone can come back empty** (APPLY-2, 2026-12-11). Follows from decision 4 with `N` and `df` over the sections the call may return (Q2): when a filter, a search scope or the index scope leaves only sections that lack one of the query's words, that word is absent for the call, weighs as one section, and no section reaches the mark; a search by keywords alone (mode `keyword`, or no model on the device) then returns no hit and `cut` above 0. Example: the conformance suite's `filters` group, `platform pipeline` with `tag: data` and `owner = team-a`, leaves only the Lakehouse note, which has no `pipeline`. `relevance: 'all'` (core's `off`), the setting `Off` and the search panel's "Show weaker matches" run no cutoff and return those sections as today. Kept by Christoph's pick A (decision 4); the suite's query becomes `platform`, which keeps the group's check that filters narrow without depending on the keyword rule. Not a gap.
