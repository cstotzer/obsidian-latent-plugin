# Proposal: link-graph

## Why

Obsidian keeps the link graph of the vault but gives no ranking and no privacy boundary: a plugin that reads `metadataCache.resolvedLinks` itself sees every note, excluded ones included, and would have to re-implement Latent's index scope. Copilot Agents' agents want "what is this note connected to, most relevant first" (its tool `vault_note_links`), and the wiki linter wants the links of a page that point to no note (missing pages). A **`links`** call answers that from Obsidian's graph, inside the user's index scope, with an optional query that only orders the neighbours, and with hub notes last, so that a link to a giant index note does not crowd out the useful ones. `related` stays the other question: "what is about the same thing", linked or not.

This change is L8a of the roadmap. L8 was split at its brief (Christoph, 2026-12-09): `link-graph` (this change, `links` only) first, then `find-note-and-outline` (L8b: `findNote` and `readSection(…, { outline: true })`) in a change of its own after this one merges.

## What Changes

- A new call **`links(path, { query?, direction?, limit?, where?, scope?, signal? })`** answers a note's outgoing links and its backlinks from Obsidian's link graph, and the link texts in the note that resolve to no file.
- **Neighbours are notes.** Each neighbour is a hit with `path`, `title`, `link` (Obsidian's link text, as on every hit), `mentions` (how often the source links it, or it links the source), `degree` (its distinct in-scope note neighbours) and `hub` (`degree` 30 or more, a fixed constant, no setting). Links to attachments and canvases are left out, a self-link is left out, embeds count as mentions.
- **Directions and limits.** `direction` is `out`, `in` or `both` (default `both`); each direction returns at most `limit` hits (20 by default, 1 to 100), with `totals` per direction counted after `where` and `scope`. `unresolved` lists the source note's own unresolved link texts with how often each is written, most first, at most `limit`, with their total.
- **Order.** Without a query: most mentions first. With a query: the hybrid ranking of `search` (by meaning where the device embeds, else by keyword) restricted to the neighbours: neighbours that match come first by rank, then the rest by mentions. Hubs always last. A query only orders and never drops a neighbour; the answer says which ranking ran (`mode`, only with a query) and gives a `score` only to the neighbours the ranking found (in hybrid mode every neighbour with a stored vector, as in `search`).
- **Works without the index.** The graph comes from Obsidian's metadata cache, so `links` answers while the index is still building, without the model and on every device; while Obsidian has not resolved every note yet the answer is flagged `partial`. A query falls back to keywords as `search` does.
- **Privacy.** An excluded or undecided source note answers `excluded`, also when no note exists at that path; a path that is no Markdown note, or a missing note the index scope lets through, `not-found`; excluded and undecided neighbours appear in no hit, no total and no degree; `where` and `scope` narrow the neighbours exactly as they narrow `search` (same checks, same `invalid-argument`s, the returnable-properties rule); every hit is checked with the index scope again before it is returned.
- **Detection.** Callers detect it with **`supports('links')`**. `apiVersion` stays `1.0.0`.
- **Test tools.** The fake gets links (`FakeLatentOptions.links` and `control.setLinks(...)`); the conformance suite gets a link-graph case group.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `retrieval`: the links answer (neighbours, directions, limits, totals, unresolved link texts), its order (mentions, query, hubs last), how it works without the index, its privacy rules, filters and search scopes on neighbours, its errors and its log line.
- `public-api`: `links` through the API, the feature `links`, the `API call` line for `links`, the fake's links and control, and the suite's link-graph cases.

## Public API (additive)

Main entry (`obsidian-latent`, report `etc/obsidian-latent.api.md`):

- `LatentV1.links(path: string, options?: LinksOptions): Promise<LinksResponse>` (new call)
- `LinksOptions { query?; direction?; limit?; where?; scope?; signal? }` (new type)
- `LinkDirection = 'out' | 'in' | 'both'` (new type)
- `LinksResponse { outgoing; backlinks; totals; unresolved; partial; mode? }` (new type)
- `LinkHit { path; title; link; mentions; degree; hub; score? }` (new type)
- `UnresolvedLink { text; mentions }` (new type)
- `Feature` gains `'links'` (a value of an open enum)

Testing entry (`obsidian-latent/testing`, report `etc/obsidian-latent-testing.api.md`):

- `FakeLatentOptions.links?: FakeLinks` (new optional option) and `FakeLinks` (new type)
- `FakeControl.setLinks(links)` (new call)
- `ConformanceFixture.links` (a new field the suite hands to a backend) and `ConformanceGap` gains `'links'` (a new value)
- The new main-entry types re-exported

All additive: no name is renamed, removed or retyped, no meaning or default changes, and no existing call behaves differently. **`apiVersion` stays `1.0.0`** ([ADR 0011](../../../docs/adr/0011-api-version-stays-1-0-0-until-latent-1-0-0.md)); the issue's "API `1.1.0`" is superseded by it.

## Settings

None. No stored key is added, renamed or removed; `SETTINGS_VERSION` stays 1. The hub threshold is a constant.

## Log output

- `retrieval`, debug: one `Links` line per call with the counts of outgoing links, backlinks, unresolved link texts and hubs returned, the totals, `direction`, `queried`, `scoped`, the filter kinds, the ranking that ran, `partial` and the time of each stage.
- `retrieval`, debug: `Links refused` with the code (and the `not-ready` reason); warn: `Links failed` with the code and the error's kind, as the related and read calls do.
- `public-api`, debug: the existing `API call` line for `call: 'links'` with the counts `outgoing`, `backlinks` and `unresolved` (or its error code).

Never a path, a link text, a heading, a query, a scope name or a filter value, at any level. The new adapter logs nothing of its own.

## Out of scope

- `findNote` and `readSection(…, { outline: true })` (L8b `find-note-and-outline`, briefed after this change merges).
- Vault-wide reports of orphan notes or broken links (a finding for the wiki linter, not a call here).
- Links in "Search notes" or a links view (the query view, L10); the MCP endpoint (L11); publishing the package (L12); Copilot Agents' `vault_note_links`.
- A change event for links; links between sections (headings or blocks as targets); a setting for the hub threshold.
- Any `apiVersion` change, and any change to existing calls, options, fields, codes or defaults; any change to how `where` or `scope` are checked or matched; the index scope's rules.

## Known gaps

Fixes, partly fixes or finds none of the open known gaps. Findings that are not fixed here are reported with the change, not filed as gaps.

## Impact

- Code: `src/core/ports/link-graph.ts` (new port), `src/adapters/obsidian/link-graph.ts` (new adapter over the metadata cache), `src/core/retrieval/links.ts` (new service), `src/core/retrieval/request.ts` (`validateLinks`), `src/api/latent-v1.ts`, `src/api/mapping.ts`, `src/main.ts` (wiring); `packages/obsidian-latent/src/v1.ts`, `index.ts`, `testing/fake.ts`, `testing/requests.ts`, `testing/fixture.ts`, `testing/conformance.ts`, `testing/index.ts`; both API reports; `tests/helpers/conformance-backend.cjs`.
- Docs: `docs/api.md`, `AGENTS.md`, `docs/architecture.md`.
- No dependency, no setting, no migration, no ADR; release-worthy (changes `main.js`): `0.13.0` at ARCHIVE, the BRAT beta `0.13.0-beta.N` cut at gate V.
