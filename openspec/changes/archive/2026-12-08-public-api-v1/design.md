# Design: public-api-v1

## Context

See proposal.md, "Why". Today:

- Core answers through `SearchService.search`, `RelatedService.related` and `SectionReader.readSection` (`src/core/retrieval/`), which validate their own options, check the index scope before every read and again on every hit, and throw `SearchError` with seven codes and, for `not-ready`, a `NotReadyReason`. Hits carry `locator`, `title`, `snippet`, `score`; nothing in `src/` makes a link.
- `VaultIndex` (`src/core/vault-index/vault-index.ts`) emits its `IndexStatus` through `subscribe`; there is no event that names changed notes. Runs put, remove and move notes in the keyword index (every device, ADR 0008) and in the vector store (`put`/`remove`/`move` at lines ~458, ~503, ~783, ~1047).
- `packages/obsidian-latent/` is a private npm workspace with `export {};`. The lint blocks for `src/api/**` and the package exist (ADR 0001). The folder rule (`eslint-rules/folder-boundaries.mjs`) lets `src/ui/`, `src/adapters/` and `src/main.ts` import the package, because ADR 0001's table names no rule for them (known gap L-4).
- CI's `check` job runs `npm run --if-present api:check`; the script does not exist.
- `obsidian` 1.16.0 types: `MetadataCache.fileToLinktext(file, sourcePath, omitMdExtension?)`, `stripHeadingForLink(heading)`, `Workspace.on(name: string, …)` / `trigger(name: string, …)`; `app.plugins` is not in the public types.

## Goals / Non-Goals

**Goals:** the 1.0 contract in the package with its report; `src/api/` as a thin, field-by-field mapping that cannot leak core types; registration that survives any plugin load order and a reload; a link Obsidian resolves; events that respect the scope.

**Non-Goals:** new behaviour in retrieval or indexing beyond the "notes changed" event; the fake and conformance suite (L9b); any UI.

## Accepted picks

Christoph accepted picks 1 to 13 as recommended on 2026-12-08 in the [public-api-v1 BRIEF thread](https://claude.ai/code/project/chan_01JFeYtwwdns7gBVg3jASaW5?thread=cmsg_01JFeYtwwdns7gBVg3jASaW59G7hW6TWJUVgTkSxYDADL3): "picks ok" (19:23:44Z, message `cmsg_01JFeYtwwdns7gBVg3jASaW5BMv4Lx4jNCCD6cbTCkqnsZ`). Pick 5 was clarified before (his question 19:00:12Z, `cmsg_01JFeYtwwdns7gBVg3jASaW57vq5wYNHkLeDTzY8VpJLsg`; the answer `cmsg_01JFeYtwwdns7gBVg3jASaW5HszDewVCVZVNeeRSdFroWz`): the link uses the shortest name unique in the **whole vault**, not among indexed notes, so it never resolves to an excluded note; accepted trade-off: an in-scope note whose name clashes with an excluded note gets the longer link, which hints that a same-named note exists (not where or what). Full-path links rejected.

| # | Pick | Accepted |
| --- | --- | --- |
| 1 | Split: this change (about 14 tasks, `0.9.0`), then L9b `api-conformance`; above 15 tasks the events move to L9b | 14 tasks, no split |
| 2 | v1 before L8: `1.0.0` = status, search, related, readSection and the two events; L8 adds `links`, `findNote`, outline as `1.1.0` | as picked |
| 3 | Access: `api = { versions: [1], v1 }`, `latent:api-ready`; `getAPI`, `whenReady`, `isLatentError`; structural `app`; `app.plugins` read in one place in the package | D2 |
| 4 | Calls and shapes mirror core, plain JSON, core validates, no `fields` | D3 |
| 5 | `link` on hits and sections through a port | D4 |
| 6 | Status `{ state, progress?, counts, updatedAt?, error?, semantic }`, open enum `starting | indexing | ready | error` | D5 |
| 7 | The seven core codes, open enum, `not-ready` with open `reason`, fixed messages, no `disabled` | D6 |
| 8 | `onStatusChange`, `onIndexChange({ paths })`, unsubscribe functions, 1 s throttle, batches, in-scope paths, throwing listeners caught | D7 |
| 9 | `apiVersion` `'1.0.0'`; `supports()` for `search`, `related`, `read-section`, `events`, `link` | D3 |
| 10 | api-extractor 7.60.2, report in `packages/obsidian-latent/etc/`, `npm run api:check` | D8 |
| 11 | Log source `public-api` | D9 |
| 12 | ADR 0010 Proposed; ADR 0001 amendment Proposed with lint and fixture lines | D10; both accepted by Christoph on 2026-12-08 (gate P) |
| 13 | No new UI; `0.9.0` at ARCHIVE, beta at gate V; light phone check, no proxy check, no setting; README "API stability", `docs/api.md` | D11 |

## Decisions

Status of every decision below (D1 to D10, Q10, ADR 0010 and the ADR 0001 amendment): **accepted by Christoph on 2026-12-08** (public-api-v1 gate P, "go UPDATE-1, all accepted", 19:46:58Z, message `cmsg_01JFeYtwwdns7gBVg3jASaW5HzHcxTRibhWL3hgLsooBB5`), with UPDATE-1's changes to D5 (the `starting` state) and D7 (paths of notes that are gone). Before that he asked what D7's alternative would cost (19:45:52Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5B3BnVLAF1ePELm7n8ErA5F`): with fail-closed, only callers that cache hits, in vaults with a tag or property rule, would miss deletions and the old paths of renames; search, related and reads stay correct; no privacy cost either way. The brief's questions map as Q1 → D1, Q2 → D2, Q3 → D5, Q4 → D4, Q5 → D7, Q6 → D6, Q7 → D8, Q9 → D10; Q8 (the spec) is `specs/public-api/spec.md`: 20 ADDED requirements in the new capability `public-api`, no delta for `retrieval`, `vault-index` or `diagnostics-logging` (proposal, "Modified Capabilities"). Q10 is new.

### D1. Where the contract lives and how `src/api/` uses it (Q1) — accepted by Christoph on 2026-12-08

- **Package files** (`packages/obsidian-latent/src/`): `v1.ts` (the `LatentV1` interface and every type it names: options, targets, `Filter`, `Locator`, `Hit`, `SearchResponse`, `SectionText`, `IndexStatus`, `IndexChange`, `Feature`, `Unsubscribe`, `LatentApi`), `errors.ts` (`LatentErrorCode`, `NotReadyReason`, `LatentError`, `isLatentError`, `createLatentError`, the fixed messages), `access.ts` (`AppLike`, `getAPI`, `whenReady`, `LATENT_PLUGIN_ID`, `LATENT_API_READY_EVENT`), `index.ts` (re-exports only). One file for v1's types keeps the contract readable in one place; a `v2.ts` would sit next to it.
- **Types are written in the package, not derived from core.** `src/api/` imports them and maps core values to them field by field (a new object for every hit, locator, array and section). A field added in core therefore never reaches a caller unless `src/api/` maps it, and the API report shows only the package's own names.
- **Import path:** `src/api/` imports by relative path (`../../packages/obsidian-latent/src`), as the architecture fixtures already do. The folder rule recognises the package by its resolved folder; a bare `obsidian-latent` specifier would resolve through the workspace symlink in `node_modules/` and the rule could not tell it is the package. esbuild bundles the relative import; the plugin's `tsconfig.json` (`include: ["src"]`) type-checks the package files it reaches, the package's own `tsconfig.json` checks all of it.
- **Bundle-free of `src/`:** the package imports nothing (lint: the package block's folder rule and bans); its helpers use no library. `src/api/` uses the package's `createLatentError` so Latent's errors are made by the same code callers' copies recognise.

### D2. The structural `app` and the access helpers (Q2) — accepted by Christoph on 2026-12-08

- **`AppLike`** = `{ workspace: { on(name: string, callback: (...data: unknown[]) => unknown): unknown; offref(ref: unknown): void } }`. Obsidian's `App` fits it without a cast. `app.plugins` is not in `obsidian`'s types, so `access.ts` reads it in one function, `pluginApi(app)`: `(app as { plugins?: { plugins?: Record<string, unknown> } }).plugins?.plugins?.[LATENT_PLUGIN_ID]?.api`, each step checked (`typeof … === 'object'`), never throwing. Obsidian removes a plugin from `plugins.plugins` when it is disabled, so `enabledPlugins` is not needed.
- **`getAPI(app, version)`**: the API object if `versions` is an array that holds `version` and `v<version>` is an object; else undefined. The version parameter is typed `1` (a `2` overload comes with v2).
- **`whenReady(app, 1, { timeoutMs = 10_000 } = {})`**: `getAPI` first; else `workspace.on('latent:api-ready', …)` and a `setTimeout`; on the event it calls `getAPI` again (the event carries no payload a caller must trust) and resolves; at the timeout it rejects with `createLatentError('not-ready', 'timeout')`. Both paths `offref` the listener and clear the timer, so a caller needs no `plugin.register` for it. No polling.
- **Plugin side** (`src/api/registration.ts`, wired in `main.ts`): in `onload`, once the services exist (before `onLayoutReady`), `this.api = { versions: [1], v1 }`, then `app.workspace.trigger('latent:api-ready')` and an info line. Calls made before the layout is ready answer as core does (`not-ready`, reason `starting`; status `starting`), so the object can exist early and consumers can subscribe to status at once. In `onunload`, first `delete this.api`, then `v1.dispose()`: every later call rejects with `not-ready`, reason `unloaded`, `status()` answers `{ state: 'starting', counts: { notes: 0, sections: 0 }, semantic: false }`, all listeners are dropped, and core subscriptions are ended. A reload builds a new object and fires the event again.

### D3. Calls and shapes (pick 4, pick 9) — accepted pick; mapping details accepted by Christoph on 2026-12-08

- `search(query, options?)` → `SearchService.search`; `related(target, options?)` → `RelatedService.related`; `readSection(locator, options?)` → `SectionReader.readSection`. The arguments are passed to core as given (core validates; `signal` is passed through untouched, core reads only `signal.aborted`, so an `AbortSignal` from another plugin's realm works). The API adds no validation, so it cannot drift from core.
- Results are rebuilt: response `{ results, partial, mode }`; hit `{ locator, title, link, snippet, score }`; locator `{ path, headings?, headingOrdinals?, lines? }` with absent keys left out (never `undefined` values, so JSON round trips are equal); section `{ locator, link, text, stale, truncated? }`. Arrays are copied (`lines` as a two-number array).
- **Types**: result types are `readonly` (callers should not mutate; the copies make it harmless anyway); option and target types accept readonly and mutable arrays. `lines` is typed `readonly [number, number]`.
- `apiVersion` `'1.0.0'`; `supports(feature: string)` is true for the five features of 1.0, false otherwise (also for non-strings). `Feature` is exported as an open string type with the five known values.

### D4. The link (Q4, pick 5) — accepted by Christoph on 2026-12-08; the vault-wide name accepted with pick 5

- **Port** `src/core/ports/link-text.ts`: `interface LinkText { linkText(path: string, headings?: readonly string[]): string }`, synchronous (Obsidian's metadata cache is in memory). **Adapter** `src/adapters/obsidian/link-text.ts`; `src/api/` gets it injected from `main.ts`. `retrieval` is unchanged: the API adds `link` after core answered (no retrieval delta).
- **Note part**: `metadataCache.fileToLinktext(file, '', true)` for the file at `path` (the hit's path is the note as it is now: core's "A hit points at the note as it is now"). Checked in the dev vault (Evidence): a unique name gives the bare name (`261028_1557 - ASDF` for `chatHistory/…`); of four `Plan.md` notes the root one gets `Plan` and the others `VT/Plan`, `Projects/Plan`, `Archive/Plan`; `[[Plan]]` resolves to `Plan.md` from `VT/`, `Projects/` and `Tools/` alike, so a link made with the root as source works from any note. If no file is found (a race with a delete) the link is the path without `.md`.
- **Heading part**: none for a note-level hit (no `headings`) and for the preamble (`headings` empty). Else the last heading, cleaned with `stripHeadingForLink`, when its cleaned text occurs once among the note's cleaned headings (`getFileCache(file).headings`); otherwise every heading of the path, each cleaned, joined with `#` (Obsidian resolves `Note#Parent#Heading` as a heading path). A heading repeated under the same parent (ordinal > 1) links to its first occurrence; the locator stays exact. Cost: one `fileToLinktext` and one heading scan per hit, from memory (100 hits well under a millisecond each; measured in VERIFY).
- **Privacy**: the link names only the note the hit already names. With the vault-wide shortest name an in-scope note whose name clashes with an excluded one gets the longer link (accepted trade-off, pick 5).
- **Logging**: none in the adapter.

### D5. Status mapping (Q3, pick 6) — accepted by Christoph on 2026-12-08

| Core | API `state` |
| --- | --- |
| API object before `onLayoutReady` (core services not started), or `dispose()`d | `starting` |
| `loading` (the saved index loads) | `starting` |
| `indexing` | `indexing`, `progress` = core `progress` (notes) when present |
| `error` | `error`, `error` = `{ code, message }` |
| `idle`, `ready` | `ready` |

- `loading` maps to `starting` although a search already answers then: once Latent has started, `SearchService.search` answers by keyword, flagged `partial`, while the saved index loads (`keywordOnlyReason()` gives `loading`). The spec says so ("calls may answer by keyword then"); `starting` tells a caller the answers are not complete yet, not that calls fail.
- `idle` maps to `ready` because a search answers then (by keyword on a device without vectors, ADR 0008); `semantic` says whether meaning works.
- `semantic` = started and `SearchService.keywordOnlyReason() === null` (model on the device and not failed, saved index loaded, vectors held). "Index on this device" off with vectors kept and the model present stays `true`: search by meaning still runs on the kept vectors.
- `counts` = the keyword index's `stats()` (`notes`, `sections`): what a default search can return on this device, on every device. The vector coverage shows as `semantic` and as `partial` per call.
- `updatedAt` = core `updatedAt`. Not mapped: `notIndexed`, `bytes`, `modelMissing`, `unsaved`, `paused`, `deviceOff`, `lastRun`, `running` (internals or settings of this device).
- Status `error.code` uses the API's error codes: core `model-load-failed` and `embedding-failed` → `backend-failed`; `load-failed` and `internal` → `internal`; the message is the API's fixed message for that code.

### D6. Errors at the boundary (Q6, pick 7) — accepted by Christoph on 2026-12-08

- `LatentError` is an `Error` (so stacks and `catch` idioms work) with `name` `'LatentError'`, `code`, and `reason` only with `not-ready`; made by `createLatentError(code, reason?)` with a fixed message per code from the package (the API's own texts, not core's). `isLatentError(e)` is true for an object whose `name` is `'LatentError'` and whose `code` is a non-empty string (any code, so a newer Latent's code is still recognised); never `instanceof`.
- Mapping: a core `SearchError` (checked with `isSearchError`) → same code, same `reason`; anything else → `internal`. The original error never travels (not as `cause` either). Core already logs its own failures; `src/api/` logs per D9.
- Reasons (open enum): core's `starting`, `loading`, `no-vectors`, `source-not-indexed`, `model-missing`, plus `unloaded` (D2) and `timeout` (`whenReady`).
- Plain data: values are rebuilt (D3), so no `Float32Array`, class or Obsidian object can pass; changing one cannot change core state. No `Object.freeze` (it costs per call and changes nothing a copy does not).

### D7. Events (Q5, pick 8) — accepted by Christoph on 2026-12-08

- **Core**: `VaultIndex` gains `subscribeChanges(listener: (paths: readonly string[]) => void)`. It collects the paths of notes put into, removed from or moved in the keyword index or the vector store (a move adds both paths) and emits them, sorted and without duplicates: at the end of every run (finished, cancelled or failed), at each intermediate save of a run (at most every `SAVE_INTERVAL_MS`, 5 s), and once per `applyChanges` call. Nothing is emitted when nothing changed. Core logs nothing new for it.
- **`src/api/events.ts`**: `onIndexChange` re-checks every path with `IndexScope.decide` right before calling listeners and drops paths not `inScope` (also removals: an excluded path is never named); a path answered `pending` is asked again with `IndexScope.decideGone` (below) and kept only if that answers `inScope`; nothing is called if no path is left.
- **Notes that are gone** (UPDATE-1, item 1 pick (a)): with a tag or property rule saved, `decide` reads the note's metadata; a deleted note, or the old path of a renamed one, has none, so it answers `pending` (`src/core/index-scope/decide.ts:152`), and deletions and old paths would never be reported. `IndexScope` (ADR 0004: one place) gains `decideGone(path)`: when the note still exists in the vault it answers as `decide`; when it no longer exists, the path rules and Obsidian's "Excluded files" decide it alone (an unreadable Obsidian list still answers out), because tag and property rules cannot apply to a note that is gone, and the index held it, so it was in scope when it was indexed. Existence comes from the `VaultNotes` port, which gains `exists(path)` (its Obsidian adapter: a `TFile` at that path). This narrows ADR 0004's "unknown is out" for gone notes only: their metadata will never be read, so they are not "not yet decided". A note removed because a rule now excludes it still exists: it is decided as today and stays hidden. `src/api/` holds no scope logic of its own. `onStatusChange` maps the status (D5) and throttles in `src/api/` with an injected `Timers` port (the existing core `Timers`): the first change at once, then at most one call a second, the latest status always delivered at the end (trailing). Only changes of the mapped status are delivered (core status changes that map to the same API status are dropped).
- Listeners are called through core's `Emitter` with an error handler that logs at warn (D9). `dispose()` clears both listener sets, cancels the timer and ends the core subscriptions.
- No workspace events beyond `latent:api-ready` (pick 8).
- **Scope changes**: a rule that excludes a folder removes its notes, and those removals are not reported (privacy wins). A caller that cached hits of those notes learns of it only when a call answers `excluded` or no longer returns them. Recorded as finding F2.

### D8. The API report and type checks (Q7, pick 10) — accepted by Christoph on 2026-12-08

- `@microsoft/api-extractor` 7.60.2 as an exact dev dependency.
- The `.d.ts` entry point: `packages/obsidian-latent/tsconfig.api.json` extends the package's `tsconfig.json` with `noEmit: false`, `declaration: true`, `emitDeclarationOnly: true`, `outDir: "dist-types"`; `packages/obsidian-latent/dist-types/` is git-ignored.
- `packages/obsidian-latent/api-extractor.json`: `mainEntryPointFilePath` `<projectFolder>/dist-types/index.d.ts`; `apiReport.enabled` true, `reportFolder` `<projectFolder>/etc/`, `reportTempFolder` `<projectFolder>/dist-types/api-report/`; `docModel`, `dtsRollup` and `tsdocMetadata` off; `ae-missing-release-tag` off (everything of 1.0 is public; release tags come with `experimental`, if ever); `ae-undocumented` and `ae-forgotten-export` as errors, not added to the report, so every exported name needs TSDoc and every type the API names is exported.
- Scripts in the root `package.json`: `api:types` (`tsc -p packages/obsidian-latent/tsconfig.api.json`), `api:check` (`npm run api:types && api-extractor run -c packages/obsidian-latent/api-extractor.json`, which fails when the report differs) and `api:report` (the same with `--local`, which writes the report). A developer who changes the contract on purpose runs `npm run api:report` and commits `etc/obsidian-latent.api.md`; review sees the diff.
- CI: the existing `npm run --if-present api:check` step starts running; no workflow edit is needed. The step runs in the `check` job only (Linux), which is enough for a text report; `newlineKind` `lf` keeps the report equal on a Windows checkout.
- `npm run lint` already covers `packages/**`; `npm run typecheck` already checks the package's `tsconfig.json`.
- **Type tests** (`tsd`, `expect-type`): not now. The report already pins every exported type; L9b's conformance suite and fake exercise the types from the caller's side.

### D9. Log points (pick 11) — accepted pick; texts accepted by Christoph on 2026-12-08

Source `public-api` (`logger.forSource('public-api')`, wired in `main.ts`), all in `src/api/`:

| Level | Message | Details | When |
| --- | --- | --- | --- |
| info | `API registered` | `{ versions: [1], apiVersion }` | `api` set in `onload` |
| info | `API unregistered` | `{ versions: [1] }` | `onunload` |
| debug | `API call` | `{ call, ms, results }` or `{ call, ms, code, reason? }` | every `search`, `related`, `readSection` (results 1 for a section) |
| warn | `API call failed` | `{ call, code, ms }` | an answer `internal` or `backend-failed` |
| warn | `API listener failed` | `{ event, kind }` (`kind` = the error's `name`) | a listener threw |

Other codes (`not-ready`, `invalid-argument`, `not-found`, `excluded`, `aborted`) log at debug: they are answers to the caller, not faults of Latent. `call` and `event` are fixed names (`search`, `related`, `readSection`, `status`, `index`). Never query text, target text, paths, headings, links, snippets, note text or a caller id, at any level; a listener's error message is not logged (it may hold a caller's data). `status()` calls are not logged (callers may poll them). Each line has a test with the recording log fake.

### D10. ADRs (Q9, pick 12) — accepted by Christoph on 2026-12-08

- [ADR 0010](../../../docs/adr/0010-the-public-api-grows-by-version-namespace.md) "The public API grows by version namespace" (Accepted 2026-12-08, UPDATE-1): `versions` plus `vN` side by side, the evolution rules and the callers' side of the deal, codes not classes, plain JSON, the report as the guard, the plugin version independent of the API version, and that the query view (L10) and the MCP endpoint (L11) reach the index only through `api.v1`.
- [ADR 0001](../../../docs/adr/0001-layers-and-node-only-in-the-desktop-adapter.md) gets a dated "Amendment (Accepted, 2026-12-08)" section, kept as the record, and its decision table now holds the rule (folded in at UPDATE-1): only `src/api/` imports `packages/obsidian-latent/`; `src/core/`, `src/ui/`, `src/adapters/` and `src/main.ts` must not (`src/ui/` and `src/main.ts` reach the API through `src/api/`). The folder rule forbids those edges; fixture lines and test cases prove it.

### D11. Release and test surface (pick 13) — accepted pick

No new UI, no new setting, no migration. `0.8.1` → `0.9.0` at ARCHIVE; BRAT `0.9.0-beta.N` from `feat/public-api-v1` at gate V; a light phone check (the plugin loads, "Search notes" and "Show related notes" work as before); no proxy check. VERIFY reads `app.plugins.plugins.latent.api.v1` in the dev instance.

### Q10 (new). api-extractor's `minimatch` — accepted by Christoph on 2026-12-08; a stop for Christoph if it fails

`@microsoft/api-extractor` 7.60.2 depends on `minimatch` **exactly** `10.2.3` (npm, 2026-12-08). That version is in the ranges of both advisories PR 19 just removed from the tree (GHSA-g3hv-75wg-m249: `>=7.0.0 <11.0.1`; GHSA-c859-jr93-m5j4: `>=7.4.0 <=11.0.7`; GitHub advisory API, 2026-12-08), so adding it brings two moderate Dependabot alerts back (dev only, never in a bundle, inputs are our own config globs). No newer api-extractor exists (`8.0.0` on npm is a 2019 release, not a successor).

Pick: an `overrides` entry `"@microsoft/api-extractor": { "minimatch": "^11.0.8" }` next to PR 19's entry, with a comment line in `docs/ci-and-releases.md` to drop it when api-extractor moves on; APPLY checks `npm ls minimatch` (no 10.x), `npm audit` (no minimatch alert) and that `api:check` and `api:report` work. **If api-extractor does not run on minimatch 11, APPLY stops** and Christoph chooses between accepting the dev-only alerts (dismissed in Dependabot with a reason) and dropping the report for now.

## Libraries

| Library | Decision | Why |
| --- | --- | --- |
| `@microsoft/api-extractor` 7.60.2 (Microsoft, MIT, 2026-11-27) | **Chosen**, dev only | The standard report tool; reads a `.d.ts` entry point; bundles TypeScript 6.0.3, the version Latent has installed (`~6.0.3`); `engines` Node ≥ 20.9 (Latent needs ≥ 24; Node 26 here); 3.5 MB unpacked plus its `@rushstack` dependencies. Q10 for its `minimatch` |
| `dts-bundle-generator` | Rejected | Bundles types, but has no report or diff |
| `@arethetypeswrong/cli` | Not now | Checks packaging (exports, module kinds); useful at L12 when the package is published |
| `tsd`, `expect-type` | Not now | The report pins the types; L9b's fake and suite exercise them from a caller's side |
| An event-emitter package | Not needed | Core's `Emitter` exists and catches listener errors |
| `p-throttle`, `lodash.throttle`, Obsidian's `debounce` | Not needed | The throttle is about 20 lines in `src/api/` with the injected `Timers` port, testable with fake timers; Obsidian's `debounce` cannot be used in `src/api/` (no `obsidian` there) |

Nothing in the bundle grows by a library.

## Platform differences

- The API is the same on desktop and mobile. On a phone without the model or with "Index on this device" off, `status().semantic` is false and searches answer by keyword (`mode` `keyword`), as in core.
- `app.plugins` exists on every platform (Obsidian's plugin manager); the helpers read it defensively.
- api-extractor runs only in CI's `check` job (Linux) and on developer machines; the report uses `lf` line endings.

## Risks / Trade-offs

- [The contract freezes choices for all of v1] → every name is listed in the proposal; gate P reviews it before code; the report makes later changes visible.
- [`app.plugins` is undocumented] → read in one place in the package, defensively; a change in Obsidian breaks `getAPI` only, and the consumer gets undefined, not a crash.
- [A stale v1 object kept by a consumer] → it answers `not-ready` `unloaded` and calls no listener (D2).
- [Links in vaults with heading texts that clean to the same text] → the heading path is used then; a repeated heading under one parent links to the first occurrence (spec says so; the locator is exact).
- [Index-change events during a long first build] → intermediate saves emit batches, so callers hear about progress every few seconds, not only at the end.
- [Status listeners in a tight loop] → throttled to once a second.
- [api-extractor's minimatch] → Q10.

## Migration Plan

None: no stored data, no setting. A consumer that does not call the API sees no change. Rollback is reverting the change.

## Evidence

### Facts re-checked on 2026-12-08 (PROPOSE)

| Fact | Source |
| --- | --- |
| `origin/main` at `7b63a20` (`0.8.1`), no `feat/public-api-v1`, no open PR; branch cut from `7b63a20` | `git fetch`, `git branch -a`, `gh pr list` |
| No `openspec/specs/public-api/`; `openspec/changes/` held only `archive/`; ADRs 0001 to 0009 Accepted, next 0010 | `ls` |
| `packages/obsidian-latent/src/index.ts` is `export {};`; package private `0.0.1`, `types: []`; no `src/api/` | read |
| Core codes, `NotReadyReason`, `KeywordOnlyReason`, `IndexState`, `IndexStatus` fields, `Locator`, `SearchHit` as the brief lists them; no `link` in `src/` | `src/core/retrieval/*.ts`, `src/core/vault-index/status.ts`, `grep` |
| `VaultIndex.subscribe` emits status only | `vault-index.ts:250` |
| CI runs `npm run --if-present api:check` | `.github/workflows/ci.yml:80` |
| `obsidian` 1.16.0 has `fileToLinktext`, `stripHeadingForLink`, `generateMarkdownLink`, `Events.on/trigger(name: string)`; no `plugins` on `App` | `node_modules/obsidian/obsidian.d.ts` |
| api-extractor 7.60.2: MIT, 2026-11-27, `typescript` `6.0.3`, `minimatch` `10.2.3`, `engines` `>=20.9.0`, 3,476,827 bytes unpacked; installed TypeScript 6.0.3 | `npm view`, `node -p` |
| Both minimatch advisories cover 10.2.3 | `gh api /advisories/…` |
| The folder rule allows `ui`, `adapters` and `main.ts` to import the package | `eslint-rules/folder-boundaries.mjs` `forbidden()` |

### Tried in the dev instance (read-only `browser_evaluate`, Obsidian 1.15.1, dev vault `data-engineering-wiki-latent`, 2026-12-08)

- `fileToLinktext(file, '', true)`: `chatHistory/261028_1557 - ASDF.md` → `261028_1557 - ASDF`; `Plan.md` → `Plan`, `Projects/Plan.md` → `Projects/Plan`, `VT/Plan.md` → `VT/Plan`, `Archive/Plan.md` → `Archive/Plan`; `Note.md` → `Note`, `Folder/Note.md` → `Folder/Note`; `Tools/Programming Languages/Pipapo.md` → `Tools/Programming Languages/Pipapo`; a non-Markdown file `publish.js` → `publish.js`. With source `VT/Other.md` the root `Plan.md` still gives `Plan`.
- `getFirstLinkpathDest('Plan', source)` → `Plan.md` for sources `''`, `VT/Other.md`, `Projects/x.md`, `Tools/x.md`; `Projects/Plan` → `Projects/Plan.md`. So a link made with the root as source resolves the same from any folder.
- `Latent DE/Projektwoche.md` holds `Woche 1 › Notizen`, `Woche 2 › Notizen` and a second `Woche 2 › Notizen`: the case for the heading-path link and its limit.
- Not tried: whether `[[Note#Parent#Heading]]` opens the nested heading, and `stripHeadingForLink` itself (the `obsidian` module cannot be required from the console; it is reachable only from inside a plugin). Both are VERIFY checks (tasks 5.1 c); if nested heading links do not resolve, VERIFY stops and the heading rule goes back to UPDATE.

### Requirement → test

| Requirement | Test |
| --- | --- |
| Other plugins get the API by version | `tests/api-package-access.test.cjs` (fake `app`: missing, disabled, no v1, v2 asked) |
| A caller can wait until the API is there | same file (before and after load, event, timeout with fake timers, no listener left) |
| An unloaded API answers not ready | `tests/api-v1.test.cjs` (dispose), `tests/api-registration.test.cjs`, `tests/plugin-load.test.cjs` (api set, event, removed on unload) |
| Search / related / section read through the API | `tests/api-v1.test.cjs` (fixed core answers mapped field by field; options passed through) |
| Every hit and section carries a link; heading path when repeated | `tests/obsidian-link-text.test.cjs` (fake metadata cache: unique, duplicate, root, nested, repeated, preamble, note level, characters), `tests/api-v1.test.cjs` (link per hit) |
| The status says what works on this device | `tests/api-status.test.cjs` (every row of D5, phone without model, device off, loading, error) |
| Callers treat unknown values as not usable | API report (open string types), `docs/api.md` |
| Errors are recognised by code; unexpected is internal | `tests/api-package-errors.test.cjs` (another copy, look-alikes), `tests/api-errors.test.cjs` (every core code, `TypeError` → `internal`, fixed messages, no cause) |
| Callers hear about status and changed notes; failing listener | `tests/api-events.test.cjs` (throttle with fake timers, trailing, unsubscribe, after dispose, throwing listener), `tests/vault-index-changes.test.cjs` (run end, intermediate save, applyChanges, move with both paths, nothing changed → no event) |
| Excluded notes never reach a caller | `tests/api-events.test.cjs` (excluded and pending paths dropped, removals too; with a tag rule saved a deleted note and both paths of a rename reported; a note excluded by a new tag rule still hidden), `tests/index-scope-gone.test.cjs` (`decideGone`: an existing note as `decide`, a gone note by path rules and Obsidian's list only, an unreadable Obsidian list out), `tests/api-v1.test.cjs` (`excluded` passed through) |
| Plain data | `tests/api-mapping.test.cjs` (allowed keys on every object, JSON round trip, mutation does not change the next answer) |
| The API says what it supports | `tests/api-v1.test.cjs` |
| The contract only grows within v1 | `npm run api:check` in CI |
| API calls are logged without content | `tests/api-v1.test.cjs`, `tests/api-events.test.cjs` (recording log: source, level, text, no query, path, heading or link) |
| ADR 0001 amendment | `tests/architecture-rules.test.cjs` with new fixture lines |

## Findings for later changes

- **F1** (L9b): the conformance suite should run the same allowed-keys and JSON checks against every backend; `tests/api-v1.test.cjs`'s helpers are a start.
- **F2** (L8 or a later 1.x): a scope change removes notes silently for callers (D7). An optional `{ reset: true }` field on the index change, telling callers to drop caches, would be additive.
- **F3** (L10): "Search notes" and "Show related notes" still call core; the query view moves to `api.v1` (ADR 0010).
- **F4** (L12): `@arethetypeswrong/cli` and an `exports` map when the package is published; the package's `README` with the consumer guide.
- **F5** (later, maintenance): drop the `minimatch` override of Q10 once api-extractor depends on `minimatch` ≥ 11.0.8.
