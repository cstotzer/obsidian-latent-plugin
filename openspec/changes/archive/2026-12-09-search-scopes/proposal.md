# Proposal: search-scopes

## Why

Copilot Agents' wiki agents search only their part of the vault: the curator searches `Wiki/pages`, not `Wiki/raw`; a research agent searches its project. Today a caller of `api.v1` must build a `where` filter itself, so it has to know the user's folders, tags and returnable properties, and every consumer (Copilot Agents now, the MCP endpoint later) would keep its own copy of that knowledge. A **named search scope** lets the user define such a part once, in Latent, and lets a caller name it. Copilot Agents' agent notes then name a scope (its change `agent-search-scopes`), and MCP tokens can be bound to scopes later (Latent L15).

## What Changes

- A new settings group **"Search scopes"**: one row per scope with a name, a filter box holding the API's own `where` filter as JSON (an example as placeholder) and a **Delete** button (warning style, confirmation dialog); one **Add scope** button (default style). Name and filter are saved when their box is left, never while typing.
- A scope is **usable** when its name is 1 to 40 characters after trimming and unique ignoring case, and its filter is JSON that is a valid `where` naming only returnable properties. A scope that is not usable is still saved, shows its problem under its row, and cannot be used. Usability is decided again on every call against the current "Returnable properties".
- `search` and `related` take an optional **`scope`** (a name, matched ignoring case): only notes that match the scope's filter **and** `where` are returned. An unknown or unusable scope, and a `scope` that is not a non-empty string, reject `invalid-argument`; the message never holds the filter. `readSection` and `settle` take no scope.
- **`api.v1.scopes()`** resolves `{ name, usable }` for each scope in settings order, never the filter. Callers detect it with **`supports('scopes')`**. No change event: a caller asks when it needs the list.
- A scope only narrows a search inside the index scope: it never widens it, and it is not access control.
- The fake (`obsidian-latent/testing`) takes scopes in its options and through `control.setScopes(...)`; the conformance suite gets scope cases (the list, scope AND `where`, case, unknown, unusable, narrowing only, plain JSON).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `retrieval`: search scopes (definition, usability, the `scope` option of search and related, the settings group's rows) and the `scoped` field of the search and related log lines.
- `public-api`: `scopes()`, the `scope` option through the API, the feature `scopes`, the `API call` line for `scopes`, the fake's scopes and control, and the suite's scope cases.
- `plugin-settings`: the tab gains the group "Search scopes" (order and button styles).

## Public API (additive)

Main entry (`obsidian-latent`, report `etc/obsidian-latent.api.md`):

- `SearchOptions.scope?: string` and `RelatedOptions.scope?: string` (new optional options)
- `LatentV1.scopes(): Promise<readonly SearchScope[]>` (new call)
- `SearchScope { readonly name: string; readonly usable: boolean }` (new type)
- `Feature` gains `'scopes'` (a value of an open enum)

Testing entry (`obsidian-latent/testing`, report `etc/obsidian-latent-testing.api.md`):

- `FakeLatentOptions.scopes?: readonly FakeScope[]` (new optional option) and `FakeScope { readonly name: string; readonly where: Filter }` (new type)
- `FakeControl.setScopes(scopes)` (new call)
- `ConformanceFixture.scopes` (a new field the suite hands to a backend) and `ConformanceGap` gains `'scopes'` (a new value)
- `SearchScope` re-exported

All additive: no name is renamed, removed or retyped, no meaning or default changes; a call without `scope` behaves as today. **`apiVersion` stays `1.0.0`** ([ADR 0011](../../../docs/adr/0011-api-version-stays-1-0-0-until-latent-1-0-0.md)).

## Settings

One new stored key in `data.json` (synced with the vault), owned by `retrieval`:

- `searchScopes`: a list of `{ name: string, filter: string }` (the filter as typed, so a bad one is kept), default `[]`.

A new key with a default: no migration, `SETTINGS_VERSION` stays 1.

## Log output

- `retrieval`, debug: the existing `Search` and `Related` lines gain `scoped: true|false`.
- `retrieval`, info: one `Search scopes saved` line when the scope settings are saved, with the counts `scopes` and `unusable`.
- `public-api`, debug: the existing `API call` line for `call: 'scopes'` with the count `scopes` (or its error code).

Never a scope name or a filter or filter value, at any level: a name like "Health" can tell a topic.

## Out of scope

- A scope picker in "Search notes" (the query view, L10).
- The MCP endpoint and binding tokens to scopes (L11, L15); Copilot Agents' `agent-search-scopes`.
- A scope on `readSection` or `settle`; several scopes in one call; a change event for scopes.
- Any `apiVersion` change, and any change to existing calls, options, fields, codes or defaults; any change to how `where` itself is checked or matched; the index scope's rules.
- Links, finding a note, the outline (L8); publishing the package (L12).

## Known gaps

Fixes, partly fixes or finds none of the open known gaps. Findings that are not fixed here are reported with the change, not filed as gaps.

## Impact

- Code: `src/core/retrieval/settings.ts` (new: the section and the tab group info), `src/core/retrieval/search-scopes.ts` (new), `src/core/retrieval/request.ts` (`scope` option, a reusable `where` check), `search.ts`, `related.ts`; `src/ui/settings/search-scopes-group.ts` (new), `context.ts`, `settings-tab.ts` (rebuild the tab when rows are added or removed); `src/api/latent-v1.ts`; `src/main.ts` (one section line, one group line, wiring); `packages/obsidian-latent/src/v1.ts`, `index.ts`, `testing/fake.ts`, `testing/requests.ts`, `testing/conformance.ts`, `testing/fixture.ts`, `testing/index.ts`; both API reports; `tests/helpers/conformance-backend.cjs`.
- Docs: `docs/api.md`, `README.md`, `AGENTS.md`, `docs/architecture.md`.
- No dependency, no ADR; release-worthy (changes `main.js`): `0.12.0`.
