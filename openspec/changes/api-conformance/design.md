# Design: api-conformance

## Context

See proposal.md, "Why". Today (re-checked 2026-12-08, Evidence below):

- `packages/obsidian-latent/src/` holds the 1.0 contract: `v1.ts` (types), `access.ts` (`getAPI`, `whenReady`), `errors.ts` (`isLatentError`; `createLatentError` is used by Latent but not exported from `index.ts`), `index.ts`. The package is private `0.0.1`, has no `main`, `types` or `exports`, and its `tsconfig.json` has `types: []` and `lib` `ES2022` + `DOM`. `api:types` emits `dist-types/` (git-ignored) with `tsconfig.api.json`; `api:check` and `api:report` run one api-extractor config (`api-extractor.json`), which writes `etc/obsidian-latent.api.md`. `ae-undocumented` and `ae-forgotten-export` are errors.
- `src/api/` maps core to the contract (`createLatentV1` in `latent-v1.ts`, `mapping.ts`, `status.ts`, `events.ts`, `errors.ts`, `registration.ts`). Core validates options (`src/core/retrieval/request.ts`: query 1 to 1,000 characters, `limit` 1 to 100 default 10, filters at most 8 deep and 64 in all, related text at most 10,000, `maxChars` 1 to 100,000 default 20,000).
- Test helpers already build a real core: `tests/helpers/index-setup.cjs` (a `VaultIndex` with a real `IndexScope` over fake ports, fake-indexeddb, `excludeRules`), `search-setup.cjs` (a `SearchService` with a real `KeywordIndex` and the concept embedder), and the related and section tests build `RelatedService` and `SectionReader` on top. `tests/obsidian-link-text.test.cjs` drives the real `ObsidianLinkText` over a fake metadata cache. `plain-data.cjs` has `assertPlain`; `recording-log.cjs` the recording log.
- CI's `check` job runs `npm run --if-present api:check` (`ci.yml:80`, comment at 78 to 79); the test step's comment (`ci.yml:109`) says the suite comes "from public-api-v1 on". `npm test` takes about 14.5 s locally (1,319 tests).
- The lint block for `packages/obsidian-latent/**/*.ts` (`eslint.config.mjs:208`) applies the folder rule and bans `obsidian`, Node, `electron` and the heavy packages.

## Goals / Non-Goals

**Goals:** a fake a caller can test against that behaves like Latent where the contract speaks; one suite of contract cases any backend can run in any runner; both run in `npm test` on every OS against Latent's own backend and the fake; `api:check` required in CI; the 0/0 `ready` status gone.

**Non-Goals:** imitating Latent's ranking, snippets or Obsidian's link resolution in the fake; checking timing (the status throttle) in the suite; any change to `api.v1`'s contract or the main report; publishing the package (L12).

## Accepted picks

Christoph accepted picks 1 to 12 as recommended on 2026-12-08 in the api-conformance BRIEF thread: "picks ok" (21:41:40Z, message `cmsg_01JFeYtwwdns7gBVg3jASaW5UN2BBkGVDo1UomPfsrsnvn`; runs file `latent/runs/api-conformance.md`, row 1). No pick in the runs file differs from the PROPOSE brief.

| # | Pick | Accepted | Here |
| --- | --- | --- | --- |
| 1 | One change, about 11 tasks, `0.10.0`; above 15 tasks the status fix leaves for a fast track and the docs shrink to `docs/api.md` | 15 tasks, no split (13 until UPDATE-3 added 4.2 and 4.3, D12) | tasks.md |
| 2 | A separate entry `obsidian-latent/testing` with its own report; main entry and report unchanged; imported by path until L12 | as picked | D1 |
| 3 | `createFakeLatent({ notes, excluded?, returnableProperties?, status?, semantic? })` → `{ api, v1, control }`; sections as core, term-overlap ranking, `link` = path without `.md` + `#` + last heading, the same checks, limits and codes, `control` (`setStatus`, `setNote`, `failNext`, `unload`); no timers, I/O or dependency | as picked | D2 |
| 4 | `runConformance(name, createBackend, { test })`, own fixture (about 6 notes), optional `control`, cases gated by `supports()` and reported as skipped, a fresh backend per case group | as picked; the options became `{ test, skip?, unsupported? }` and skips are declared up front (Christoph, APPLY-1 answer, 2026-12-08) | D3 |
| 5 | What is checked and what is not | as picked | D4 |
| 6 | `tests/api-conformance.test.cjs`: built-in backend (hybrid and keyword-only) and the fake; the real model not used | as picked | D6 |
| 7 | `api:check` without `--if-present`, the two CI comments; `docs/ci-and-releases.md`, `docs/api.md`, `docs/architecture.md`, `AGENTS.md` | as picked | D8 |
| 8 | Status fix in scope if one task | in scope, one task | D5 |
| 9 | No new log points; the fake and suite never log; the recording-log check on the built-in run | as picked | D9 |
| 10 | No ADR | as picked | D10 |
| 11 | No new library | as picked | D10, Libraries |
| 12 | `0.10.0` at ARCHIVE, `0.10.0-beta.N` at gate V, read-only VERIFY in the dev vault, light phone check, no proxy check | as picked | D11 |

## Decisions

The decisions below that went beyond the accepted picks (D1 to D8; the brief's open questions Q1 to Q7 map as Q1 → D2, Q2 → D3, Q3 → D6, Q4 → D1, Q5 → D5, Q6 → D7, Q7 → D8) were accepted by Christoph on 2026-12-08, api-conformance gate P, "go UPDATE-1, all accepted", 21:57:35Z (message `cmsg_01JFeYtwwdns7gBVg3jASaW5VfCxLp8JcX4Xu9P2w4xXfV`; runs file `latent/runs/api-conformance.md`, row 4), with the gate P findings of UPDATE-1 folded in (D4 grouping, D6 wrappers). D12 (UPDATE-3) was accepted by Christoph on 2026-12-09 (see D12). No decision in this design is Proposed any more.

### D1. The testing entry and its report (Q4) — accepted by Christoph on 2026-12-08, api-conformance gate P, "go UPDATE-1, all accepted", 21:57:35Z

- **Files** (`packages/obsidian-latent/src/testing/`): `index.ts` (re-exports only), `markdown.ts` (the fake's Markdown model, D2), `requests.ts` (the option checks and filters, D2), `fake.ts` (`createFakeLatent`), `fixture.ts` (the suite's vault, D3), `checks.ts` (the suite's small assertions and the allowed-keys check), `conformance.ts` (`runConformance` and the case groups, D4). Every file imports only from inside the package: the contract types from `../v1`, `createLatentError` and `isLatentError` from `../errors`. Nothing from `src/`, no `obsidian`, no Node module, no `node:*`, no `window` (no timers at all).
- **Exports** (`testing/index.ts`): `createFakeLatent`, `runConformance` and the types `FakeLatentOptions`, `FakeNote`, `FakeLatent`, `FakeControl`, `ConformanceOptions`, `ConformanceGap`, `ConformanceBackend`, `ConformanceControl`, `ConformanceFixture` (D2, D3), plus `export type { … } from '../v1'` and `'../errors'` for the contract types they name (`LatentApi`, `LatentV1`, `IndexStatus`, `LatentErrorCode`, `NotReadyReason` and everything those reach). Why re-export: api-extractor's `ae-forgotten-export` (an error here, as in the main config) fails on a type the entry names but does not export, and the contract is not an external package to api-extractor until the package resolves by name (L12). The cost: the testing report repeats the contract's declarations, so a contract change shows in both reports (`npm run api:report` writes both). Alternative rejected: `ae-forgotten-export` off for the testing config (the report would then not catch a testing type the entry forgot to export). If api-extractor renders the re-exports differently than expected, APPLY keeps whichever form passes with both messages as errors and notes it in the task.
- **Report**: a second config `packages/obsidian-latent/api-extractor.testing.json`, the same as `api-extractor.json` except `mainEntryPointFilePath` `<projectFolder>/dist-types/testing/index.d.ts` and `apiReport.reportFileName` `obsidian-latent-testing` (report `etc/obsidian-latent-testing.api.md`, temp folder `dist-types/api-report-testing/`). `tsconfig.api.json` already emits every file under `src/` (`rootDir` `src`), so `dist-types/testing/index.d.ts` comes with no change. Root scripts: `api:check` = `npm run api:types && api-extractor run -c …/api-extractor.json && api-extractor run -c …/api-extractor.testing.json`; `api:report` the same with `--local` on both. The main report does not change: `index.ts` does not reach `testing/`.
- **Type checks and lint**: `npm run typecheck` already checks the package's `tsconfig.json` (`include: ["src"]`), so `testing/` is typed under `types: []` (no Node types). The package's lint block already covers `packages/obsidian-latent/**/*.ts`. TSDoc on every exported name (`ae-undocumented` is an error).
- **Nothing in `src/` imports the testing entry**: `eslint-rules/folder-boundaries.mjs` reports any import from `src/` (including `src/api/`) into `packages/obsidian-latent/src/testing/`, with fixture lines under `tests/fixtures/architecture/` and cases in `tests/architecture-rules.test.cjs` (`src/api/` importing `packages/obsidian-latent/src/testing` is reported; its import of the main entry stays allowed). `tests/bundle.test.cjs` gains a check that no input of `main.js`'s esbuild metafile lies under `packages/obsidian-latent/src/testing/`. Inside the package, the main entry never imports `testing/` (reviewed; the report would show it).

### D2. The fake's rules (Q1) — accepted by Christoph on 2026-12-08, api-conformance gate P, "go UPDATE-1, all accepted", 21:57:35Z

Written in the package (it cannot import `src/`), aimed at about 350 lines across `markdown.ts`, `requests.ts` and `fake.ts`.

- **Options**: `notes: Readonly<Record<string, FakeNote>>` (vault path → `FakeNote`, which is the Markdown as a string or `{ markdown, modified? }` with `modified` an ISO date-time); `excluded?: readonly string[]` (note paths, or folders written with a trailing `/`); `returnableProperties?: readonly string[]` (case-insensitive, as core); `status?: Partial<IndexStatus>` (merged over the default); `semantic?: boolean` (default `true`). Only `.md` paths are notes.
- **Sections**, as core and ADR 0005: frontmatter (`---` at line 0 to the next `---`) is stripped; ATX headings (`#` to `######`, outside fenced code) start sections; a section runs to the next heading of the same or a higher level; heading path = the texts of its heading and every heading above, outermost first; ordinals among siblings with the same text under the same parent, from 1, `headingOrdinals` present only when one is above 1; text before the first heading is the preamble (heading path `[]`), present only when it is not blank; a heading with no body of its own has no section of its own; `lines` are 0-based inclusive in the whole file. Not imitated: setext headings, `%% comments %%` removal, Obsidian's heading normalisation (documented).
- **Facts for filters**: tags from frontmatter `tags` (a scalar, `[a, b]` or a `- a` list) and inline `#tag` in the body outside code; properties from flat frontmatter `key: value` pairs (scalars: string, number, `true`/`false`; flow and block lists); `modified` from `FakeNote.modified`, else unknown. Filters as core (`src/core/retrieval/filters.ts`): three-valued; an unknown (no time for `modified`) never matches, also under `not`; `folder` by path prefix; `tag` with its sub-tags; `property` only for a returnable property (else `invalid-argument`), with the eight operators.
- **Tokens**: lower case, NFD with combining marks removed (`ä` → `a`, `ß` → `ss`), split on anything that is not a letter or a digit (`\p{L}\p{N}`); a token of one character is dropped.
- **Ranking**, every mode: a section's terms are its heading path, the note's name and its text; score = distinct query terms found in the section / distinct query terms, so in (0, 1]; sections with no query term are not hits; ties by path, then line. At note level the note's best section score, its locator `{ path }`. `snippet` = the first 160 characters of the section's text with the heading line left out. Deterministic: no randomness, no time.
- **Mode and `partial`**: `mode` answers as asked; with `semantic: false` a `hybrid` search answers `keyword` and a `semantic` one rejects `not-ready`, reason `model-missing`. `partial` is true when the status' `state` is not `ready`.
- **`related`**: the target's terms (a note's sections, a locator's section, or the text) ranked as a search; the target note itself never returned at note level, the target section never at section level; for a section target the fake also leaves the target's note out at note level (stricter than core, which may return it; the suite does not check this, D4); defaults as core (`level` `note`). With `semantic: false`: `{ text }` rejects `not-ready` `model-missing`, `{ path }` and `{ locator }` reject `not-ready` `no-vectors`. A target in an excluded note rejects `excluded`; a missing note or section `not-found`.
- **`readSection`**: by path, heading texts and ordinals (never lines); the section's lines as now, `text` the section from its heading line (or the whole note without frontmatter for no headings), cut at `maxChars` at the end of a line with `truncated: true`; `stale` is false when the caller's `lines` equal either the section's own lines (up to the next heading of any level) or those of the returned text (its whole extent), else true, as core (retrieval spec, "A section read reports when its lines moved"). Excluded → `excluded`, before anything is read; missing → `not-found`.
- **Links**: path without `.md`, plus `#` and the last heading when the locator has a heading; the preamble and note level link to the note. Documented: real Latent uses Obsidian's shortest unique name and the heading path when the last heading repeats.
- **Option checks**: the same limits and codes as core, written in `requests.ts` (query trimmed 1 to 1,000 characters; `limit` an integer 1 to 100; `level`, `mode` from their sets; a filter of exactly one known kind, at most 8 deep and 64 in all; related exactly one target kind, text 1 to 10,000; `maxChars` 1 to 100,000; a `signal` already aborted → `aborted`). Every rejection is `createLatentError(code, reason?)`, so its message is the fixed one.
- **Status**: default `{ state: 'ready', counts, semantic }` with `counts` = the in-scope notes and their sections, recomputed after `setNote`; `status` and `setStatus` merge over it. Every answer is a new plain object.
- **`control`**: `setStatus(status)` merges and calls status listeners at once with a copy (no throttle); `setNote(path, note | null)` adds, changes or removes a note and calls index listeners with `{ paths: [path] }` unless the path is excluded; `failNext(code, reason?)` makes the next `search`, `related` or `readSection` reject with that error, once; `unload()` makes every later call reject `not-ready` `unloaded`, `status()` answer `{ state: 'starting', counts: { notes: 0, sections: 0 }, semantic: false }` (as the plugin after `dispose`), drops every listener, and `api.versions` stays (the caller's fake `app` decides what `getAPI` sees). A listener that throws does not stop the next one; the fake swallows it silently (no logger).

### D3. The suite's API (Q2) — accepted by Christoph on 2026-12-08, api-conformance gate P, "go UPDATE-1, all accepted", 21:57:35Z; skips declared up front accepted by Christoph on 2026-12-08, api-conformance APPLY-1, "yes", 22:11:22Z (message `cmsg_01JFeYtwwdns7gBVg3jASaW58346GaEWszeAJAyB6vd8Rb`)

```ts
interface ConformanceFixture {
  readonly notes: Readonly<Record<string, string>>;      // vault path → Markdown, LF
  readonly excluded: readonly string[];                  // the note paths a backend must treat as excluded
  readonly excludedFolder: string;                       // every excluded note lies in it: 'Private'
  readonly returnableProperties: readonly string[];      // ['owner']
}
interface ConformanceControl { setNote?(path: string, markdown: string | null): void | Promise<void>; unload?(): void | Promise<void> }
interface ConformanceBackend { readonly v1: LatentV1; readonly control?: ConformanceControl; dispose?(): void | Promise<void> }
type ConformanceGap = 'set-note' | 'unload' | 'events' | 'related' | 'read-section';
interface ConformanceOptions {
  test(name: string, fn: () => Promise<void>): unknown;  // node:test, vitest and jest fit
  skip?(name: string, reason: string): unknown;          // e.g. (n, r) => test.skip(`${n} (${r})`)
  unsupported?: readonly ConformanceGap[];               // what the backend cannot do, declared up front
}
function runConformance(name: string, createBackend: (fixture: ConformanceFixture) => ConformanceBackend | Promise<ConformanceBackend>, options: ConformanceOptions): void;
```

- **Registration**: `runConformance` calls `options.test` (or `skip`) once per case group, synchronously, with the name `<name>: <group>`, deciding what to skip from `unsupported` alone, never from the backend (which may only exist inside a running test: `createBackend` may return a Promise, and Vitest and Jest cannot register tests from inside one). Each group that runs creates its backend, runs its checks in order, and disposes the backend in a `finally`. A fresh backend per group (pick 4), about 11 groups.
- **Skips**: the caller lists what its backend cannot do in `unsupported`, one `ConformanceGap` per need: `'set-note'` (no `control.setNote`), `'unload'` (no `control.unload`), `'events'` (`supports('events')` false), `'related'` (`supports('related')` false), `'read-section'` (`supports('read-section')` false). A group that needs a listed value is reported skipped at registration: `skip(name, reason)` when given, else `test('skipped: <name>: <group> (<reason>)', async () => {})`, the reason naming the value. A group that is not skipped and finds at run time that a need is missing does not skip itself: it fails with `<group> / needs: <what is missing>; list '<value>' in unsupported`. A check that depends on search by meaning runs its keyword-only variant when `status().semantic` is false (for example: `related({ text })` must reject `not-ready`); that choice is made inside the running case, not at registration.
- **Failures**: the suite's own checks (`checks.ts`: `equal`, `ok`, `keysOnly`, `plain`, `rejects`) throw an `Error` whose message is `<group> / <check>: <what differed>` (for example `privacy / search 'zebrafinch': returned Private/Secret.md`). Values are shown with `JSON.stringify`, cut at 200 characters. No `node:assert`; `rejects` checks with `isLatentError`, never `instanceof`.
- **The fixture** (`fixture.ts`, plain strings in the source, LF, no files on disk): six notes, English and German —
  - `Notes/Lakehouse.md`: frontmatter `owner: team-a`, `tags: [data]`; a preamble; `# Lakehouse`, `## Advantages`, `## Operations`.
  - `Notes/Pipeline.md`: `# Week 1` › `## Notes`, `# Week 2` › `## Notes` twice (ordinal 2), each with text.
  - `Notes/Plain.md`: no headings, one paragraph (the whole note is the preamble).
  - `Latent DE/Datenqualität.md` (written with `ä`, NFC): `# Datenqualität`, `## Prüfungen`, German text with umlauts; inline `#qualität`.
  - `Projects/Plan.md`: frontmatter `owner: team-b`, `status: done` (not returnable); `## Budget`.
  - `Private/Secret.md` (excluded): a heading `# Secret` and the word `zebrafinch`, which no other note holds.
- **Fixture in Latent's own tests**: the built-in backend gets the fixture through `createBackend` like any backend (D6).

### D4. The cases (pick 5) — accepted pick; grouping accepted by Christoph on 2026-12-08, api-conformance gate P, "go UPDATE-1, all accepted", 21:57:35Z

| Group | Checks |
| --- | --- |
| surface | `apiVersion` is semver `1.x.y`; `supports` true for `search`, `related`, `read-section`, `events`, `link`, false for `''` and an invented name (a feature planned for a later 1.x, such as `links`, is not checked, so a 1.1 backend still passes); the eight members are functions or the string |
| status | keys only `state`, `progress`, `counts`, `updatedAt`, `error`, `semantic`; `counts` integers ≥ 0 and `counts.notes` at most the fixture's in-scope notes; `semantic` boolean; plain JSON; a changed answer does not change the next |
| search shape | for a few queries, levels and modes: envelope keys `results`, `partial`, `mode`; hit keys `locator`, `title`, `link`, `snippet`, `score`; locator keys `path`, `headings`, `headingOrdinals`, `lines`; plain JSON; scores in (0, 1], not increasing; at most `limit` hits (`limit` 1 and 2); `level` `note` gives locators with only `path`; `mode` one of the three, `keyword` when `semantic` is false and `hybrid` was asked; a changed result does not change the next answer |
| links | every hit's `link` is not empty, has no `.md` and no `[[`, `]]` or `|`, and holds `#` when the locator has a heading |
| round trip | every hit of three searches (section level, note level, the German note) read back with `readSection(hit.locator)`: same `path`, `headings`, `headingOrdinals` and `link`; `text` starts with the heading line when there is a heading; keys only `locator`, `link`, `text`, `stale`, `truncated`; `stale` false; `maxChars` 20 gives `truncated: true` and at most 20 characters; the repeated `Week 2` › `Notes` with ordinal 2 reads its own text |
| related | (skipped when `related` is listed unsupported) note, locator and text targets: same envelope and key checks; for a note (`{ path }`) target, never the target note at note level; for a locator target, only that the target section is not returned at section level (the retrieval spec lets a section target return other sections of its note); keyword-only: `{ text }` rejects `not-ready` |
| filters | `folder: Notes` gives only `Notes/` paths; `tag: data` only `Notes/Lakehouse.md`; `property owner eq team-a` only that note; a property that is not returnable → `invalid-argument`; `not` and `all`/`any` as their parts say |
| errors | `invalid-argument` for an empty query, 1,001 characters, `limit` 0 and 101, an unknown filter kind, a related target with two kinds; `not-found` for a missing heading and a missing note; `aborted` for an already aborted signal; each recognised by `isLatentError`, its `message` holding none of the input (the `excluded` code is checked in the privacy group) |
| privacy | the word only the excluded note holds, in every mode and level and with `folder: Private`: no hit from `Private/`; related with that word as text: none; no hit's `link` or `snippet` names it; reading the excluded note and using it as a related target reject `excluded`, recognised by `isLatentError`, the `message` holding none of the input |
| events | (skipped when `events` or `set-note` is listed unsupported) an index listener hears an in-scope note changed through `setNote` with its path, and never an excluded one; the change is plain data; after unsubscribing, no call |
| unload | (skipped when `unload` is listed unsupported) after `unload`, `search`, `related` and `readSection` reject `not-ready` `unloaded`, `status().state` is `starting`, and no listener registered before is called |

Not checked: ranking quality and order beyond "not increasing", scores across calls, snippet text, the exact link text, the once-a-second throttle and any timing. The codes `backend-failed` and `internal` cannot be provoked through the contract; they are covered by the fake's `failNext` test and by `tests/api-errors.test.cjs` for Latent.

### D5. The status fix (Q5, pick 8) — in scope, accepted by Christoph on 2026-12-08, api-conformance gate P, "go UPDATE-1, all accepted", 21:57:35Z

**Cause** (read in the code, matches VERIFY-1 of `public-api-v1`): `onLayoutReady` starts search, then `IndexSync.start()` calls `vaultIndex.load()` (core `loading` → API `starting`). When the saved index is loaded, `runLoad` sets core `state` `ready` (or `idle` without a saved index), which the API maps to `ready` (`src/api/status.ts`, `stateOf`). But the API's `counts` come from the keyword index (`keywords.stats()`, D5 of `public-api-v1`), which lives in memory only (ADR 0008) and is filled by the reconcile run that `IndexSync.start()` starts right after the load (`startOnItsOwn('load')`). Between the load's end and that run's `indexing`, the status is `ready` with counts 0/0, and `onStatusChange` delivers it at once (its first change is not throttled).

**Fix** (one task, `src/api/` and core): the keyword index already knows when it has read the vault once: `KeywordIndex.reconciled()` sets a private `built` flag after the first reconcile (`keyword-index.ts:194`, called from `vault-index.ts:765` and `:777`, also when the run only reads keywords: no model, "Index on this device" off). Add `KeywordIndex.isBuilt(): boolean`; `createLatentV1`'s `keywords` dependency becomes `Pick<KeywordIndex, 'stats' | 'isBuilt'>`; `StatusSource` gains `keywordsBuilt`; `stateOf` answers `starting` also when core says `idle` or `ready`, the keyword index is not built and core's `paused` is false. `indexing` and `error` are unchanged (a run in progress already says `indexing`, with progress). While paused before the first read, the status stays `ready` with partial counts, as today (a pause lasts until Obsidian restarts; `starting` until a resume would be wrong). No new log line.

**Tests**: `tests/api-status.test.cjs` (`idle` and `ready` with `keywordsBuilt` false → `starting`; with `paused` → `ready`; `indexing`, `error` unchanged; built → `ready`); `tests/api-v1.test.cjs` and its helper `api-setup.cjs` (the `keywords` fake gains `isBuilt`); one sequence test over the real `VaultIndex` and `KeywordIndex` (`index-setup` plus a real keyword index): statuses heard by an `onStatusChange` listener from `load()` through the first reconcile never hold `ready` with counts 0/0 while the vault has notes. The suite does not test it (timing).

### D6. The built-in run (Q3) — accepted by Christoph on 2026-12-08, api-conformance gate P, "go UPDATE-1, all accepted", 21:57:35Z

- **Helper** `tests/helpers/conformance-backend.cjs`: `builtInBackend({ semantic })` returns a `createBackend(fixture)` that builds, per case group, `searchSetup({ files: fixture.notes, excludeRules: 'folder: <excludedFolder>', ready: semantic, … })` (the real `VaultIndex`, `IndexScope`, `KeywordIndex`, `SearchService` over fake-indexeddb and the concept embedder), a `RelatedService` and a `SectionReader` as the related and section tests build them, `returnableProperties` from the fixture through the scope's settings, the real `ObsidianLinkText` over a fake vault and metadata cache made from the fixture's paths and headings (as `tests/obsidian-link-text.test.cjs`), and `createLatentV1` with fake timers and the recording log. `globalThis.indexedDB` is a fresh `IDBFactory` per group.
- **Keyword-only**: `ready: false` (the model is missing), so `semantic` is false, searches answer `keyword` and related calls reject `not-ready`.
- **Control**: `setNote` changes the fake reader's files and the fake vault's notes, then `await index.sync([path])` (or `applyChanges` for a removal), as `tests/vault-index-changes.test.cjs` does; `unload` calls the handle's `dispose`. `dispose` disposes the index.
- **Exclusion** reaches `IndexScope` as one folder rule (`folder: Private`), so the built-in backend and any other backend decide by their own rules; the fixture's `excluded` list is for the checks.
- **Time**: the six notes build in well under 100 ms; about 11 groups × 2 modes. Target: the file under 3 s on a laptop, so `npm test` stays near 15 s. APPLY measures and reports it.
- **Log check**: the helper collects every recording log of every group (API, search, related, sections, index, scope, keyword index). A last `test` after both `runConformance` calls asserts: no `public-api` or retrieval line, at any level, holds a fixture query, path, heading, link or note text (`JSON.stringify` of message and details); no line of any source holds `Private/`, `Secret` or `zebrafinch`. The vault index's own debug lines may name in-scope paths by design (`vault-index.ts:693`, `debugNote`), so they are checked only for the excluded note.
- **The fake** runs through `runConformance('fake', (fixture) => { const fake = createFakeLatent({ notes: fixture.notes, excluded: fixture.excluded, returnableProperties: fixture.returnableProperties }); return { v1: fake.v1, control: fake.control }; }, { test })`, and once with `semantic: false`.
- **A broken backend** (`tests/api-conformance-catches.test.cjs`): the fake wrapped so that it (a) adds a hit from `Private/Secret.md` to a search whose query contains `zebrafinch` (only then, so the round-trip group never reads it back) → privacy; (b) adds a key `chunkId` to each search hit → search shape; (c) answers `not-found` for a read of an excluded note → privacy; (d) returns search scores above 1 → search shape; (e) appends `.md` to the `link` in both `search` and `readSection` answers (so the round trip still sees equal links) → links. The suite is run with a collecting `test` that records which groups fail, and each wrapper must fail exactly the group named after it.
- A case the built-in backend fails is a bug fixed in this change when the fix restores the spec; if the fix would change the contract, APPLY stops (UPDATE, Christoph).

### D7. The spec (Q6) — accepted by Christoph on 2026-12-08, api-conformance gate P, "go UPDATE-1, all accepted", 21:57:35Z

The `public-api` delta: six ADDED requirements, each kept under 500 characters for `--strict` and so split by behaviour: "A fake of the API ships for callers' tests", "A caller drives the fake through its control", "A conformance suite checks any backend against the contract" (what it checks), "The suite runs in any test runner and says what it skipped" (how it registers, skips and fails), "Latent's backend and the fake pass the conformance suite" (with the log rule of D6), "The test tools stay out of the plugins that use the API". MODIFIED "The status says what works on this device" (D5): its three scenarios kept word for word, a fourth "Right after the saved index has loaded" added; the main spec's "(calls may answer by keyword then)" moved from the requirement text into that scenario to stay under 500 characters, with the same meaning. No requirement removed; no other capability touched.

### D8. Docs and CI (Q7, pick 7) — accepted by Christoph on 2026-12-08, api-conformance gate P, "go UPDATE-1, all accepted", 21:57:35Z

- `docs/api.md`, a section "Testing your plugin": importing the testing entry by path until L12; a `node:test` example that puts `createFakeLatent`'s `api` on a fake `app` (`{ plugins: { plugins: { latent: { api } } }, workspace }`), reaches it with `getAPI`, runs a filtered search, reads a hit back, and checks an error with `isLatentError` after `failNext`; driving events with `control.setNote` and `setStatus`; running `runConformance` against a caller's own wrapper of `api.v1` (for example a port that adds caching); what the fake does not imitate (Obsidian's link names and heading-path links, ranking and snippets, comment removal, setext headings, the status throttle, the keyword-only reasons beyond `model-missing` and `no-vectors`).
- `docs/architecture.md`: the package row (the testing entry exists; its files), the tests paragraph (the conformance runs and the backend helper), the libraries table unchanged.
- `docs/ci-and-releases.md`: `api:check` is required and checks both reports; the conformance suite runs in `npm test` on all three OS.
- `AGENTS.md`: status line (`api-conformance`); the "public API is a contract" pitfall: the conformance suite exists, runs against every backend, and a contract change updates the fake and the suite in the same change; `npm run api:report` writes both reports.
- `.github/workflows/ci.yml`: `npm run api:check` (no `--if-present`), its comment says it checks both reports; the test step's comment names the conformance suite. No other workflow or script edit.

### D9. Log points (pick 9) — accepted pick

**No log points**: none added, changed or removed, and no new source. The fake and the suite run inside a caller's tests and have no logger; anything they wrote would reach the caller's console (and `no-console` already applies to `packages/**`). The status fix adds no line, nor does the cancel fix (D12). `src/api/`'s `public-api` lines (D9 of `public-api-v1`) stay; the built-in run's recording-log check (D6) is the test that they and retrieval's lines hold no fixture content.

### D10. No ADR, no library (picks 10, 11) — accepted picks

ADR 0010 item 6 already names the suite as the behavioural guard, and `openspec/config.yaml` already says a change to the public API runs the suite against every backend; the rule "a contract change updates the fake and the suite" goes into `AGENTS.md`. The testing entry is a packaging detail inside the package, revisited at L12. Libraries: below.

### D11. Release and checks (pick 12) — accepted pick

`0.9.0` → `0.10.0` at ARCHIVE (feature; API stays `1.0.0`), beta `0.10.0-beta.N` at gate V from `feat/api-conformance`. VERIFY in the dev vault, read only (tasks 6.1). "(human, mobile)": the plugin loads and "Search notes" works. No proxy check. Copilot Agents' row 18a can start after the merge, importing the testing entry by path or git URL until L12.

### D12. A user cancel lets the keyword index finish its first read (VERIFY-2 W1) — accepted by Christoph on 2026-12-09, api-conformance VERIFY-2, "go UPDATE-3", 06:17:19Z (message `cmsg_01JFeYtwwdns7gBVg3jASaW525HrZy4NHtYrES6DZKGQZf`; runs file `latent/runs/api-conformance.md`, row 14)

**Problem** (VERIFY-2, reproduced in the dev vault): cancelling the run after the load, before the keyword index has read the vault, leaves the keyword index empty (`isBuilt()` false), `status()` `starting` with 0/0 (D5) and every search empty until the next reconcile (the 30-minute timer, a scope change or a build by hand). With "Index on this device" off the whole run is the keyword read; with it on, a cancel during `keywordPass` (the first seconds) does it.

**Rule**: only a cancel by the user (`cancel()`, `stop('user')`) of a **reconcile** while the keyword index has **not been reconciled since the start** (this session) changes. The run then stops embedding after the batch in flight as today (notes completed stay, a partly embedded note is not stored); before it ends it reads the notes in scope that the keyword index lacks or holds older, for keywords only (no model, no embedding, nothing written to IndexedDB), calls `keywords.reconciled()`, and ends with outcome `cancelled`, `by: 'user'`, as today. No run starts at once afterwards, as today. This holds for a run that embeds (cancel during `keywordPass`, or during the embedding before it: `keywordPass` runs first, so then only the embedding is left) and for one that does not (device off, model missing).

**Unchanged, stopping at once**: `pause`, `device-off`, `scope-change` (its queued reconcile follows anyway), `dispose`/unload, `deleteIndex` (it stops at once; note that `deleteIndex` (`vault-index.ts:437`) and `dispose` (`:552`) call `stop('user')` themselves, so the extra read must follow `cancel()` only, not every `stop('user')`), a user cancel once the keyword index has been reconciled, and a sync run (`kind` `sync`). A pause before the first read leaves the keyword index incomplete until Resume; the status says `ready` with partial counts as D5 already says.

**Scope and log**: the scope is asked before every keyword read, as `keywordPass` does (`pending` is out); nothing out of scope is read. No new log point: the existing "Index build cancelled" info line stays the run's one end line, its counts the embedding's.

**Core shape**: `KeywordSink` (`src/core/vault-index/keyword-sink.ts`) gains a read-only `isBuilt(): boolean` (true once `reconciled()` was called), so `vault-index` still imports nothing from `retrieval`; `KeywordIndex` already has `isBuilt()` (task 4.1), and every fake `KeywordSink` in `tests/` (`tests/helpers/recording-sink.cjs` and any other) implements it. The name reuses `isBuilt` (UPDATE-3's pick over a new `isReconciled`: one name for one flag). Where in `VaultIndex` the extra read sits (for example: the keyword read of `keywordPass` and of `indexNote` honours a user cancel only while `!keywords.isBuilt()`, or a keyword-only pass after the stop) is APPLY's choice, as long as every rule above holds.

**Status while it finishes**: the run stays `indexing` (no new state, no new field); the progress notice of a build by hand ends as for any cancel. The API's `status()` then answers `ready` with the keyword index's counts: D5's rule holds unchanged.

**Spec**: the rule is an ADDED `vault-index` requirement "A cancel lets keyword search read the vault first" (with the scenarios "Cancel the first run after a start" and "Pause during the first run after a start"), because "A build can be cancelled" (474 characters) cannot take it under 500; that MODIFIED requirement keeps its text and its first two scenarios word for word, and "Cancel a run that started on its own" adds that the keyword index holds every note in scope.

**Cost**: the extra read after a cancel costs note reads, never model work; it happens at most once per session (after it the keyword index is built).

## Libraries

| Library | Decision | Why |
| --- | --- | --- |
| `node:assert` | Rejected | Node only, and the package has `types: []`; the suite's own checks are a few small functions |
| `zod`, `ajv` (shape checks) | Rejected | The allowed-keys check is about 30 lines (F1 of `public-api-v1`; `tests/helpers/plain-data.cjs` is a start) and would add a runtime dependency to every caller's tests |
| `minisearch` in the fake | Rejected | A runtime dependency in every consumer's tests; term overlap is enough for a fake (pick 3) |
| `fast-check` (property tests) | Not now | The fixture cases cover the contract's promises; property tests can come with a second backend |
| `tsd`, `expect-type` | Not now | The fake is typed as `LatentV1` and the suite compiles under `typecheck`, which exercises the types from a caller's side (D8 of `public-api-v1`) |
| vitest, jest | Not needed | The runner is injected; Latent's own tests stay on `node:test` |

Nothing reaches `main.js`: the testing entry is never imported from `src/` (lint and bundle check, D1).

## Platform differences

None for the plugin: the status fix and the cancel fix (D12) apply on desktop and mobile alike (the keyword index runs on every device, ADR 0008). The fake and the suite run in any JavaScript runtime with `AbortController` (Node 24, browsers, Electron). The conformance tests run on Windows, macOS and Linux in CI: the fixture is in source (no files on disk, LF), paths are vault paths with `/`, and nothing depends on the OS.

## Risks / Trade-offs

- [The fake drifts from Latent] → the same suite runs against both in every CI run; a contract change updates the fake and the suite in the same change (`AGENTS.md`).
- [The suite is too weak to catch a real break] → the broken-backend test proves each privacy, shape, code and score case fails when it should (D6).
- [The suite is too strict for another backend (Smart Connections)] → only contract promises are checked; ranking, snippet text, link text and timing are left out (D4); a backend's gaps, declared up front in `unsupported`, are reported as skips, not failures, where the contract makes a feature optional; an undeclared gap fails and names what to list (D3).
- [The testing report repeats the contract] → accepted: both reports change together and `api:report` writes both (D1).
- [`npm test` gets slower] → six notes, fresh in-memory databases, about 22 groups; APPLY measures (D6).
- [A cancel no longer stops at once during the first run after a start] → only the keyword read goes on (reads, no model, nothing stored), once per session; Pause, device off, scope change and unload still stop at once (D12).
- [The status fix hides a real `ready`] → `starting` only until the first keyword read after a start, never while paused, never over `indexing` or `error` (D5).

## Migration Plan

None: no stored data, no setting. Callers that do not import the testing entry see no change. Rollback is reverting the change.

## Evidence

### Facts re-checked on 2026-12-08 (PROPOSE)

| Fact (brief section 2) | Holds? | Source |
| --- | --- | --- |
| `origin/main` at `5ed6629` (PR 20, `0.9.0`); no open PR, no `feat/api-conformance`, no `0.10.0*` tag; local `main` clean | Yes; `feat/api-conformance` cut from `5ed6629` | `git fetch`, `git branch -a`, `gh pr list`, `git ls-remote --tags` |
| `packages/obsidian-latent/src/` = `index.ts`, `v1.ts`, `access.ts`, `errors.ts`; `createLatentError` not exported from `index.ts`; private `0.0.1`, no `main`/`types`/`exports` | Yes | read |
| `api:types` emits `dist-types/` with `tsconfig.api.json`; `api:check`/`api:report` run one config | Yes | `package.json:12-14`, `.gitignore:59` |
| `ci.yml:80` runs `npm run --if-present api:check`, comment at 78 to 79; `ci.yml:109` "from public-api-v1 on" | Yes | `.github/workflows/ci.yml` |
| `docs/ci-and-releases.md:28` "Not there yet: the conformance suite"; `AGENTS.md` "(not there yet)"; `docs/architecture.md:43` the fake and suite as target | Yes | `grep` |
| `openspec/specs/public-api/spec.md` exists; ADRs 0001 to 0010 Accepted; next 0011 | Yes (no ADR in this change) | `ls`, `grep Status` |
| `search-setup.cjs` builds a `SearchService` over a real vault index with a concept embedder; `api-setup.cjs` a v1 over fake core; `plain-data.cjs` has `assertPlain` | Yes | read |
| `src/api/status.ts` maps `!started || loading` → `starting`, `idle` → `ready`, counts from the keyword index | Yes; cause confirmed (D5) | `src/api/status.ts`, `src/api/latent-v1.ts` |
| `npm test` on `5ed6629` | 1,319 tests pass, 14.5 s wall time | run 2026-12-08 |

### The 0/0 status

| Step | Code |
| --- | --- |
| Search starts, then `IndexSync.start()` loads | `src/main.ts:258-262`, `src/core/vault-index/index-sync.ts:104-120` |
| Load ends with `state` `ready`/`idle`, counts from the store | `src/core/vault-index/vault-index.ts:599-626` |
| API maps `idle`/`ready` → `ready`, counts from the keyword index | `src/api/status.ts:27-30`, `src/api/latent-v1.ts:52-60` |
| The keyword index is filled by the run after the load and marks itself built | `index-sync.ts:119` (`startOnItsOwn('load')`), `vault-index.ts:765`, `:777`, `keyword-index.ts:194-198` |
| The first status change is delivered at once | `src/api/events.ts` `checkStatus` |

### A cancel of the first run (D12, re-checked at `79e7a62` on 2026-12-09)

| Step | Code |
| --- | --- |
| `cancel()` is `stop('user')`, which sets `run.cancelled` | `src/core/vault-index/vault-index.ts:325`, `:333-343` |
| Every loop ends at `stopped(run)` | `vault-index.ts:560` |
| `keywordPass` returns at `stopped(run)`, so `reconciled()` is never called for a run that embeds | `vault-index.ts:785-801`, `:763-765` |
| The main loop of `indexNotes` returns at `stopped(run)`, so `reconciled()` is never called for a run that does not embed | `vault-index.ts:767-777` |
| `KeywordSink` cannot say whether the keyword index has read the vault; `KeywordIndex.isBuilt()` is the `built` flag `reconciled()` sets | `src/core/vault-index/keyword-sink.ts`, `src/core/retrieval/keyword-index.ts:91`, `:194-201` |
| The fake sink in the tests | `tests/helpers/recording-sink.cjs` |

### Requirement → test


| Requirement | Test |
| --- | --- |
| A fake of the API ships for callers' tests; A caller drives the fake through its control | `tests/api-fake-markdown.test.cjs` (sections, ordinals, preamble, frontmatter, tags, properties, tokens), `tests/api-fake.test.cjs` (ranking order, modes, `semantic: false`, filters, option checks and codes, links, `readSection`, `control`, events, unload, plain data, `getAPI` on a fake `app`), the suite against the fake, `npm run api:check` (testing report) |
| A conformance suite checks any backend against the contract | `tests/api-conformance-catches.test.cjs` (each broken backend fails its group) |
| The suite runs in any test runner and says what it skipped | `tests/api-conformance-catches.test.cjs` (a backend without `control` listing `set-note` and `unload` reports skips, with and without `skip`; a backend listing `related` skips the related group, and the same backend not listing it fails that group with the `needs:` message; a failure names its group, check and value), `typecheck` of `testing/` under `types: []`, lint on the package |
| Latent's backend and the fake pass the conformance suite | `tests/api-conformance.test.cjs` (built-in hybrid and keyword-only, the fake with and without meaning, the log check) in CI on three OS |
| The test tools stay out of the plugins that use the API | `tests/bundle.test.cjs` (no `testing/` input in `main.js`), `tests/architecture-rules.test.cjs` (an import of the testing entry from `src/` is reported), lint on the package (no `obsidian`, Node), `npm run api:check` (main report unchanged) |
| The status says what works on this device (MODIFIED) | `tests/api-status.test.cjs`, `tests/api-v1.test.cjs`, the load-to-reconcile sequence test (D5), the load-cancel sequence test (task 4.3) |
| vault-index: A cancel lets keyword search read the vault first (ADDED); A build can be cancelled (MODIFIED) | the vault-index cancel tests of task 4.2 (device off and on, cancel after the keyword index was built, pause, scope change, device off and dispose, out of scope and `pending`, no new log line), the sequence test in `tests/api-status.test.cjs` (task 4.3), manual check 6.1 (d) |

## Findings for later changes

- **F1** (L12): the testing entry needs `"./testing"` in the package's `exports` map, and the package's README a "Testing your plugin" pointer, when the package is published; until then callers import it by path or git URL.
- **F2** (later, a second backend): the suite's fixture is in English and German only; a backend with language-specific tokenising (Smart Connections) may need more fixture notes, added within the suite as cases, never per backend.
- **F3** (L8): when `links`, `findNote` and the outline arrive (API `1.1`), the fake and the suite gain them in the same change, gated by `supports()`.
- **F4** (later, maintenance): the vault index logs in-scope paths at debug by design (`debugNote`); the conformance log check exempts those lines. If the privacy rule for logs ever tightens to "no path at any level", that check is the place to drop the exemption.
