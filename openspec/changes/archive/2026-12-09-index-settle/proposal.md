# Proposal: index-settle

## Why

A caller that writes notes and searches them moments later (Copilot Agents' wiki agents: the curator checks that a page it just created is not a duplicate, ingest links the pages it wrote) misses the note or finds its old text. Latent follows the vault on its own, but each note waits 2 s after its last event and then has to be read and embedded ([ADR 0007](../../../docs/adr/0007-the-index-follows-the-vault-on-its-own-per-device.md)). Latent cannot know which notes a caller wrote, and the agent should not have to think about it, so the caller names the notes its conversation wrote and asks Latent to bring them in before it searches. `onIndexChange` exists, but a caller cannot tell from it when *its* notes are in.

## What Changes

- **`api.v1.settle(paths, options?)`**: resolves `{ settled, pending }` once every named note is indexed as it is now, or when the timeout passes. `settled` is true when no named in-scope note is behind; `pending` lists the named in-scope notes that are, in the caller's order, each once (empty when settled).
- "Indexed as it is now": the note's current file stamp (modified time and size) equals the keyword index's, and also the stored index's where this device embeds (indexing on this device, not paused, model there). A note that is gone counts as settled once neither index holds it. An excluded or not yet decided path counts as settled at once and is never in `pending`, so an excluded note answers exactly like a missing one.
- Settle moves the named notes past the 2 s wait and queues a named note that is behind but whose vault event has not arrived yet, always through the index's own runs (the pause and "Index on this device" respected). It never waits inside `search`.
- While indexing is paused it answers at once with what is pending. A keyword-only device (indexing off on this device, or no model) settles on the keyword index.
- Limits: 1 to 1,000 paths (an empty list resolves at once, settled); `timeoutMs` 10,000 by default, 0 to 60,000 (with `timeoutMs: 0` it checks once, still moves the behind notes forward unless paused, and answers at once); a timeout resolves with `settled: false` and never rejects; an aborted `signal` rejects `aborted`; bad arguments reject `invalid-argument`; after unload `not-ready`, reason `unloaded`.
- `supports('settle')` is true. **`apiVersion` stays `1.0.0`**: until Latent's plugin reaches 1.0.0 the contract grows behind `supports()` without a version bump ([ADR 0011](../../../docs/adr/0011-api-version-stays-1-0-0-until-latent-1-0-0.md), accepted, amends [ADR 0010](../../../docs/adr/0010-the-public-api-grows-by-version-namespace.md) item 2).
- The fake (`obsidian-latent/testing`) gets `settle`, which answers at once, and `control.holdSettle(paths)` / `control.releaseSettle(paths)` to test pending answers; the conformance suite gets settle cases.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `public-api`: the call `settle`, its feature name, its log line, the fake's settle and control, and the suite's settle cases; the `apiVersion` wording.
- `vault-index`: a note a caller settles skips the 2 s wait, and its debug log line.

## Public API (additive)

Main entry (`obsidian-latent`, report `etc/obsidian-latent.api.md`):

- `LatentV1.settle(paths: readonly string[], options?: SettleOptions): Promise<SettleResult>` (new call)
- `SettleOptions { readonly timeoutMs?: number; readonly signal?: AbortSignal }` (new type)
- `SettleResult { readonly settled: boolean; readonly pending: readonly string[] }` (new type)
- `Feature` gains `'settle'` (a value of an open enum)

Testing entry (`obsidian-latent/testing`, report `etc/obsidian-latent-testing.api.md`):

- `FakeControl.holdSettle(paths)` and `FakeControl.releaseSettle(paths)` (new calls)
- `ConformanceGap` gains `'settle'` (a new value)

All additive: no name is renamed, removed or retyped, no meaning or default changes. `apiVersion` stays `1.0.0`.

## Settings

None added or changed; no migration.

## Log output

- `public-api`, debug: the existing `API call` line for `settle` with `call`, `ms`, `notes` (count named), `pending` (count), `timedOut`; or its error code as for every call.
- `vault-index`, debug: one line when notes are moved past their wait, with the count of notes.

Counts and times only; never a path, and no count of excluded paths a caller named.

## Out of scope

- Any `apiVersion` change, and any change to existing calls, options, fields, codes or defaults.
- Waiting inside `search` or `related` (the caller calls `settle` itself).
- A change to the 2 s wait or the reconcile for notes nobody settles.
- Named search scopes (L14); links, finding a note, the outline (L8); publishing the package (L12); the MCP endpoint (L11); the query view (L10); Copilot Agents' side (its search adapter calls `settle`).

## Known gaps

Fixes, partly fixes or finds none of the open known gaps. Findings that are not fixed here are reported with the change, not filed as gaps.

## Impact

- Code: `src/core/vault-index/vault-index.ts` (a public check whether a note is indexed as it is now), `src/core/vault-index/index-sync.ts` (moving notes forward), `src/core/retrieval/settle.ts` (new), `src/core/retrieval/request.ts` (argument checks), `src/api/latent-v1.ts`, `src/main.ts`; `packages/obsidian-latent/src/v1.ts`, `testing/fake.ts`, `testing/requests.ts`, `testing/conformance.ts`; both API reports; `tests/helpers/conformance-backend.cjs`.
- Docs: `docs/api.md`, `AGENTS.md`, `docs/architecture.md`; ADR 0011 (Accepted).
- No dependency; release-worthy (changes `main.js`): `0.11.0`.
