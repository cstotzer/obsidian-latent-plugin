# Design: search-cutoff-api

## Context

`search-cutoff` (`0.16.0`, PR 28) made `search` and `related` drop hits that are not close enough. Core already knows, per answer, how each hit passed (`SearchHit.band`: `strong`, `weak`, `keyword`; absent at `Off`) and how many candidates the cutoff dropped (`SearchResponse.cut`, `0` at `Off`), in `src/core/retrieval/search.ts` and `related.ts`. Both read the level only from `deps.cutoff()`, the user's "Result cutoff". `mapHit` and `mapResponse` in `src/api/mapping.ts` copy fields by name, so neither the band nor `cut` reaches a caller (VERIFY-1 of `search-cutoff` confirmed it through `api.v1`), and no caller can choose a level. The search panel, built only on `api.v1`, shows "No matching notes." for every empty answer.

This change exposes what core knows, additively inside `apiVersion` `1.0.0`, and lets the panel use it.

## Goals / Non-Goals

**Goals:**
- A per-call level `relevance` on `search` and `related`; `Hit.match`; `SearchResponse.cut`; `supports('relevance')`.
- The fake and the conformance suite in the same change.
- The panel tells "nothing close enough" from "nothing at all" and offers the weaker matches.
- `API call` logs the level asked and `cut`.

**Non-Goals:**
- The MCP tools (L11), Kinetic's tools, the two dialogs, `links`, `findNote`, `readSection`.
- The raw similarity or a threshold in any result (ADR 0013).
- Any change to the cutoff rules, the thresholds, the setting, `apiVersion` or the types package's version.

## Accepted picks

- **Pick 3, accepted by Christoph on 2026-12-09** (PM runs file `search-cutoff`, "picks" row; issue kinetic-changes #80, "Decided: picks 3 and 4 as recommended"): expose a band (`match`) and a `cut` count, not the raw cosine. Declined: an optional `similarity` field.
- **Pick 4, accepted by Christoph on 2026-12-09** (same): a per-call `relevance` option (`all` / `loose` / `normal` / `strict`) in the API, later in the MCP tools. Declined: the user's setting only.
- **Pick 9, accepted by Christoph on 2026-12-10** ("a", to "What should `match` say when nothing is cut?"): `match` and `cut` are absent when no cutoff ran (`relevance: 'all'`, or the setting at `Off`). Declined: bands as if `Normal` had run plus a value `below`. Settles `search-cutoff` finding F2; adding bands under `all` later stays additive.
- **Pick 10, accepted by Christoph on 2026-12-10** ("a", to "When should the search panel show 'Show weaker matches'?"): only when the answer is empty and something was cut (`cut > 0`). Declined: also under a short list ("Show 12 weaker matches"). Settles finding F7 with the empty text "No notes match closely enough."

## Decisions (accepted by Christoph on 2026-12-10)

Christoph accepted Q1 to Q8 as proposed: "accept all pick" (2026-12-10, cmsg_01JFeYtwwdns7gBVg3jASaW51Q8qVtQQgpRecdgrXpBwg3).

### Q1. Names and values (accepted by Christoph on 2026-12-10)

- Option `relevance?: Relevance` on `SearchOptions` and `RelatedOptions`; `type Relevance = 'all' | 'loose' | 'normal' | 'strict'`, exported, **closed**. Input enums of the contract are closed (`SearchMode`, `SearchLevel`): a caller may only send what the backend knows, and a later value widens the input type, which stays additive.
- `Hit.match?: Match`; `type Match = 'strong' | 'weak' | 'keyword' | (string & {})`, exported, **open** (a result enum, like `MatchedOn` and `IndexState`). The doc comment says: treat an unknown value like `strong` (it passed the cutoff; only `weak` asks for care).
- `all`, not `off`, in the API: a caller reads "all hits" as what it gets; core keeps `off` for the setting. `request.ts` maps `all` to core's `off`. Two names for one level is the price; the `public-api` log line shows the caller's word, the `retrieval` line core's.
- `Feature` gains `'relevance'` (the option, both fields, one name: a caller that supports one uses all three).
- Doc comments name no number (ADR 0013): `strong` "close in meaning", `weak` "a little less close in meaning, and it shares words with the query", `keyword` "it shares most of the query's words".

Rejected: `cutoff` as the option name (reads as a number); `'off'` in the API (reads as "switch the feature off", not "give me everything").

### Q2. What `cut` counts (accepted by Christoph on 2026-12-10)

- As core counts it today: distinct candidates (sections, or notes at level `note`) that a ranking held and the cutoff dropped from every ranking. `0` is present whenever a cutoff ran; absent when none ran (pick 9).
- **Not** what `limit` dropped: core counts before fusion and the limit (`cutRankings`), and `fillHits`' later drops (scope re-check, unreadable note) are not counted either. `cut` means "not close enough", never "did not fit".
- Only in-scope candidates: the rankings run behind `allowFor` (index scope and the call's filter, `pending` out), so an excluded or filtered-out note never enters `cut` (ADR 0004; main-spec requirement "Excluded notes take no part in the cutoff").
- Caveat for callers (docs, finding G1): the candidate pool grows with `limit` (`candidateCount(limit)`), so `cut` can differ between two calls that differ only in `limit`. `docs/api.md` says to read `cut > 0` against `0`, not to compare numbers.

### Q3. The per-call level in core (accepted by Christoph on 2026-12-10)

- `SearchOptions` and `RelatedOptions` in `src/core/retrieval/request.ts` get `relevance?: 'all' | 'loose' | 'normal' | 'strict'`; `validateRequest` and `validateRelated` refuse any other value with `invalid-argument` (a fixed message, no input in it) and put `cutoff: CutoffLevel | null` on `SearchRequest` and `RelatedRequest` (`all` → `off`; absent → `null`).
- `search.ts` and `related.ts`: `const relevance = request.cutoff ?? deps.cutoff()`. Everything after that is unchanged, so `all` behaves exactly as `Off` (stop words counted, no cut, no band, `cut` 0) and the main-spec level rules (nesting, related to a note or section with the drop only) hold for a per-call level as for the setting.
- The `Search` and `Related` debug lines keep their field `relevance`: it is the level that ran, now possibly from the call. No `relevanceAsked` field: the `public-api` line has it.
- Core's `SearchResponse.cut` becomes `cut?: number`, absent when no cutoff ran, so `mapResponse` can tell `Off` from a cutoff that dropped nothing (both are `0` today). It is core-only; its readers, the two dialogs (`search-modal.ts`, `related-modal.ts`), change `cut > 0` to `(cut ?? 0) > 0` (TypeScript refuses a comparison with a possibly undefined number) and behave as before; their tests are re-run unchanged. `band` is already absent at `Off`.

### Q4. The fake (accepted by Christoph on 2026-12-10)

- `FakeLatentOptions.relevance?: Relevance`, the user's level as the fake applies it when a call names none. **Default `all`**, so the tests of callers written before this change (Kinetic's) keep their hits; a caller that wants Latent's default passes `'normal'`. (Real Latent's default is `Normal`; the fake documents the difference.)
- The rule, by shared words (the fake has no vectors). For a query or a related text: `f` = share of the query's distinct words a section holds. `strict`: `f = 1` passes as `strong`. `normal`: `f ≥ 1/2` as `strong`. `loose`: `f ≥ 1/2` as `strong`, `0 < f < 1/2` as `weak`. For a note or section target, `f` is taken relative to the best candidate's share (`strict` ≥ 3/4 of it, `normal` ≥ 1/2, `loose` any), all `strong`, as core's related to a note has no weak band. Without search by meaning (`semantic: false` or `mode: 'keyword'`) every passing hit is `keyword` and nothing is `weak`.
- `cut` = candidates (sections, or notes at level `note`) that shared at least one word and passed at no level asked; counted before `limit`.
- `relevance` is checked in `testing/requests.ts` like `mode`. Documented in `docs/api.md`, "The fake".

### Q5. The conformance cases (accepted by Christoph on 2026-12-10)

A group `relevance` with the need `relevance` (new `ConformanceGap` value, skipped when listed, failing with "list 'relevance' in unsupported" when missing). On one fixture query, at `limit` 100:
- `supports('relevance')` is true;
- an unknown level (`'loud'`) rejects `invalid-argument` in `search` and `related` (`{ text }`);
- under `all`: no hit has `match`, the answer has no `cut`;
- under `loose`, `normal`, `strict`: every hit has a non-empty string `match`; `cut` is a whole number ≥ 0;
- counts: `all` ≥ `loose` ≥ `normal` ≥ `strict` (main-spec nesting; with `limit` 100 the fixture never reaches the limit);
- a query no fixture note holds answers (no error) at every level.

The shape case's allowed keys grow by `match` (hit) and `cut` (answer); a key the contract does not name still fails.

**Not in the suite:** "an off-topic query returns `[]` with `cut > 0`". Whether a query is cut depends on the backend's vectors and thresholds, so it cannot hold for every backend (a backend with a very loose model passes it); it is tested against Latent's fixture backend with fixed vectors (`tests/api-v1.test.cjs`) and against the fake (`tests/api-fake.test.cjs`).

### Q6. The search panel (accepted by Christoph on 2026-12-10)

- Only through `api.v1` (`src/api/contract.ts` re-exports `Match` and `Relevance` as types). The panel does not ask `supports('relevance')`: it runs against its own plugin's `api.v1`, which always has it.
- `ViewAnswer` gets `cut: number` (0 when absent) and `weaker: 'offer' | 'running' | 'shown' | null`; `HitRow` gets `weak: boolean` (`match === 'weak'`).
- Empty answer, no error: `cut > 0` and not already weaker → "No notes match closely enough." and a `<button>` "Show weaker matches" (native button: focusable, Enter and Space, named by its text; default style, no call-to-action colour). Else "No matching notes.".
- The button calls `showWeaker()`: the same query, chips and scope, `relevance: 'all'`, through the same abort path as a typed search; while it runs the button is disabled and reads "Searching…"; its answer replaces the empty state. It holds for this query only: any new search (typing, a chip, the scope, a re-run after `not-ready`) names no `relevance`. Not in the view state (`workspace.json`): a reload goes back to the setting.
- A weak hit: the score bar gets the class `is-weak` (muted with `--text-faint` in `styles.css`), same length rule, no number, no word "weak" (a muted bar is enough in a list ranked by score; a word would read as a warning). Hits under `all` have no `match` and look as today. "Notes named like this" are unchanged.

### Q7. Logging (accepted by Christoph on 2026-12-10)

| Source | Level | Line | Change | Redaction |
| --- | --- | --- | --- | --- |
| `public-api` | debug | `API call` (`search`, `related`) | adds `relevance` (the level asked, only when the call named a valid one) and `cut` (only when the answer has it) | the level is one of four fixed words; an invalid value is never logged (the refusal line has only `code`) |
| `retrieval` | debug | `Search`, `Related` | none; `relevance` is the level that ran, now possibly from the call | unchanged |
| `query-view` | — | — | no log point | — |

`answer`'s `details` type in `latent-v1.ts` widens to `Record<string, number | boolean | string>` for `relevance`. Never a query, term, filter value, path, title, snippet or per-hit value. Each change is tested with the recording log fake.

### Q8. ADR (accepted by Christoph on 2026-12-10: no ADR)

ADR 0013 already says callers pick a level, never a number, and results carry no threshold; ADR 0010 and ADR 0011 cover additive growth inside `1.0.0` with `supports()`. Nothing here constrains a future change beyond them. No ADR.

## Libraries

| Need | Choice | Why |
| --- | --- | --- |
| Any | none | The change maps, checks and renders fields that exist; no library considered necessary. |

## Platform differences

None. The panel's empty state and button show in the right drawer on a phone the same way; no Node or Electron API is touched.

## Risks / Trade-offs

- `all` and core's `off` are two names for one level → documented in `request.ts` and `docs/api.md`.
- The fake's default `all` differs from Latent's `normal` → chosen so existing caller tests do not change; documented.
- `cut` depends on `limit` (Q2) → documented as a flag, not a measure.
- Core's `SearchResponse.cut` becomes optional (Q3) → core only; the dialogs get a one-expression change with no visible effect, guarded by their unchanged tests.

## Evidence

### Facts checked on 2026-12-10 at `2833ee3`

| Fact | Where |
| --- | --- |
| `CUTOFF_LEVELS = ['off','loose','normal','strict']`, `Band = 'strong' \| 'weak' \| 'keyword'` | `src/core/retrieval/relevance.ts` |
| `SearchHit.band?` absent at `Off`; `SearchResponse.cut` a number, `0` at `Off`; level from `deps.cutoff()` only | `search.ts` (`run`), `related.ts` (`run`) |
| `cut` counted in `cutRankings` before fusion and limit, over candidates behind `allowFor` (scope + filter) | `relevance.ts`, `hits.ts` |
| `mapHit` copies `locator, title, link, snippet, score`; `mapResponse` `results, partial, mode` | `src/api/mapping.ts` |
| `FEATURES` has 10 names, no `relevance`; `API_VERSION` `1.0.0` | `src/api/latent-v1.ts`, `testing/fake.ts`, `testing/conformance.ts` |
| Input enums closed (`SearchMode`, `SearchLevel`), result enums open (`MatchedOn`, `IndexState`) | `packages/obsidian-latent/src/v1.ts` |
| The fake ranks by shared words, keeps any share > 0 | `testing/fake.ts` (`rank`) |
| The panel shows `NO_MATCH` for any empty answer; bar from `ratio` | `src/ui/query-view/render.ts`, `controller.ts` |
| Shape case checks allowed keys | `testing/conformance.ts` |

### Requirement → test

| Requirement | Test |
| --- | --- |
| public-api: Search and related take a cutoff level | `tests/api-v1.test.cjs`, `tests/retrieval-request.test.cjs` |
| public-api: A hit says how it passed | `tests/api-mapping.test.cjs`, `tests/api-v1.test.cjs` |
| public-api: An answer says how many were dropped | `tests/api-mapping.test.cjs`, `tests/api-v1.test.cjs` (fixed vectors: `[]` with `cut > 0`; excluded not counted) |
| public-api: The fake applies a cutoff | `tests/api-fake.test.cjs`, `tests/api-fake-requests.test.cjs` |
| public-api: The suite checks the level | `tests/api-conformance.test.cjs`, `tests/api-conformance-catches.test.cjs` |
| public-api: supports; logging | `tests/api-v1.test.cjs` (recording log) |
| retrieval: A call names its own level | `tests/retrieval-search.test.cjs`, `tests/retrieval-related.test.cjs`, `tests/retrieval-request.test.cjs` |
| query-view: weaker matches; weak hit; empty texts | `tests/query-view-controller.test.cjs`, `tests/query-view.test.cjs` |

### Findings (no new known gaps; each with where it belongs)

- **G1 (this change, docs):** `cut` depends on `limit` (Q2); `docs/api.md` says so.
- **G2 (L11):** the MCP tools take `relevance` and return `match` and `cut`, and their descriptions say an empty list with `cut > 0` means "nothing close enough" (with `search-cutoff` F5).
- **G3 (Kinetic, later):** Kinetic's tools can pass `relevance` and react to `[]` with `cut > 0` (retry with `all` or tell the user); its fake-backed tests keep working because the fake defaults to `all`.
- **G4 (later, query-view):** the panel's line for a short list with weak hits (declined option of pick 10) stays open as an idea, not a gap.

## Open Questions

None. Q1 to Q8 above were accepted by Christoph on 2026-12-10 ("accept all pick", cmsg_01JFeYtwwdns7gBVg3jASaW51Q8qVtQQgpRecdgrXpBwg3).
