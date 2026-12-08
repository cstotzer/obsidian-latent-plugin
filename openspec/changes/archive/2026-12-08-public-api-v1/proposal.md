# Proposal: public-api-v1

## Why

Latent exists to be built on (product goal 3): one index per vault that other plugins use through a contract that does not break, instead of reading a plugin's internals as consumers of Smart Connections do. Search, related notes and section reads work in core since `hybrid-search` (PR 17) and `related-and-read` (PR 18), but only Latent's own modals can call them. Copilot Agents (its first consumer, row 18a of its roadmap), the query view (L10) and the MCP endpoint (L11) all need one stable surface: `api.v1`, versioned in its name so a `v2` can sit next to it, plain JSON, errors recognised by code, and a checked-in API report that makes every change to the contract visible in review.

Hits carry the vault path, so a consumer (and an agent writing citations into a note) has to turn it into a link itself. Christoph asked on 2026-12-08 whether Latent returns `[[wikilinks]]`: every hit and every read section now carries a ready `link`, resolved the way Obsidian resolves it (pick 5).

This change is **L9a** of roadmap row L9, split at the BRIEF (pick 1): the fake and the conformance suite (`createFakeLatent`, `runConformance`) follow as **L9b `api-conformance`**. Christoph chose L9 before L8 `link-graph` and accepted picks 1 to 13 on 2026-12-08 ("picks ok", 19:23:44Z).

## What Changes

- **The contract in `obsidian-latent`** (`packages/obsidian-latent/`, still private, published at L12): the `LatentV1` interface and every type it uses, with TSDoc, and three helpers: `getAPI(app, 1)`, `whenReady(app, 1, { timeoutMs })` and `isLatentError(e)`. The helpers type `app` structurally, so the package needs no `obsidian` dependency; the undocumented `app.plugins` is read in one place inside the package.
- **`api.v1` in the plugin** (`src/api/`): maps core's `SearchService`, `RelatedService`, `SectionReader` and `VaultIndex` status field by field to the contract; core validates the options, the API adds no rules of its own. The plugin sets `api = { versions: [1], v1 }` on its instance once the services exist, fires the workspace event `latent:api-ready`, and removes the object in `onunload`.
- **A `link` on every hit and every read section**: Obsidian's link text for the note, from `fileToLinktext` with the vault root as source (the shortest name unique in the whole vault), plus `#` and the section's heading cleaned with `stripHeadingForLink` (the heading path when the last heading's text repeats in the note); a note-level hit and the preamble link to the note. Through a new core port with an Obsidian adapter.
- **Two events**: `onStatusChange` (at most once a second while indexing) and `onIndexChange({ paths })` (batched per run, sync and removal batch; in-scope paths only), each returning an unsubscribe function. They need a new "notes changed" event from `VaultIndex` in core, and `IndexScope.decideGone` so that a deleted note, or the old path of a renamed one, is still reported when a tag or property rule is saved (decided by path rules and Obsidian's "Excluded files" only).
- **The API report**: `@microsoft/api-extractor` 7.60.2 writes `packages/obsidian-latent/etc/obsidian-latent.api.md`; `npm run api:check` fails on any difference (CI already calls it), `npm run api:report` updates it on purpose.
- **The layer rule for the package** (ADR 0001 amendment, accepted by Christoph on 2026-12-08): only `src/api/` imports `packages/obsidian-latent/`, with lint, fixture and test lines.
- **Docs**: README "API stability", a consumer guide `docs/api.md`, `docs/architecture.md`, `docs/ci-and-releases.md`, `AGENTS.md`.
- No new UI: "Search notes" and "Show related notes" stay on core until the query view (L10).

## Capabilities

### New Capabilities

- `public-api`: the versioned API other plugins call (`api.v1`), the `obsidian-latent` package's contract types and helpers, its events, errors and evolution rules.

### Modified Capabilities

None. `retrieval`'s requirements stay as they are: its hits keep their fields, and the `link` is added at the API boundary (design D4). `vault-index` gains an internal "notes changed" event whose only visible effect is `onIndexChange`, specified under `public-api`. `diagnostics-logging` does not list log sources, so the new source needs no delta there.

## Settings, log output, public API

- **Settings (`plugin-settings`)**: none added or changed; no migration.
- **Log output (`diagnostics-logging`)**: a new source `public-api`: info when the API registers and unregisters; debug per call (call name, time, result count or error code); warn for `internal` and `backend-failed`; warn for a listener that throws (its error kind only). Never query text, paths, headings, links, snippets or note text, at any level; no caller id.
- **Public API (`public-api`)**: this change creates it; everything is new, so additive by definition. API version `1.0.0`. Every name of 1.0:
  - **Access**: plugin instance field `api: { versions: [1], v1 }`; workspace event `latent:api-ready`; package exports `getAPI(app, 1)`, `whenReady(app, 1, { timeoutMs? })`, `isLatentError(e)`, `LATENT_API_READY_EVENT`.
  - **`LatentV1`**: `apiVersion` (`'1.0.0'`); `supports(feature)`; `status()`; `search(query, options?)`; `related(target, options?)`; `readSection(locator, options?)`; `onStatusChange(listener)`; `onIndexChange(listener)`.
  - **Options**: search `{ limit?, level?, mode?, where?, signal? }` (`limit` default 10, 1 to 100; `level` `section` | `note`, default `section`; `mode` `hybrid` | `semantic` | `keyword`, default `hybrid`); related `{ limit?, level?, where?, signal? }` (`level` default `note`); readSection `{ maxChars?, signal? }` (default 20,000, at most 100,000); `where` a filter of `all`, `any`, `not`, `tag`, `folder`, `property` (`op` `exists` | `eq` | `ne` | `contains` | `lt` | `lte` | `gt` | `gte`, `value?`), `modified` (`after?`, `before?`).
  - **Targets**: related target `{ path }` | `{ locator }` | `{ text }`.
  - **Results**: response `{ results, partial, mode }`; hit `{ locator, title, link, snippet, score }`; locator `{ path, headings?, headingOrdinals?, lines? }`; section `{ locator, link, text, stale, truncated? }`.
  - **Status**: `{ state, progress?, counts, updatedAt?, error?, semantic }`; `state` open enum `starting` | `indexing` | `ready` | `error`; `progress` `{ done, total }`; `counts` `{ notes, sections }`; `error` `{ code, message }`.
  - **Events**: `onStatusChange(listener: (status) => void)`, `onIndexChange(listener: (change: { paths }) => void)`, each returning `() => void`.
  - **Errors**: `LatentError` (`name` `'LatentError'`, `code`, `reason?`, fixed `message`); codes (open enum) `not-ready`, `invalid-argument`, `not-found`, `excluded`, `aborted`, `backend-failed`, `internal`; `reason` (open enum, only with `not-ready`) `starting`, `loading`, `no-vectors`, `source-not-indexed`, `model-missing`, `unloaded`, `timeout`.
  - **Features** (`supports`): `search`, `related`, `read-section`, `events`, `link`; any other name answers false.

## Out of scope

- `links`, `findNote` and the outline option (L8, API `1.1.0` behind `supports()`).
- `createFakeLatent`, `runConformance` and running the suite in `npm test` (L9b `api-conformance`).
- Metadata in results (`fields`: tags, aliases, returnable properties), a `sourcePath` option and Markdown links (a `1.1` option if a consumer asks); the sketch's `backend` field and `disabled` code; an `experimental` namespace; a script that refuses removals within a major (later).
- Moving "Search notes" and "Show related notes" onto the API, and the query view (L10); the MCP endpoint (L11); publishing `obsidian-latent` to npm or making it non-private (L12).
- Any change to ranking, snippets, filters or indexing; workflow files beyond what `api:check` needs (CI already calls it); Latent's own `dev:obsidian` script (L-6, L-7).

## Known gaps

- **L-4** (ADR 0001 silent on which layers besides `src/api/` may import `packages/obsidian-latent/`): **fixed** for the package half by the ADR 0001 amendment (accepted by Christoph on 2026-12-08, folded into its decision table) with its lint, fixture and test lines (the desktop and embedding halves were fixed earlier). L-4 closes when this change merges.
- **L-5** (`@modelcontextprotocol/sdk` half): untouched, stays with L11.
- No new gap. Findings that belong elsewhere are listed in design.md ("Findings for later changes").

## Impact

- **New code**: `packages/obsidian-latent/src/` (`v1.ts`, `errors.ts`, `access.ts`, `index.ts`), `packages/obsidian-latent/api-extractor.json`, `tsconfig.api.json` and `etc/obsidian-latent.api.md`; `src/api/` (the v1 object, mapping, errors, events, registration); `src/core/ports/link-text.ts`; `src/adapters/obsidian/link-text.ts`.
- **Changed code**: `src/core/vault-index/vault-index.ts` (a "notes changed" event), `src/core/index-scope/scope.ts` (`decideGone`), `src/core/ports/vault-notes.ts` and its Obsidian adapter (`exists`), `src/main.ts` (wiring, `api`, `latent:api-ready`, `onunload`), `eslint-rules/folder-boundaries.mjs`, `tests/architecture-rules.test.cjs` and its fixtures, `package.json` (scripts `api:report`, `api:check`; dev dependency `@microsoft/api-extractor` 7.60.2; an `overrides` entry for its `minimatch`, design Q10), `.gitignore`.
- **Bundle**: grows by the mapping and the package helpers only (no library). api-extractor is a dev dependency and never reaches a bundle.
- **ADRs**: ADR 0010 "The public API grows by version namespace" and an amendment to ADR 0001, both accepted by Christoph on 2026-12-08 at gate P.
- **Version**: `0.8.1` → `0.9.0` at ARCHIVE; BRAT beta `0.9.0-beta.N` at gate V.
