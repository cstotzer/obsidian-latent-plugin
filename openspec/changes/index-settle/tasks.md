# Tasks: index-settle

Release-worthy (changes `main.js`): ARCHIVE bumps to `0.11.0`. `apiVersion` stays `1.0.0` (ADR 0011, Proposed). Known gaps: none fixed, partly fixed or found.

Every group ends with `npm test`, `npm run lint`, `npm run typecheck`, `npm run api:check` and `npm run build:release` passing. Tests use `node:test`, fake timers, no Obsidian, no network, no real time, no OS-specific paths or line endings.

## 1. Core: the stamp check and moving notes forward

- [ ] 1.1 Add `VaultIndex.holdsAsNow(path, withVectors)` (design Q1): true when the note's current stamp equals the keyword index's and, with `withVectors`, the stored index's; for a gone note, true once neither holds it. Test in `tests/vault-index-sync.test.cjs` (or a new `tests/vault-index-holds.test.cjs`): current, stale keyword, stale vectors with and without `withVectors`, gone and still held, gone and dropped, a note stored with no section.
- [ ] 1.2 Add `IndexSync.hurry(paths)` and make `embeds()` public (design Q2): deadlines of named due notes become now, a behind in-scope note without a deadline is queued, a later event does not push a hurried path back until it is taken, renames applied as renames, nothing while paused, disposed or before the load; one debug line `Index sync hurried` with `notes` (count) when above 0. Test in `tests/index-sync.test.cjs` with fake timers and the recording log (source `vault-index`, level debug, no path in text or details), including that a note nobody settles still waits its 2 s.

## 2. Core: the settle service

- [ ] 2.1 Add `validateSettle(paths, options)` to `src/core/retrieval/request.ts` (design Q3): 0 to 1,000 strings of 1 to 4,096 characters, `timeout` 0 to 60,000 (default 10,000), `signal`; fixed messages without the input. Test in `tests/retrieval-request.test.cjs`: limits on both sides, non-array, non-string, empty string, bad `timeout` types, NaN, messages hold no path.
- [ ] 2.2 Add `SettleService` in `src/core/retrieval/settle.ts` (design Q1, Q4): de-duplicates in order; scope first (excluded and undecided settled, never read); empty or all settled answers at once; paused answers at once with what is behind; otherwise `hurry`, then re-checks on `subscribeChanges` and `subscribe` until settled, the timeout (`Timers`) resolves `settled: false`, an abort rejects `aborted`, or `dispose` rejects `not-ready`/`unloaded`; the scope asked again when answering; no timer or listener left in any case; `status()` unchanged. Test in a new `tests/retrieval-settle.test.cjs` over `tests/helpers/sync-setup.cjs` / `index-setup.cjs`: embedding device (waits for both stamps), keyword-only device (device off; model missing), the caller's write skips the 2 s, no event yet, gone note, duplicates in order, excluded and undecided among others (no read: fake reader records reads), a rule change during the wait, paused, timeout 0, timeout during a hand build, cancel by the user leaves it pending to the timeout, pre-aborted and mid-wait abort, dispose mid-wait.

## 3. The API

- [ ] 3.1 Add `settle`, `SettleOptions`, `SettleResult` and the feature `'settle'` to `packages/obsidian-latent/src/v1.ts` with doc comments (what `pending` means, a timeout resolves, excluded and missing answer the same, pass only notes you wrote); run `npm run api:report`, read the diff of `etc/obsidian-latent.api.md` (only these additions) and commit it.
- [ ] 3.2 Add `settle` to `src/api/latent-v1.ts` (`FEATURES` gains `settle`, `API_VERSION` stays `'1.0.0'`; the answer mapped to a new plain object; the `API call` debug line with `call: 'settle'`, `ms`, `notes`, `pending`, `timedOut`) and wire `SettleService` in `src/main.ts` (after `IndexSync`, disposed with the API). Test in `tests/api-v1.test.cjs`: `supports('settle')` true, `apiVersion` `1.0.0`, plain JSON (`tests/helpers/plain-data.cjs`), a changed result does not change Latent's state, unload rejects `unloaded`, codes kept; the log line with the recording log (counts only, no path, `invalid-argument` at debug not warn).

## 4. The fake and the conformance suite

- [ ] 4.1 Add `settle` to the fake (`testing/fake.ts`, checks in `testing/requests.ts`) and `control.holdSettle(paths)` / `control.releaseSettle(paths)`; `setNote` releases its path; excluded paths never pending; `failNext` and `unload` apply (design Q5). Test in `tests/api-fake.test.cjs` and `tests/api-fake-requests.test.cjs`; run `npm run api:report` and read and commit the diff of `etc/obsidian-latent-testing.api.md` (only the control calls and the gap value).
- [ ] 4.2 Add the gap `settle` and the "settle" group to `testing/conformance.ts` (design Q5), and give Latent's backend in `tests/helpers/conformance-backend.cjs` a `SettleService` (both modes). `tests/api-conformance.test.cjs` passes against the fake and both modes of Latent's backend; `tests/api-conformance-catches.test.cjs` gains a backend that puts an excluded path into `pending` and shows the case fails naming the path, and one with `supports('settle')` false listing `settle` as unsupported (skipped with the reason).

## 5. Docs

- [ ] 5.1 `docs/api.md`: the section "Waiting for notes you wrote" (example: `supports('settle')`, write, `settle([path])`, `search`; `pending`; timeout resolves; only notes you wrote; excluded and missing answer settled; the fake's `holdSettle`), and "Not in 1.0 / Planned for `1.1`" reworded to additions behind `supports()` with `apiVersion` `1.0.0` until Latent 1.0.0 ([ADR 0011](../../../docs/adr/0011-api-version-stays-1-0-0-until-latent-1-0-0.md)). Read the example against `v1.ts` (names, option, result fields).
- [ ] 5.2 `AGENTS.md` (status line with `index-settle`; the pitfall "The public API is a contract": no `apiVersion` bump before Latent 1.0.0, a new call gets a `supports()` feature, ADR 0011) and `docs/architecture.md` (`settle.ts` in the retrieval table, `holdsAsNow` and `hurry` in the vault-index table, the API row, the "Today" line).

## 6. Manual checks (run in VERIFY)

- [ ] 6.1 In the dev vault `/Users/chrigu/Projects/data-engineering-wiki-latent` with the dev instance as in `AGENTS.md` ("Manual checks in Obsidian"), log level debug: Latent loads; through `browser_evaluate`, `const v1 = app.plugins.plugins.latent.api.v1`: `v1.supports('settle')` is true and `v1.apiVersion` is `1.0.0`; create `Scratch/settle-check.md` with `app.vault.create` holding a word no other note has, then time `await v1.settle(['Scratch/settle-check.md'])`: it resolves `{ settled: true, pending: [] }` in well under 2 s plus embedding time, and `await v1.search('<word>')` returns that note; `app.vault.modify` it with a second new word and repeat; `settle` on a path in a folder excluded by the user's rules resolves at once with `pending: []`; delete the scratch note with `app.vault.delete` and `settle` it again (settled). The debug log holds no path from these calls; no console errors (`browser_console_messages`); screenshot `.ui-checks/index-settle-verify.png`. Record what was checked here.
- [ ] 6.2 (human, mobile) On the iPhone with BRAT `0.11.0-beta.N`: the plugin loads and "Search notes" finds a note. Settle on a phone is covered by the keyword-only tests (2.2).

## Workflow follow-up

- Gate V cuts the BRAT beta `0.11.0-beta.N` from `feat/index-settle` before the bump; ARCHIVE ticks that it was cut and tested.
- Gate P: Christoph accepts or changes ADR 0011 and answers Q8 (`timeout` or `timeoutMs`).
- ARCHIVE bumps the version to `0.11.0` (`package.json`, `package-lock.json`, `manifest.json`, `versions.json`) as the last commit and opens the draft PR.
