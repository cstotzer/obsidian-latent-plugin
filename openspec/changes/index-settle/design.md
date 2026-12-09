# Design: index-settle

## Context

See proposal.md for why. What the code does today (`main` at `ab20fde`, `0.10.0`, API `1.0.0`):

- `IndexSync` (`src/core/vault-index/index-sync.ts`) keeps a map of per-note deadlines (`SYNC_DELAY_MS` 2,000) and one timer. When a deadline passes, `apply` calls `VaultIndex.applyChanges` (removals and moves at once, in every state) and then `VaultIndex.sync(reads, applied, embedAllowed())`, only while not paused. `embedAllowed()` is "Index on this device" on, not paused, model there.
- `VaultIndex` (`src/core/vault-index/vault-index.ts`) is the one run engine. `applyChanges` decides a read with `sameStamp(store.stampOf(path), stamp) && sameStamp(keywords.stampOf(path), stamp)`; `indexNote` uses the vector stamp only in a run that embeds. It emits `changed` (sorted paths, after a run, at intermediate saves, after removals) and `status`. It already has a **private method `settle(run, …)`** that ends a run; the new code is named apart from it (`SettleService`, `holdsAsNow`, `hurry`).
- `api.v1` (`src/api/latent-v1.ts`) passes arguments to core as given; core validates (`src/core/retrieval/request.ts`, `SearchError` codes); `answer()` logs one debug `API call` line per call. `FEATURES` is `search`, `related`, `read-section`, `events`, `link`; `API_VERSION` is `'1.0.0'`.
- `vault-index` imports nothing from `retrieval` (`keyword-sink.ts`); `retrieval` already depends on `VaultIndex` (search asks its status).
- The fake (`packages/obsidian-latent/src/testing/fake.ts`) has no timer, no I/O; the suite (`conformance.ts`) names gaps `set-note`, `unload`, `events`, `related`, `read-section`.

## Goals / Non-Goals

**Goals:** a caller can wait, bounded, until the notes it names are searchable as they are now; the wait moves those notes forward through the existing run engine; the privacy boundary holds for every path a caller names.

**Non-Goals:** a faster index for everyone (the 2 s wait stays for notes nobody settles); a guarantee that a note exists (settle on a mistyped path answers settled, as for a missing note); priority over a build by hand already running (the sync queues behind it, as every sync does).

## Accepted picks (Christoph, 2026-12-09)

From the runs file `latent/runs/index-settle.md`, row "picks": Christoph answered pick 6 on 2026-12-09 at 13:18:27Z, "6: until we go GA (Latent 1.0.0) no API Bumps" (message `cmsg_01JFeYtwwdns7gBVg3jASaW5KqPQGC3UzNZQWuTrrKXj8B`). At gate P Christoph on 2026-12-09 at 13:37:48Z, "go UPDATE-1, all accepted" (message `cmsg_01JFeYtwwdns7gBVg3jASaW5D126UAN969KSUTuyPe5Kvc`) confirmed picks 1 to 5 and 7 to 10 as recommended, accepted ADR 0011 and accepted Q1 to Q8 with the gate P review items 1 to 6 applied (runs file, row "gate P (answer)").

| # | Pick | Status |
| --- | --- | --- |
| 1 | One change, about 11 tasks, branch `feat/index-settle` | Confirmed at gate P; 13 tasks after task 2.2 was split |
| 2 | `settle(paths, { timeoutMs?, signal? })` → `{ settled, pending }`; 1 to 1,000 paths (empty resolves settled), `timeoutMs` 10 s default, 0 to 60 s; timeout resolves, abort rejects `aborted`, bad arguments `invalid-argument`, unload `not-ready`/`unloaded` | Confirmed at gate P; the option is named `timeoutMs` (Q8) |
| 3 | "Indexed as it is now": stamp equals the keyword index's, and the vector store's where the device embeds; gone counts once neither holds it; excluded and undecided settled at once, never named | Confirmed at gate P |
| 4 | The named notes skip the 2 s wait; a stale note without an event is queued; through the run engine only | Confirmed at gate P |
| 5 | Paused answers at once; keyword-only devices settle on the keyword index | Confirmed at gate P |
| 6 | `apiVersion` stays `1.0.0` until Latent 1.0.0; `supports('settle')`; the report shows the additions; ADR 0011 Proposed | **Accepted, changed by Christoph**; ADR 0011 accepted by Christoph on 2026-12-09 |
| 7 | The fake settles at once, `control.holdSettle(paths)`; suite cases without timing | Confirmed at gate P (details in Q5) |
| 8 | Logging: `public-api` `API call` line with `call: 'settle'`, `ms`, `notes`, `pending`, `timedOut`; `vault-index` one debug line with the count moved forward | Confirmed at gate P |
| 9 | No new library; the only ADR is 0011 | Confirmed at gate P |
| 10 | `0.11.0`, beta `0.11.0-beta.N`; VERIFY in the dev vault; light phone check | Confirmed at gate P |

## Decisions

The open questions of the brief, each with the pick proposed at PROPOSE. All eight accepted by Christoph on 2026-12-09 at 13:37:48Z, "go UPDATE-1, all accepted" (message `cmsg_01JFeYtwwdns7gBVg3jASaW5D126UAN969KSUTuyPe5Kvc`), with the gate P review items 1 to 6 applied in UPDATE-1.

### Q1. Where settle lives (Accepted)

**Pick:** a core service `SettleService` in `src/core/retrieval/settle.ts`, beside search, related and read-section, with its argument check `validateSettle` in `src/core/retrieval/request.ts` and its refusals as `SearchError` (`invalid-argument`, `aborted`, `not-ready`). `src/api/latent-v1.ts` only calls it, maps the answer to a new plain object, and logs. It uses three narrow pieces:

- `VaultIndex.holdsAsNow(path, withVectors): boolean` (new, public): the note's current stamp (`reader.stamp`) equals `keywords.stampOf(path)` and, when `withVectors`, `store.stampOf(path)`; for a note that is gone, true once neither index holds it. The one place the stamp rule lives (`sameStamp`), next to `applyChanges`.
- `IndexSync.hurry(paths)` (new, see Q2), and `IndexSync.isPaused()` (exists) and `IndexSync.embeds()` (new, public: today's private `embedAllowed()`).
- `IndexScope.decide(path)`.

How it learns a note is in: it checks every named note at the start, and again on each `VaultIndex.subscribeChanges` event (runs, intermediate saves, removals) and each `VaultIndex.subscribe` status event (run end, pause, device switch, model). It answers as soon as no named in-scope note is behind, at the timeout, or at once while paused. With `timeoutMs: 0` it checks once, still hurries the behind in-scope notes (unless paused), and answers at once with what is behind.

What "not read" means: for an in-scope note settle never reads its text; `holdsAsNow` checks its file stamp (`reader.stamp`, modified time and size). An excluded or undecided path gets neither: the scope is asked first, and such a path gets no stamp check and no read. While paused, the in-scope notes get the stamp check only. No per-path waiter inside the run engine: the run engine stays as it is, and a check is a few map reads per named note (at most 1,000).

Runs that do not finish: a run cancelled by the user, by "Delete index on this device", by a scope change or by a pause leaves its notes behind; settle keeps waiting until its timeout (a pause answers at once, through the status event). A hand build that is running holds the hurried sync in its queue (`nextSync`), so settle waits for it within the timeout. A failed run (model load failed) leaves vectors behind on an embedding device, so settle times out with them pending; it does not reject.

*Alternatives:* the service in `src/core/vault-index/settle.ts` (the brief's example): `vault-index` would need `SearchError` from `retrieval`, against the rule that it imports nothing from there. A per-path waiter in the run engine: exact, but touches the busiest code for no gain over re-checking on events that already exist.

### Q2. Moving notes forward (Accepted)

**Pick:** `IndexSync.hurry(paths)`: does nothing while paused, disposed or before the saved index is loaded (the start reconcile brings them in). Otherwise, for each named path: if it is in `due`, its deadline becomes now; if not, and `VaultIndex` says it is in scope and behind (`holdsAsNow` false; settle passes only such paths), it is added to `due` with deadline now. The hurried paths are kept in a set until `takeDue` takes them, and `wait()` does not push a hurried path's deadline back (the vault event of the caller's own write usually arrives right after `settle`). Then the timer is re-armed for now. A settle with `timeoutMs: 0` hurries the same way before it answers, so the sync it starts runs after the answer. `renames` is untouched, so a pending rename is applied as a rename. Logged once per call at debug (`Index sync hurried`, `notes`: how many were moved or queued), only when that count is above 0.

Settle does not read `reader.stamp` itself: `holdsAsNow` does, and that costs no read of the note's text. A note whose metadata is not resolved yet goes through the normal sync, which waits for Obsidian's metadata (`METADATA_WAIT_MS`, 30 s) or skips it; settle then times out with it pending.

### Q3. Argument checks (Accepted)

**Pick:** `validateSettle(paths, options)` beside `validateRequest` in `request.ts`: `paths` an array of at most 1,000 strings, each 1 to 4,096 characters; `options` absent or an object; `timeoutMs` absent or a finite number from 0 to 60,000; `signal` absent or an `AbortSignal`-like object. Fixed messages (`'The paths are not valid (1 to 1,000 vault paths).'`, `'The timeout is not valid (0 to 60,000 ms).'`) that never hold the input. Duplicates are allowed and answered once, at their first place. A path that is not `.md` or not a vault path is not refused: it is never a note, so it is answered like a missing one (settled), which keeps excluded, missing and non-note paths indistinguishable. No normalisation (the caller passes vault paths as Obsidian gives them).

### Q4. Status interplay (Accepted)

**Pick:** settle never changes `status()`. While Latent is `starting` (the saved index loading, or the layout not ready) it waits within the timeout; the reconcile after the load brings the notes in. In `error` it still checks stamps (a keyword-only note can settle; vectors behind on an embedding device time out). After the API is disposed, a waiting settle rejects `not-ready`, reason `unloaded`, and the service drops its listeners and timers.

### Q5. The fake and the suite (Accepted)

**Pick:** the fake's `settle` checks its arguments as `requests.ts` does for the other calls (same limits, same codes), throws `aborted` for a pre-aborted signal, then answers at once: `pending` holds the named paths, in the caller's order, each once, that are held by `control.holdSettle(paths)` and are not excluded. A held path answers as a timeout would (`settled: false`), whatever the `timeoutMs`, because the fake has no timers. `control.releaseSettle(paths)` releases paths; `control.setNote(path, …)` releases that path too (writing a note "indexes" it in the fake). After `unload` it rejects `not-ready`, reason `unloaded`; `failNext` applies to it like the other calls.

Suite (new gap `settle`): a group "settle" with: shape and plain JSON (`settled` boolean, `pending` an array of strings, no other key); an empty list and the fixture's notes resolve settled; a path in the excluded folder, alone and among others, is never in `pending`; a pre-aborted signal rejects `aborted`; 1,001 paths and `timeoutMs: -1` reject `invalid-argument`. With `set-note`: a note changed through `control.setNote` with a new word is found by `search` after `settle([path], { timeoutMs: 0 })`. Every settle call in the suite passes `timeoutMs: 0`, so no backend can hang the suite and no case depends on timing. No `holdSettle` (a backend has no such control). Latent's backend in `tests/helpers/conformance-backend.cjs` already indexes inside `setNote` and has no `IndexSync`; it gets a `SettleService` over its `VaultIndex` and a narrow port, not an `IndexSync` on fake timers: `hurry` a no-op (`setNote` has already indexed), `isPaused` false, `embeds` per mode. The suite therefore proves the contract's shape and privacy, not the waiting: the real waiting and moving forward are proven in `tests/retrieval-settle.test.cjs` and `tests/index-sync.test.cjs`.

### Q6. Spec (Accepted)

**Pick:** `public-api`: ADDED "A caller can wait until named notes are indexed", "Settle answers for excluded notes as for missing ones", "Settle answers at once when nothing can bring a note in", "Settle checks its arguments and can be stopped", "The fake settles at once unless told to hold", "The conformance suite checks settle"; MODIFIED "The API says what it supports" (the `settle` feature, `apiVersion` stays `1.0.0` until Latent 1.0.0; its scenario kept, one added), "API calls are logged without content" (the settle counts; scenarios kept, one added), "A caller drives the fake through its control" (hold and release; scenarios kept). `vault-index`: ADDED "A note a caller settles skips the two-second wait"; MODIFIED "Changes are synced two seconds after the last change of a note" (the exception; scenarios kept) and "The index logs its syncs at debug" (the new line; scenario kept, one added).

### Q7. Docs (Accepted)

**Pick:** `docs/api.md` gets a section "Waiting for notes you wrote": check `supports('settle')`; write the note; `await latent.settle([path])`; then `search`; what `pending` means and that a timeout resolves; pass only notes you wrote (settling the whole vault is a reconcile, and costs); excluded and missing paths both answer settled. "Not in 1.0 / Planned for `1.1`" becomes "Additions after 1.0" (behind `supports()`, `apiVersion` stays `1.0.0` until Latent 1.0.0, ADR 0011), listing `settle` as added and the rest as planned. `AGENTS.md`: the status line gets `index-settle`; the pitfall "The public API is a contract" gets: no `apiVersion` bump before Latent 1.0.0, a new call gets a `supports()` feature (ADR 0011). `docs/architecture.md`: the new file and the two new methods in the vault-index and retrieval tables.

### Q8. The option's name: `timeout` or `timeoutMs` (Accepted: `timeoutMs`)

Pick 2 names it `timeout`. `whenReady(app, 1, { timeoutMs })` in the same package names its time `timeoutMs`. **Pick: `timeoutMs`**, so the package names a time in milliseconds one way. Accepted by Christoph on 2026-12-09 at gate P; UPDATE-1 renamed it in the proposal, this design, both spec deltas and the tasks (nothing else changes; the error message may still say "The timeout is not valid (0 to 60,000 ms).").

### Libraries

| Library | Use | Decision |
| --- | --- | --- |
| `p-timeout`, `p-wait-for` | Bound a promise, poll a condition | Rejected: a few lines each here, they run on real timers (tests use the `Timers` port and fake timers), and a production dependency for that is not worth it |
| `AbortSignal.timeout`, `AbortSignal.any` | Timeout and combined signals | Rejected: real timers; `AbortSignal.any` is missing before iOS 17.4 |
| `Timers` port (`src/core/embedding/model-files.ts`), `VaultIndex`'s existing `Emitter` events | Timeout and wake-ups | Chosen: already wired in `main.ts` and faked in tests |

No dependency is added.

### Log points

| Source | Level | Line | Details | Never |
| --- | --- | --- | --- | --- |
| `public-api` | debug | `API call` (existing) | `call: 'settle'`, `ms`, `notes` (paths named, after de-duplication), `pending` (count), `timedOut` (boolean); on refusal `code`, `reason` as for every call | a path, a count of excluded or undecided paths named |
| `public-api` | warn | `API call failed` (existing) | `internal` or `backend-failed` only | as above |
| `vault-index` | debug | `Index sync hurried` (new) | `notes`: how many were moved forward or queued (in scope by construction) | a path |

`notes` in the `public-api` line counts every distinct path the caller named, in scope or not, so it says nothing about the scope; `pending` counts in-scope notes only, which is what the caller gets back anyway.

### Platforms

Desktop and mobile alike: no Node or Electron API. On a phone "Index on this device" is off by default, so settle waits for the keyword index only. Windows, macOS and Linux: paths are vault paths (`/`), compared as given.

### Architecture

`src/core/retrieval/settle.ts` (new). `VaultIndex` and `IndexSync` gain one public method each (`holdsAsNow`, `hurry`) and `IndexSync.embeds()` becomes public. `src/api/latent-v1.ts` gets a `settle` dependency; `main.ts` builds `SettleService` after `IndexSync` and passes it to `registerPublicApi`. No new top-level folder, no new port, no lint block.

## Risks / Trade-offs

- [A caller settles many notes often] → each settle check is O(named paths), at most 1,000; the sync it starts is the same sync the events would start 2 s later. Docs say to pass only notes you wrote.
- [A mistyped path answers settled] → by design (it must look like an excluded path); docs say settle does not prove a note exists.
- [The caller's own vault event arrives after settle and restarts the 2 s wait] → a hurried path is not pushed back until taken (Q2); a test covers it.
- [A note stored with no section (an empty note)] → `MemorySectionStore` keeps a note with no section and its stamp (`docs/architecture.md`), so `holdsAsNow` holds; APPLY adds a test for it.
- [A run is cancelled or fails] → settle resolves at its timeout with the notes pending; it never rejects for that. A caller searches anyway, as today.
- [Keyword index `stampOf` returns null for a note held out of date] → that reads as "behind", which is what settle wants.

## Migration Plan

None: no stored data, no setting. Rollback is removing the call; callers that check `supports('settle')` keep working.

## Evidence

**Facts checked in this session (2026-12-09):**

| Fact | Where |
| --- | --- |
| `origin/main` at `ab20fde` (PR 22, `0.10.0`); no `feat/index-settle`, no open PR | `git fetch`, `git branch -a`, `gh pr list` |
| No `settle` in `v1.ts`; `FEATURES` 5 names; `API_VERSION` `'1.0.0'` | `packages/obsidian-latent/src/v1.ts`, `src/api/latent-v1.ts` |
| `IndexSync`: `due` map, one timer, `SYNC_DELAY_MS` 2,000; `apply` reads only while not paused | `src/core/vault-index/index-sync.ts` |
| `applyChanges` uses `sameStamp` on store and keyword stamps; private `VaultIndex.settle` ends a run | `src/core/vault-index/vault-index.ts` lines ~465 to 515, ~1148 |
| ADR 0010 item 2: minor `apiVersion`s; `docs/api.md:242` "Planned for `1.1`"; spec "`1.0.0` in this release" | ADR 0010, `docs/api.md`, `openspec/specs/public-api/spec.md` |
| `vault-index` imports nothing from `retrieval` | `src/core/vault-index/keyword-sink.ts` header |

**Requirement → test (planned in tasks.md):**

| Requirement | Test |
| --- | --- |
| public-api: A caller can wait until named notes are indexed | `tests/retrieval-settle.test.cjs` (embedding and keyword-only devices, gone note, duplicates, timeout, `timeoutMs: 0`, empty list); `tests/api-v1.test.cjs` |
| public-api: Settle answers for excluded notes as for missing ones | `tests/retrieval-settle.test.cjs` (excluded, undecided, rule change during the wait, no stamp check and no read); conformance "settle" group |
| public-api: Settle answers at once when nothing can bring a note in | `tests/retrieval-settle.test.cjs` (paused, device off, status unchanged) |
| public-api: Settle checks its arguments and can be stopped | `tests/retrieval-request.test.cjs`; `tests/retrieval-settle.test.cjs` (task 2.3: abort and unload leave no timer or listener, fake timers count) |
| public-api: The fake settles at once unless told to hold | `tests/api-fake.test.cjs` |
| public-api: The conformance suite checks settle | `tests/api-conformance.test.cjs`, `tests/api-conformance-catches.test.cjs` |
| public-api: The API says what it supports (MODIFIED) | `tests/api-v1.test.cjs`; `npm run api:check` |
| public-api: API calls are logged without content (MODIFIED) | `tests/api-v1.test.cjs` with the recording log |
| public-api: A caller drives the fake through its control (MODIFIED) | `tests/api-fake.test.cjs` |
| vault-index: A note a caller settles skips the two-second wait | `tests/index-sync.test.cjs` (fake timers: hurried, no event yet, event after hurry, paused, rename) |
| vault-index: Changes are synced two seconds after … (MODIFIED) | existing `tests/index-sync.test.cjs` cases stay green |
| vault-index: The index logs its syncs at debug (MODIFIED) | `tests/index-sync.test.cjs` with the recording log |
