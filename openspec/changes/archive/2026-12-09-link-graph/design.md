# Design: link-graph

## Context

See proposal.md for why. What exists on `main` at `84e71dc` (`0.12.0`, API `1.0.0`):

- `src/core/retrieval/` holds three services over the same deps: `SearchService` (keyword ranking `KeywordIndex.search(terms, { allow, candidates })`, vector ranking `rankVectors(store, vector, allow, cut)`, `fuse(rankings, level)`, `fillHits`), `RelatedService` and `SectionReader`. Requests are checked in `request.ts` (`validateRequest`, `validateRelated`, and `checkRanked`, which checks `limit`, `level`, `where` and `scope` and ANDs a scope's filter with `where`). `allowFor(where, { scope, vault, reader })` in `hits.ts` answers "in scope and matching the filter" once per note and request, from `VaultNotes.facts` (the metadata cache: tags, frontmatter) and `NoteReader.stamp` (mtime), so a filter needs no index.
- Each service logs through `logger.forSource('retrieval')` one debug line per call with counts and times, refusals at debug and failures at warn, and translates errors into `SearchError` codes with fixed messages.
- `src/api/latent-v1.ts` runs every call through `answer()` (the `API call` debug line, `toLatentError`, unload) and maps core answers field by field in `mapping.ts`, adding `link` from the `LinkText` port. `FEATURES` is `search`, `related`, `read-section`, `events`, `link`, `settle`, `scopes`.
- Nothing in `src/` reads `metadataCache.resolvedLinks` or `unresolvedLinks` yet. Both are public, documented names in `obsidian` 1.16.0 (`Record<string, Record<string, number>>`: source path → target path, or link text, → count).
- The fake (`packages/obsidian-latent/src/testing/fake.ts`) holds notes as Markdown and ranks by the query's words; the conformance fixture has six notes and no links. The suite already has a group called `links` (it checks the `link` field of hits).

## Goals / Non-Goals

**Goals:**

- One new call over a narrow port, so that core never sees Obsidian and the metadata-cache names live in one adapter.
- Reuse the existing request checks, filter predicate, search scopes and rankings unchanged; nothing about `search`, `related` or `readSection` changes.
- Counts that never reveal an excluded note.

**Non-Goals:**

- A graph library, a kept inverted map or any cache across calls (Q1).
- Ranking of sections: `links` is about notes.
- Anything in the query view, the MCP endpoint or Copilot Agents.

## Decisions

### Accepted picks (Christoph, 2026-12-09)

Christoph, 2026-12-09 16:58:15Z, in the link-graph BRIEF thread (message `cmsg_01JFeYtwwdns7gBVg3jASaW5BBYgRtQMhgyhqgrNEe1aVf`): "2 changes is ok, as are all the other picks". Picks 1 to 9 of `runs/link-graph.md` are accepted as recommended and are not reopened here:

1. **Split in two:** this change is L8a `link-graph` (`links` only, `0.13.0`); L8b `find-note-and-outline` gets its own change after this one merges.
2. **The call:** `links(path, { query, direction, limit, where, scope, signal })` from the metadata cache; works while the index builds and on every device; per direction at most `limit`, 20 by default, 1 to 100.
3. **Order:** without a query, mentions first; with a query, `search`'s hybrid ranking restricted to the neighbours, matches first, then the rest by mentions; hubs always last; a query never drops a neighbour.
4. **Hubs:** `degree` ≥ 30 distinct in-scope neighbours (Scry's threshold), a fixed constant, no setting; an excluded note is in no count.
5. **Privacy:** an excluded or undecided source answers `excluded`; excluded neighbours in no hit or total; `unresolved` lists the source note's own link texts that resolve to no file; `where` and `scope` narrow the neighbours as in `search`.
6. **API:** `supports('links')`; `apiVersion` stays `1.0.0`; additive only; the fake gets `control.setLinks`, the suite gets cases for links, order, hubs, unresolved and excluded notes.
7. **Logging:** source `retrieval`, one debug line per call with counts, `direction`, `queried`, `scoped` and the time; source `public-api`, the existing `API call` line for `links`. Never a path, link text or query.
8. **Out:** vault-wide orphan and broken-link reports, UI (L10), MCP (L11), Copilot Agents' `vault_note_links`.
9. **No new library, no ADR expected, no new setting.** Release-worthy: `0.13.0`, beta `0.13.0-beta.N` at gate V; light phone check.

The runs file's picks row and the brief agree; no pick differs.

### Accepted at gate P (Christoph, 2026-12-09)

Christoph, 2026-12-09, in the link-graph gate P REVIEW thread, one question at a time: Q1 "Accepted" (17:17:47Z, message `cmsg_01JFeYtwwdns7gBVg3jASaW5LZ5cqRJ6tzbzChuLn9Kukj`), Q2 to Q11 each "accepted", the last, Q11, at 17:23:49Z (message `cmsg_01JFeYtwwdns7gBVg3jASaW55JA1nysxV2jpHWzg1S7N8G`). Q1 to Q11 below are accepted as written, including: Q1 `partial` instead of `not-ready` while Obsidian resolves links; Q2 embeds count as mentions and missing attachments are listed in `unresolved`; Q4 a query loads the model as a search does; Q6 `unresolved` as `{ text, mentions }`; Q8 no real hub in the suite; Q11 no ADR.

### Q1 (accepted by Christoph on 2026-12-09). The port, the adapter, backlinks and "not resolved yet"

A new port `src/core/ports/link-graph.ts`:

```ts
export interface LinkGraphView {
  /** Resolved link targets of the file, with counts; any file type. Empty when none. */
  outgoing(path: string): ReadonlyMap<string, number>;
  /** The files whose resolved links point to this one, with their counts. */
  incoming(path: string): ReadonlyMap<string, number>;
  /** Link texts in the file that resolve to no file, with counts. */
  unresolved(path: string): ReadonlyMap<string, number>;
}
export interface LinkGraph {
  /** A view for one call; backlinks are inverted at most once per view. */
  view(): LinkGraphView;
}
```

The adapter `src/adapters/obsidian/link-graph.ts` (`ObsidianLinkGraph`) reads `metadataCache.resolvedLinks` and `unresolvedLinks` and nothing else. **Backlinks are found by inverting `resolvedLinks` once per call**, lazily on the first `incoming()` of a view, and the inverted map is dropped with the view. Picked over a kept inverted map updated on `resolve`/`deleted`/`rename` events because it is never stale, needs no event registration or lifecycle, and costs one pass over the vault's links per call (about 100,000 entries for a vault of 10,000 notes, a few milliseconds); the `Links` log line carries the time of that stage (`ms.graph`), so a kept map can follow if it shows up. Obsidian's own backlinks pane inverts the same way.

**"Not resolved yet"** (the metadata cache still reading at start): the call answers with what the graph holds and `partial: true` while `NoteReader.metadataReady()` is false (the existing signal the vault index waits on). No `not-ready` for this, because the graph is usable and fills in within seconds; a caller that needs completeness checks `partial`. Before the services are started, the call is refused `not-ready`, reason `starting`, as `related` is.

### Q2 (accepted by Christoph on 2026-12-09). What a neighbour is

- **Markdown notes only.** Every target and source goes through `IndexScope.decide`, which answers `not-markdown` for an attachment or a canvas, so they fall out with the excluded notes; no separate file-type rule in the adapter. A resolved link to an attachment is not unresolved either (it is in `resolvedLinks`, not `unresolvedLinks`).
- **Embeds count as mentions.** `resolvedLinks` counts `![[…]]` as links, as Obsidian's graph and backlinks pane do; telling them apart would need `getFileCache().embeds` per note. An embedded note is a strong connection, so counting it is the right answer as well as the cheap one.
- **A self-link is left out** (`[[#Heading]]` and `[[Note#Heading]]` from the note itself resolve to the note).
- **Both ways:** a note linked both ways is one hit in each direction, as the design types in the research say; `mentions` is per direction.
- **Unresolved** comes straight from `unresolvedLinks[source]`, every text Obsidian could not resolve (a missing note or a missing attachment), ordered by count then text, cut at `limit`, with `totals.unresolved`.

### Q3 (accepted by Christoph on 2026-12-09). Degree

`degree(n)` = the number of distinct paths `m ≠ n` in `outgoing(n) ∪ incoming(n)` for which `decide(m).inScope` holds (index scope only, so hub status does not move with `where` or `scope`). Computed per call, for every neighbour that passed the scope and the filter (the order needs `hub` before the cut), with one memo of `decide` per call shared by the neighbours and their neighbours. To keep a call's cost bounded when a neighbour is itself a huge index note, the counting for a neighbour stops at 30 while ordering (`hub` is then known), and the exact `degree` is counted only for the hits returned (at most `2 × limit`). Kept nowhere.

### Q4 (accepted by Christoph on 2026-12-09). Ranking with a query

At note level, from `search`'s own parts, restricted to the neighbours of one direction:

1. `allow = path ∈ neighbours ∧ allowFor(where)(path)`.
2. Keyword ranking: `bestPerNote(keywords.search(queryTerms(query).terms, { allow, candidates: MAX_SAFE_INTEGER }))`.
3. Vector ranking where a default search would run one (the same keyword-only check and the same fallback on an embedding failure): `bestPerNote(rankVectors(store, vector, allow, MAX_SAFE_INTEGER))`.
4. `fuse(rankings, 'note')`; matches in that order with its score, then the others by `mentions` desc, then path; then the hubs split the same way.

**The keyword-only check is shared, never copied.** Today it is the method `SearchService.keywordOnlyReason()` (`src/core/retrieval/search.ts`, over `vaultIndex.status()`, `queryEmbedder.unavailable()` and `store.counts()`), and `LinksService` does not depend on the search service. It moves into an exported function in `search.ts`, `keywordOnlyReason({ vaultIndex, queryEmbedder, store })`; `SearchService.keywordOnlyReason()` delegates to it (its existing tests stay unchanged) and `LinksService` calls it with its own deps.

**The query is embedded once per call** and both directions use the same vector. A query **loads the model as a search does** (pick 3 asks for `search`'s hybrid ranking; a caller that wants no model load leaves the query out). The answer says what ran in `mode`, reusing `SearchMode`'s values (`hybrid` or `keyword`; `semantic` never, as there is no `mode` option), and only when a query was given. `score` is present on every neighbour the ranking found, in (0, 1] as in `search`: in keyword mode the neighbours the query terms match, in hybrid mode also every neighbour with a stored vector, as `search` ranks with no minimum similarity; the rest form the mentions tail without a score (W1 of VERIFY-1; scores as built, no similarity cut, accepted by Christoph on 2026-12-09, "go UPDATE-2", message `cmsg_01JFeYtwwdns7gBVg3jASaW5U6PT3AqXBC5ZZTDEmxwszR`). The order logic lives in a pure function in `links.ts` (`orderNeighbours`), tested on its own.

### Q5 (accepted by Christoph on 2026-12-09). Filters and scope on neighbours

Validation reuses `checkRanked`'s pieces through a new `validateLinks(path, options, rules)` in `request.ts` (the same `RequestRules`: `isReturnable`, `scopeFilter`), so `where` and `scope` are checked and ANDed exactly as for `search`. `checkRanked` checks a `level` today, which links has not: it gets an optional `level` (or the `limit`/`where`/`scope` part is split into a helper it calls), without changing what `validateRequest` and `validateRelated` accept. Matching reuses `allowFor` unchanged: its metadata comes from `VaultNotes.facts` (the metadata cache) and `NoteReader.stamp`, never from the keyword index, so it works while the index loads. A neighbour whose metadata Obsidian has not read yet is undecided for the index scope already (`pending`) and is left out; a filter answer that is unknown leaves the note out, as in `search`. The answer is then `partial` (Q1). `unresolved` is not filtered: it names no note.

### Q6 (accepted by Christoph on 2026-12-09). Response shape

Core and API alike (API types with `readonly`):

```ts
type LinkDirection = 'out' | 'in' | 'both';
interface LinksOptions { query?: string; direction?: LinkDirection; limit?: number; where?: Filter; scope?: string; signal?: AbortSignal }
interface LinkHit { path: string; title: string; link: string; mentions: number; degree: number; hub: boolean; score?: number }
interface UnresolvedLink { text: string; mentions: number }
interface LinksResponse {
  outgoing: LinkHit[]; backlinks: LinkHit[];
  totals: { outgoing: number; backlinks: number; unresolved: number };
  unresolved: UnresolvedLink[];
  partial: boolean;
  mode?: SearchMode; // only with a query
}
```

- A plain **`path`**, not a `Locator`: a link hit is always a whole note, and `readSection({ path })` takes it as is.
- **`unresolved` as `{ text, mentions }`**, not plain strings as the research sketched: the linter wants how often a missing page is wanted, and an object can grow fields within v1.
- **`totals` after `where` and `scope`** (what the caller could page through), and both arrays and totals always present: a direction not asked is `[]` and `0`.
- `LinkDirection` is a closed type (like `SearchLevel`); `mode` reuses `SearchMode`.
- `link` comes from the `LinkText` port in `mapping.ts`, as on every hit.

### Q7 (accepted by Christoph on 2026-12-09). Errors and limits

`invalid-argument` for: a path that is not a non-empty string; options that are not an object; a `direction` not in the set; a `limit` not an integer in 1–100; a `query` that is given but not a string of 1 to 1,000 characters after trimming (the search limits and `QUERY_TOO_LONG_MESSAGE`; `undefined` means no query); a bad `where` or `scope` (the existing messages). Then `not-ready` `starting`; then the source: `decide(path)` first (`not-markdown` → `not-found`, any other out → `excluded`, also when no note exists at that path, for example a missing `.md` path under an exclude rule, or one that a tag or property rule leaves `pending`), then `VaultNotes.exists(path)` (`not-found`, only for a missing note the index scope lets through), in the order `related` and the section read use. `aborted` between stages. No other `not-ready`: the graph needs no index and no model (a query falls back). `backend-failed` never reaches the caller: an embedding failure falls back to keywords and logs at warn, as a default search does. Messages are the existing fixed ones and never hold the path, the query, a link text or a filter.

### Q8 (accepted by Christoph on 2026-12-09). Fake and suite

- **Fake:** `FakeLinks = Record<source, { out?: Record<target, count>; unresolved?: Record<text, count> }>`, in `FakeLatentOptions.links` and `control.setLinks(links)` (replaces all). It does not parse links from the Markdown, as it does not imitate Obsidian's link names; a target that is not a held `.md` note is left out (an attachment). It inverts per call, computes `degree` from the same map, orders by mentions, ranks a query by its own word match over the note's words (matches first, by score; never drops), hubs last at 30, applies `where` and `scope` with its own `compileFilter` and `scopeFilter`, and `checkLinks` in `testing/requests.ts` mirrors Latent's checks. `failNext` and `unload` apply. `partial` follows the fake's status as for search.
- **Fixture:** a new field `ConformanceFixture.links` in Obsidian's shape (`resolved` and `unresolved` per source), the notes' text unchanged so no existing case moves:
  - `Notes/Lakehouse.md` → `Notes/Pipeline.md` 2, `Notes/Plain.md` 1, `Private/Secret.md` 1, `Notes/diagram.png` 1, itself 1; unresolved `Missing page` 2, `Other gap` 1.
  - `Notes/Pipeline.md` → `Notes/Lakehouse.md` 1; `Projects/Plan.md` → `Notes/Lakehouse.md` 1, `Notes/Pipeline.md` 1; `Latent DE/Datenqualität.md` → `Notes/Lakehouse.md` 1; `Private/Secret.md` → `Notes/Lakehouse.md` 1, `Projects/Plan.md` 1.
- **Suite:** a new group `link-graph` (the name `links` is taken by the link-field group) behind a new gap `links` (`supports('links')`). Expected answers follow from the fixture: Lakehouse's outgoing are Pipeline (2) then Plain (1), totals 2; backlinks Pipeline, Plan, Datenqualität (total 3); unresolved two texts; Lakehouse's `degree` 4 (Secret left out); a `query` keeps the sets and totals; `where: { folder: 'Projects' }` and the scope `Projects` leave only Plan as backlink; `limit: 1`; `direction: 'in'`; `links(SECRET)` → `excluded`; `links('Notes/Nowhere.md')` and `links('Notes/diagram.png')` → `not-found`; bad direction, limit, query and scope → `invalid-argument`; `hub === degree >= 30` and no hub before a non-hub; plain JSON and allowed keys. A hub cannot occur in a six-note fixture: hubs are proven in core and fake unit tests (a finding, below).
- **Latent's backend** in `tests/helpers/conformance-backend.cjs` gets the real `ObsidianLinkGraph` over a fake `metadataCache` built from `fixture.links` (as it already uses the real `ObsidianLinkText`), and a `LinksService` over the same deps. No `control` is needed: links are fixed per backend.

### Q9 (accepted by Christoph on 2026-12-09). Spec

- `retrieval` delta, ADDED (15): a note's links come from Obsidian's link graph; only notes are neighbours; per direction within the limit; unresolved links; order by mentions, hubs last; a hub has thirty or more neighbours; a query only orders; the answer says which ranking ran; links answer without the index; excluded or undecided notes never show; filters and scopes narrow; an invalid request is refused; a call can be stopped and fails with a stable code; links calls log counts and times; links logs never carry paths or link texts.
- `public-api` delta, ADDED (4): links through the API; the fixed shape of a links answer; the fake answers links; the suite checks links. MODIFIED (2): "The API says what it supports" (adds `links`; its scenario "A feature of a later version" used `supports('links')` and now uses `outline`; a scenario for `links` added; every other scenario kept) and "API calls are logged without content" (adds "link texts"; the per-call counts for `settle` and `scopes`, which the requirement text listed, now stand only in their scenarios, which already said the same, because `openspec validate --strict` refuses a requirement text over 500 characters; every scenario kept, one for `links` added).
- Not modified: "Excluded notes never reach a caller" and "The API answers only with plain data" already cover every call by their wording; the new requirements repeat what links adds.

### Q10 (accepted by Christoph on 2026-12-09). Docs

- `docs/api.md`: a section "Links" with an example (`if (v1.supports('links'))`, `await v1.links(path, { direction: 'out', query })`, reading `outgoing`, `hub`, `unresolved`), the order rules (mentions, query only orders, hubs last), totals and `partial`, privacy (excluded neighbours in no count), that `links` and `related` answer different questions, and the fake's `links` and `control.setLinks`.
- `AGENTS.md`: the status line gains `link-graph`; a pitfall line: `metadataCache.resolvedLinks` and `unresolvedLinks` are read only in `src/adapters/obsidian/link-graph.ts`, re-check them after an Obsidian update with `tests/obsidian-link-graph.test.cjs` and the backlink count of one note in the dev vault; the "Privacy boundary" line gains "never counted" (a count can reveal a note).
- `docs/architecture.md`: the port and adapter rows, `links.ts` in the retrieval table, the API row, the "Today" line.

### Q11 (accepted by Christoph on 2026-12-09). No ADR

"A count never includes an excluded note" constrains later calls and the MCP endpoint, but it is the privacy boundary of ADR 0004 and AGENTS.md ("never read, embedded, stored, returned or served") applied to counts, not a new decision. It goes into the AGENTS.md privacy pitfall (Q10) and the retrieval spec, not an ADR. If the maintainer sees it as a rule of its own, it becomes ADR 0012 in an UPDATE.

### Where the code goes

| Path | What |
|---|---|
| `src/core/ports/link-graph.ts` (new) | `LinkGraph`, `LinkGraphView` |
| `src/adapters/obsidian/link-graph.ts` (new) | `ObsidianLinkGraph` over `metadataCache.resolvedLinks` / `unresolvedLinks` |
| `src/core/retrieval/links.ts` (new) | `LinksService` (`start`, `links`), `orderNeighbours`, `HUB_DEGREE = 30` |
| `src/core/retrieval/search.ts` | `keywordOnlyReason(deps)` as an exported function; `SearchService.keywordOnlyReason()` delegates to it (Q4) |
| `src/core/retrieval/request.ts` | `validateLinks`, `checkRanked` without `level` for links (Q5), `LinksOptions`, `LinksRequest`, `LINK_DIRECTIONS`, `DEFAULT_LINKS_LIMIT = 20` |
| `src/api/latent-v1.ts`, `mapping.ts` | `links` through `answer()`, `mapLinks`; `FEATURES` gains `links` |
| `src/main.ts` | one `ObsidianLinkGraph`, one `LinksService` over the shared retrieval deps, started with the others |
| `packages/obsidian-latent/src/` | `v1.ts` types, `index.ts` exports, `testing/` fake, requests, fixture, suite |

No new top-level `src/` folder, so no new lint block or architecture fixture. The adapter imports `obsidian` types only; nothing in it is desktop-only, so it runs on mobile unchanged.

### Libraries

| Library | Decision | Reason |
|---|---|---|
| `graphology` (or any graph library) | Rejected | Obsidian already keeps the graph; one note's neighbours and their degrees need no graph algorithm, and a second copy of the graph would cost memory and staleness |
| Scry's ranking (Go) | Idea only | Query orders, hubs last at degree 30; no code taken |
| `minisearch`, the vector ranking, `fuse` | Reused | The existing rankings, restricted with `allow` |

No dependency is added or changed.

### Log points

| Source | Level | Line | Details | Redaction |
|---|---|---|---|---|
| `retrieval` | debug | `Links` | `direction`, `limit`, `queried`, `scoped`, `filters` (kinds), `mode` (or `mentions`), `outgoing`, `backlinks`, `unresolved`, `hubs` (returned), `totals` (counts), `dropped` (hits that failed the second scope check), `partial`, `modelLoaded`, `ms` (`graph`, `filter`, `embed`, `rank`, `total`) | counts and kinds only |
| `retrieval` | debug | `Links refused` | `code`, `reason` (only `not-ready`), `direction` (once valid) | no input |
| `retrieval` | warn | `Links failed` | `code`, `kind` (the error's name); also an embedding failure that fell back to keywords, as `Search failed` does | never the message |
| `public-api` | debug | `API call` | `call: 'links'`, `ms`, `outgoing`, `backlinks`, `unresolved` (or `code`, `reason`) | existing line |

Logged where the call ends or its error is translated, through the `Log` the related and read calls already get. The adapter logs nothing. Never a path, a link text, a heading, the query, a scope name or a filter value.

### Platforms

Same on Windows, macOS, Linux, iOS and Android: the metadata cache exists everywhere and the adapter uses no Node or Electron API. A query ranks by meaning only where the device embeds (index and model on this device), else by keywords; the set of neighbours is the same on every device.

## Risks / Trade-offs

- [Inverting `resolvedLinks` per call is O(all links)] → measured in `ms.graph`; a few ms for 10,000 notes. A kept map is a later change if a vault shows it.
- [A neighbour with thousands of neighbours makes degree expensive] → counting stops at 30 while ordering; exact only for the returned hits.
- [`resolvedLinks` is incomplete right after start] → `partial: true` while `metadataReady()` is false.
- [Obsidian changes the shape of the two maps] → `tests/obsidian-link-graph.test.cjs` pins the shapes the adapter reads, and AGENTS.md says to re-check after an update.
- [A query loads the model, which a caller may not expect from a graph call] → documented in `docs/api.md`; without a query no model is touched.
- [A count could reveal an excluded note] → excluded and undecided notes are left out before anything is counted, in totals and degree alike, and the suite checks it.

## Migration Plan

None: no stored data, no setting. Rollback is reverting the change; callers that checked `supports('links')` simply stop calling it.

## Evidence

**Facts checked on 2026-12-09:**

- `origin/main` is `84e71dc` (PR 24, `0.12.0`); local `main` was at `69d79f2` and was fast-forwarded; `feat/link-graph` cut from `84e71dc`. No `feat/link-graph` branch, no open PR, no `0.13.0*` tag existed.
- `FEATURES` in `src/api/latent-v1.ts` is `search`, `related`, `read-section`, `events`, `link`, `settle`, `scopes`; `API_VERSION` is `'1.0.0'`.
- No file in `src/` reads `resolvedLinks` or `unresolvedLinks`. `node_modules/obsidian/obsidian.d.ts` (1.16.0) declares both as `Record<string, Record<string, number>>`, public, and the `resolve` / `resolved` events.
- `KeywordIndex.search` takes `allow(path)` asked before the list is cut; `rankVectors` takes `allow` too.
- `allowFor` reads `VaultNotes.facts` and `NoteReader.stamp`, not the keyword index.
- `IndexScope.decide` answers `not-markdown` for a non-Markdown path and `pending` while metadata is missing.
- The public-api spec's scenario "A feature of a later version" uses `supports('links')` and must change (MODIFIED).
- The suite already has a group named `links`; the new group is `link-graph`.
- `npm test` on the branch base: 1,585 tests pass.

**Requirement → test:**

| Requirement | Test |
|---|---|
| Links come from Obsidian's link graph | `tests/retrieval-links.test.cjs` (out, in, attachment, self-link, both ways); `tests/obsidian-link-graph.test.cjs` (adapter, inversion) |
| Per direction within the limit | `tests/retrieval-links.test.cjs` (limit, totals, `direction`) |
| Unresolved links | `tests/retrieval-links.test.cjs`; suite `link-graph` |
| Order by mentions, hubs last | `tests/retrieval-links.test.cjs` (`orderNeighbours`) |
| A hub has thirty or more neighbours | `tests/retrieval-links.test.cjs` (29, 30, excluded not counted, filter does not change degree) |
| A query only orders | `tests/retrieval-links.test.cjs` (keyword only, hybrid, sets equal, score only on matches, `mode`) |
| Links answer without the index | `tests/retrieval-links.test.cjs` (no vectors, model missing, loading, `metadataReady` false → partial, not started) |
| Excluded or undecided notes never show | `tests/retrieval-links.test.cjs` (source excluded, pending, not-markdown, missing; neighbour excluded and pending in no hit, total or degree; second check); suite `link-graph` |
| Filters and scopes narrow | `tests/retrieval-links.test.cjs`, `tests/retrieval-request.test.cjs` (`validateLinks`) |
| Invalid requests, stopping | `tests/retrieval-request.test.cjs`, `tests/retrieval-links.test.cjs` (abort) |
| Logging | `tests/retrieval-links.test.cjs` with the recording log (source, level, no path, link text, query) |
| Links through the API | `tests/api-v1.test.cjs` (shape, plain JSON, a changed answer, codes, unload, `API call` line) |
| The API says what it supports | `tests/api-v1.test.cjs`, suite `surface` |
| Fake and suite cover links | `tests/api-fake.test.cjs`, `tests/api-fake-requests.test.cjs`, `tests/api-conformance.test.cjs`, `tests/api-conformance-catches.test.cjs` |

## Open Questions

None. Q1 to Q11 were accepted by Christoph at gate P on 2026-12-09 (see "Accepted at gate P").

## Findings (for the report, not filed as gaps)

- **Hubs cannot be shown in the conformance fixture** (six notes): the suite checks that `hub` agrees with `degree` and the hubs-last order only generically; a hub is proven in core and fake unit tests. Belongs here (accepted limitation) or to a later fixture extension.
- **Vault-wide orphans and broken links** (pick 8): the wiki linter would call `links` per page; a vault-wide report is a call of its own, later (L10 or a linter change).
- **Section targets** (`[[Note#Heading]]`, block refs): Obsidian's `resolvedLinks` is per file, so `links` cannot say which section is linked; would need `getFileCache().links` per note. Later, if a consumer asks.
- **The query view** (L10) could show `links` next to "Show related notes".
