# Proposal: api-conformance

## Why

`api.v1` (API `1.0.0`, PR 20) is a contract other plugins build on, and today only its types are guarded (the API report). Two things are missing before a caller can rely on it:

- **Callers have nothing to test against** without a running Obsidian and Latent. Copilot Agents' `semantic-index-port` (its roadmap row 18a) is planned "tested against the fake from the `obsidian-latent` types package".
- **Latent has no behavioural guard.** A change that keeps the types but breaks a promise (an excluded note in a result, a locator that does not read back, a code that changes) passes CI today. ADR 0010 (item 6) names a conformance suite as the second guard next to the report: one set of contract cases that every backend passes, the built-in one now and a Smart Connections backend later. The suite also checks the fake, so callers test against something that behaves like Latent.

This change is **L9b** of roadmap row L9 (split at the `public-api-v1` BRIEF; finding F1 of `public-api-v1`). Christoph accepted picks 1 to 12 as recommended on 2026-12-08 ("picks ok", design.md, "Accepted picks").

## What Changes

- **A testing entry `obsidian-latent/testing`** in the package (`packages/obsidian-latent/src/testing/`), with its own API report `etc/obsidian-latent-testing.api.md`. `npm run api:types`, `api:check` and `api:report` cover both entries. The main entry and its report do not change, so a caller's plugin bundle never carries the fake. Until the package is published with an `exports` map (L12), callers and Latent's own tests import it by path.
- **`createFakeLatent(options)`**: an in-memory `api.v1` over a few Markdown notes for callers' tests: sections per heading with heading paths, ordinals and a preamble as the contract's locators describe (the differences from Latent's split are listed in design.md D2), a deterministic keyword ranking for every mode, the 1.0 option checks, limits and seven error codes, filters, links `path-without-.md#Heading`, excluded paths that are never returned or named, and a `control` to set the status, change a note (fires `onIndexChange`), fail the next call with a code, and unload. No timers, no I/O, no dependency.
- **`runConformance(name, createBackend, { test, skip?, unsupported? })`**: a framework-agnostic conformance suite (it takes the caller's runner's `test(name, fn)`; no runner, no `node:assert`, no Node import), with its own fixture vault and its own checks. It checks the surface, the status, the envelope and the allowed keys, plain JSON, the locator round trip through `readSection`, the error codes with `isLatentError`, filters, that excluded notes are never returned or named, and events and unload when the backend offers them. Cases a backend cannot run (no `control`, a feature it does not support) are reported as skipped when the caller lists them up front in `unsupported`; a missing need that is not listed fails and names what to list. Ranking, scores across calls, snippet text and the exact link text are backend-specific and not checked.
- **The suite runs in `npm test`** on every OS (`tests/api-conformance.test.cjs`): against the **built-in backend** (real core built from the fixture vault over the test fakes and fake-indexeddb, with the concept embedder, through `createLatentV1`), hybrid and keyword-only, and against the fake. A deliberately broken backend proves the cases catch what they claim to.
- **CI**: `npm run api:check` becomes a required step (no `--if-present`).
- **The first status after a load no longer says `ready` with counts 0/0** (pick 8): `status()` answers `starting` until the keyword index has read the vault once after a start (unless indexing is paused), because until then `counts` are not what a search can return. The cause and the fix are in design.md (D5).
- **A cancel of the first run after a start lets keyword search read the vault first** (VERIFY-2 warning W1): today such a cancel leaves the keyword index empty and `status()` `starting` until the next reconcile, up to 30 minutes. A user cancel of a reconcile now stops the embedding as before but finishes the keyword read while the keyword index has not read the vault since the start; Pause and every other stop still stop at once (design D12).
- **Docs**: `docs/api.md` ("Testing your plugin"), `docs/architecture.md`, `docs/ci-and-releases.md`, `AGENTS.md` (a contract change updates the fake and the suite in the same change).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `public-api`: ADDED requirements for the fake, the conformance suite, the backends that pass it, and keeping the test tools out of Latent's bundle; MODIFIED "The status says what works on this device" (the `starting` state lasts until the keyword index has read the vault after a start).
- `vault-index`: ADDED "A cancel lets keyword search read the vault first"; MODIFIED "A build can be cancelled" (its scenario "Cancel a run that started on its own" adds that the keyword index holds every note in scope). The rule did not fit the MODIFIED requirement under 500 characters, so it is its own requirement (D12).

No delta for `retrieval` or `diagnostics-logging`: the status fix only reads a flag the keyword index already keeps, and no log line changes.

## Settings, log output, public API

- **Settings (`plugin-settings`)**: none added or changed; no migration, `SETTINGS_VERSION` unchanged.
- **Log output (`diagnostics-logging`)**: no new log points and no new source. The fake and the suite never log (they run inside a caller's tests and have no logger). `src/api/`'s `public-api` lines stay as they are; the built-in run checks with the recording log fake that no line holds a fixture's query, path, heading, link or note text (design D9).
- **Public API (`public-api`)**: **`api.v1` does not change.** `apiVersion` stays `1.0.0`; `v1.ts`, `access.ts`, `errors.ts`, `index.ts` and `etc/obsidian-latent.api.md` stay as they are. The one behaviour change is the status fix above, which narrows when `ready` is reported within the existing meaning of `starting` ("loading its saved index"; no new value, no new field). Added, in the **new testing entry only** (all new, so additive; its own report `etc/obsidian-latent-testing.api.md`):
  - `createFakeLatent(options: FakeLatentOptions): FakeLatent`
  - `FakeLatentOptions` `{ notes, excluded?, returnableProperties?, status?, semantic? }`; `FakeNote` (`string` or `{ markdown, modified? }`)
  - `FakeLatent` `{ api, v1, control }`; `FakeControl` `{ setStatus(status), setNote(path, note | null), failNext(code, reason?), unload() }`
  - `runConformance(name, createBackend, options): void`
  - `ConformanceOptions` `{ test, skip?, unsupported? }`; `ConformanceGap` (`'set-note' | 'unload' | 'events' | 'related' | 'read-section'`); `ConformanceBackend` `{ v1, control?, dispose? }`; `ConformanceControl` `{ setNote?, unload? }`; `ConformanceFixture` `{ notes, excluded, excludedFolder, returnableProperties }`
  - re-exports of the contract types these name (`LatentApi`, `LatentV1`, `IndexStatus`, `LatentErrorCode`, `NotReadyReason` and the types they use), so a test imports from one entry; they are the same declarations as the main entry's (design D1).

## Out of scope

- Any change to `api.v1`'s contract (`v1.ts`, `access.ts`, `errors.ts` exports, `apiVersion`, the main report). If the suite shows the contract itself is wrong, APPLY records it and stops for Christoph.
- `links`, `findNote` and the outline (L8, API `1.1`).
- An `exports` map, `main`/`types` fields, making the package public, publishing it (L12).
- A Smart Connections backend (later); moving the modals onto the API (L10); the MCP endpoint (L11).
- Changes to ranking, snippets or indexing; Latent's own `dev:obsidian` script (L-6, L-7); any workflow or script edit beyond `api:check` and the two CI comments.
- Testing the status throttle or other timing through the suite (each backend's own unit tests).

## Known gaps

None open is touched. No new gap: anything this change cannot fix is listed in design.md, "Findings for later changes", with where it belongs.

## Impact

- **New code**: `packages/obsidian-latent/src/testing/` (entry, Markdown model, request checks, the fake, the fixture, checks, the suite), `packages/obsidian-latent/api-extractor.testing.json`, `packages/obsidian-latent/etc/obsidian-latent-testing.api.md`; tests `tests/api-fake*.test.cjs`, `tests/api-conformance*.test.cjs`, a helper that builds the built-in backend from the fixture.
- **Changed code**: `src/core/retrieval/keyword-index.ts` (`isBuilt()`), `src/core/vault-index/keyword-sink.ts` (`KeywordSink.isBuilt()`) and `src/core/vault-index/vault-index.ts` (a user cancel finishes the first keyword read, D12), `src/api/status.ts` and `src/api/latent-v1.ts` (the status fix), root `package.json` scripts (`api:check`, `api:report` run both configs), `eslint-rules/folder-boundaries.mjs` (nothing in `src/` imports the testing entry) with fixture and test lines, `tests/bundle.test.cjs`, `.github/workflows/ci.yml` (`api:check` required, two comments).
- **Bundle**: `main.js` unchanged apart from the status fix and the cancel fix (a few hundred bytes); the testing entry is never imported from `src/`.
- **Dependencies**: none added.
- **ADRs**: none (pick 10; ADR 0010 already names the suite).
- **Version**: `0.9.0` → `0.10.0` at ARCHIVE; BRAT beta `0.10.0-beta.N` at gate V. API version stays `1.0.0`.
