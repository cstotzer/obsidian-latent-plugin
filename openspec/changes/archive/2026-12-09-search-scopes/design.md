# Design: search-scopes

## Context

See proposal.md for why. What the code does today (`main` at `69d79f2`, `0.11.0`, API `1.0.0`):

- `src/core/retrieval/request.ts` validates every ranked request: `validateRequest(query, options, isReturnable)` and `validateRelated(target, options, isReturnable)` call `checkRanked`, which calls the private `checkFilter(filter, isReturnable)` (one kind per object, `MAX_FILTER_DEPTH` 8, `MAX_FILTERS` 64; a non-returnable property is refused with the message 'A filter may name only properties listed in "Returnable properties".'). It returns the filter kinds for the log (`filterKinds`). Refusals are `SearchError('invalid-argument')` with fixed messages.
- `src/core/retrieval/hits.ts` `allowFor(where, deps)` compiles the filter once and asks `IndexScope.decide(path)` before the filter, per note; `fillHits` asks the scope again for every hit. `SearchService` and `RelatedService` get `scope: Pick<IndexScope, 'decide' | 'isReturnable'>` and log one debug line per call (`Search`, `Related`) with `filters: request.filterKinds`.
- `src/api/latent-v1.ts`: `FEATURES` is `search`, `related`, `read-section`, `events`, `link`, `settle`; `API_VERSION` `'1.0.0'` (ADR 0011); every call goes through `answer(call, work, details)`, which logs `API call` at debug.
- Settings (ADR 0002): a capability adds a `SettingsSection` in `src/core/<capability>/settings.ts` and one line in `main.ts`'s `sections`; a group module in `src/ui/settings/` and one line in `groups` (today `[embeddingGroup, indexScopeGroup, vaultIndexGroup, diagnosticsGroup]`, orders 100, 200, 300, 900). `src/core/retrieval/` has no `settings.ts`. `SETTINGS_VERSION` is 1. The tab is declarative: Obsidian calls `getSettingDefinitions()` and never `display()`; a group gets a `TabView` with `shown()` only. Obsidian's `update()` re-reads the definitions (needed when rows are added or removed); `refreshDomState()` only re-evaluates `visible`/`disabled`.
- The index-scope section keeps invalid rule lines as text (`kind: 'invalid'`); the group saves on the input's `change` event (when the box is left) and shows the issues in a div under the row.
- The fake (`packages/obsidian-latent/src/testing/fake.ts`) has its own request checks (`testing/requests.ts`: `checkSearch`, `checkRelated`, a private `checkFilter` with the same limits) and its returnable list fixed in its options. The suite's fixture (`testing/fixture.ts`) has six notes, the excluded folder `Private` and the returnable property `owner`; `Projects/Plan.md` has `owner: team-b`, `status: done` and the word "platform".
- The word "scope" is taken: `IndexScope` (`src/core/index-scope/`) is the privacy boundary. The new code is named `SearchScope…` / `search-scopes` throughout, the setting `searchScopes`, the group "Search scopes"; the API keeps the short names the picks chose (`scope`, `scopes()`, feature `scopes`).

## Goals / Non-Goals

**Goals:** one definition of a named part of the vault, owned by the user, that every caller resolves the same way; the same `where` rules (check, limits, returnable properties) for a scope as for a caller's filter; no scope name or filter in any log or error.

**Non-Goals:** access control (a scope is a convenience for callers, any caller may name any scope or pass no scope); scopes in "Search notes"; a way for a caller to read or change a scope's filter; resolving several scopes in one call.

## Accepted picks (Christoph, 2026-12-09)

From the runs file `latent/runs/search-scopes.md`, row "picks": Christoph answered on 2026-12-09 at 14:55:46Z, "I agree on all" (message `cmsg_01JFeYtwwdns7gBVg3jASaW5U738y3YSedL4ABCLWhGNzV`): picks 1 to 11 accepted as recommended. The runs file changed none of them against the brief.

| # | Pick | Status |
| --- | --- | --- |
| 1 | One change, about 12 tasks, branch `feat/search-scopes` | Accepted; 13 tasks |
| 2 | Group "Search scopes": a row per scope (name, filter box with the `where` JSON and an example, Delete with confirmation), one "Add scope"; checked when the box is left; a bad filter saved, shown with its error, unusable | Accepted |
| 3 | Names 1 to 40 characters after trimming, unique and matched ignoring case; in `data.json`; no migration | Accepted |
| 4 | `scope?: string` on `search` and `related`, AND with `where`; unknown and unusable `invalid-argument`, checked on every call; the message never holds the filter; not on `readSection` or `settle` | Accepted |
| 5 | `scopes()` → `{ name, usable }[]` in settings order, never the filter; `supports('scopes')`; `apiVersion` `1.0.0`; no change event | Accepted |
| 6 | A scope narrows inside the index scope, never wider; not access control (token binding is L15) | Accepted |
| 7 | Out: picker in "Search notes" (L10), MCP (L11, L15), Copilot Agents A10 | Accepted |
| 8 | The fake gets scopes and `control.setScopes(...)`; suite cases: list, scope AND `where`, unknown, unusable, plain JSON | Accepted |
| 9 | Logging: `retrieval` `scoped` on the search and related debug lines, one info line on save with `scopes` and `unusable`; `public-api` `API call` for `scopes` with its count; never a name or filter value | Accepted |
| 10 | No new library; no ADR expected | Accepted; no ADR drafted (see Q9) |
| 11 | `0.12.0`, beta `0.12.0-beta.N`; VERIFY in the dev vault; light phone check | Accepted |

## Decisions

The open questions of the brief, each with the pick proposed at PROPOSE. **All accepted by Christoph on 2026-12-09** at gate P: "go UPDATE-1, all accepted" (2026-12-09 15:15:49Z, message `cmsg_01JFeYtwwdns7gBVg3jASaW53W3aHHURcDSU6nyCdyHwHK`, recorded in the runs file `latent/runs/search-scopes.md`, row "gate P (answer)"). This includes Q7 (the group's behaviour specified in `retrieval` rather than as an ADDED requirement in `plugin-settings`) and Q9 (no ADR: L15 writes the token-binding ADR).

### Q1. Where scopes live (accepted by Christoph on 2026-12-09)

**Pick:**

- **Section** `src/core/retrieval/settings.ts`: `searchScopesSection: SettingsSection<SearchScopeSettings>` with one key `searchScopes`, a list of `{ name: string; filter: string }` (the filter as typed; unknown keys of an entry kept). `read`: not a list → `[]` and `fellBack` names the key; an entry that is not an object with string `name` and `filter` is dropped and the key named in `fellBack`; names are stored as given (trimmed when saved by the group), never deduplicated on read, so a collision stays visible and the second scope stays unusable rather than vanishing. Also `searchScopesTabGroup = { id: 'search-scopes', heading: 'Search scopes', order: 400 }` (after "Index" 300, before "Diagnostics" 900). One line in `main.ts`'s `Values` and `sections`.
- **Service** `src/core/retrieval/search-scopes.ts`: `SearchScopes`, built over two narrow ports: `settings: { get(): SearchScopeSettings; save(scopes): Promise<void> }` (the store, wired in `main.ts`) and `scope: Pick<IndexScope, 'isReturnable'>`, plus the `retrieval` log. It answers:
  - `issues(): (SearchScopeIssue | null)[]`: per stored scope, its first problem now (see Q3), against the current returnable list.
  - `list(): { name: string; usable: boolean }[]`: in stored order, names trimmed; never the filter.
  - `filterOf(name: unknown): Filter`: the filter of the usable scope with that name (trimmed, compared with `toLowerCase()` as `IndexScope` compares property names), else throws `SearchError('invalid-argument', …)` (Q5). Parsed and checked on every call, so the returnable list of the moment decides.
  - `save(scopes)`: writes through the port, then logs `Search scopes saved` at info with `scopes` and `unusable` (Q8 log points). The group calls it; nothing else writes the key.
- **Search and related** get it as a port, as `isReturnable` comes today: `SearchServiceDeps` and `RelatedServiceDeps` gain `scopes: Pick<SearchScopes, 'filterOf'>`, and `validateRequest` / `validateRelated` take a `RequestRules` object `{ isReturnable, scopeFilter }` instead of the bare predicate (both callers are in core; the search modal goes through `SearchService` and passes no scope).
- **`scopes()`** is answered in `src/api/latent-v1.ts` from `SearchScopes.list()` (`LatentV1Deps` gains `scopes: Pick<SearchScopes, 'list'>`), mapped to new plain objects.

*Alternatives:* the scopes inside the index-scope section and group (they share the returnable list): mixes the privacy boundary with a caller convenience, the very confusion the naming avoids, and index-scope would have to know `where`. Parsing the filters once on save and caching them: the returnable list can change without a scope save, so the check has to run at call time anyway; parsing JSON of a few scopes per call costs microseconds.

### Q2. Combining with `where` (accepted by Christoph on 2026-12-09)

**Pick:** each filter is checked on its own: the scope's filter by `SearchScopes` against the limits of `where` (depth 8, 64 filters), the caller's `where` as today. The request then carries `where = scopeFilter === undefined ? where : where === undefined ? scopeFilter : { all: [scopeFilter, where] }`, which `allowFor` compiles once as today; one extra `all` level above two checked filters is never re-checked, so a scope near the limits never makes a caller's `where` fail. `filterKinds` (the log's `filters`) stays the kinds of the caller's `where` only, so the same caller request logs the same kinds whatever the user's scope holds; `scoped: true|false` says whether a scope applied.

*Alternatives:* checking the combined filter against the limits (a scope with 60 filters would make most `where` fail, for reasons the caller cannot see); two predicates in `allowFor` (same result, a second code path in the busiest function).

### Q3. Checking a scope (accepted by Christoph on 2026-12-09)

**Pick:** `request.ts` exports `checkWhere(filter: unknown, isReturnable): string[]`, today's `checkFilter` under a public name (same refusals, same message for a non-returnable property, exported as `NOT_RETURNABLE_MESSAGE`). `SearchScopes` decides a scope's first problem in this order, as a reason code with a fixed text (shown under the row; never in a log or an API message):

| Reason | Text under the row |
| --- | --- |
| `name-empty` | Give the scope a name. |
| `name-too-long` | The name is longer than 40 characters. |
| `name-taken` | Another scope above has this name. (The first of two equal names, ignoring case, stays usable.) |
| `filter-empty` | Enter a filter, for example { "folder": "Wiki/pages" }. |
| `not-json` | The filter is not JSON. (Never the parser's message, which quotes the text.) |
| `not-returnable` | The filter names a property that is not in "Returnable properties". |
| `not-a-filter` | The filter is not valid: one of all, any, not, tag, folder, property or modified per object, at most 8 deep and 64 in all. |

`not-returnable` is told apart from `not-a-filter` by the refusal's message constant, so `checkWhere` keeps one code path. A change of the returnable list shows in the group: it subscribes to the index-scope settings' change events (`context.indexScope.subscribe`, already there for the count) while shown and re-renders its problem lines; at call time `filterOf` decides anew anyway.

### Q4. The group (accepted by Christoph on 2026-12-09)

**Pick:** `src/ui/settings/search-scopes-group.ts`, `info` = `searchScopesTabGroup`, rows built per stored scope in stored order:

- One row per scope: the row's name is the scope's name (or "Unnamed scope"), so Obsidian's settings search finds a scope by name; a text input for the name (placeholder "Wiki pages"), a text area for the filter (placeholder `{ "folder": "Wiki/pages" }`, the class of the rule boxes), a **Delete** button (`setDestructive()`, a confirmation dialog through `context.confirm` whose confirm button uses the warning style: "Delete the search scope? Plugins that name it can no longer use it."). Under the row a problem line (`latent-rule-issues` style), empty when usable.
- Name and filter save on the input's `change` event (left, never while typing): the name trimmed, the filter as typed; unchanged values are not saved. Then the problem line is set again.
- One **Add scope** row at the end, default style (the group has no call-to-action: no button applies changes). It appends `{ name: '', filter: '' }`, saves, and rebuilds the tab so the new row shows with its problem "Give the scope a name."; focus goes to the new name box. Deleting also rebuilds.
- Rebuilding: `TabView` gains `update()`, which `LatentSettingTab` implements as Obsidian's `this.update()` (its documented call when definitions are added or removed). No other group uses it.
- Context: `SettingsContext` gains `searchScopes: SearchScopeActions` (`get()`, `issues()`, `save(scopes)`), wired in `main.ts` to `SearchScopes`.
- The same on desktop and mobile; no `visible` rows.

### Q5. Errors (accepted by Christoph on 2026-12-09)

**Pick:** two fixed messages, neither holding the name the caller passed nor any part of the filter (the module's rule: a message never holds what the caller sent):

- unknown: `'No search scope has this name.'`
- not usable: `'This search scope cannot be used; its filter or name needs fixing in Latent\'s settings.'`

`scope: ''`, only spaces, `null` or any non-string → `invalid-argument` with the generic message. `scope: undefined` (or the key absent) is no scope. The scope is resolved inside validation, so the order of refusals stays as today (for search: `not-ready`/`starting` first, then arguments; for related: arguments first).

### Q6. The fake and the suite (accepted by Christoph on 2026-12-09)

**Pick:**

- **Fake:** `FakeLatentOptions.scopes?: readonly FakeScope[]` with `FakeScope { name: string; where: Filter }`, and `control.setScopes(scopes)` replacing them. `scopes()` answers `{ name, usable }` in order; usable by the fake's own checks in `testing/requests.ts` (the name rules of Q3 and its own `checkFilter` against its returnable list; a fake has no JSON text, so `not-json` cannot happen there). `search` and `related` take `scope` with the same refusals and the same AND. `failNext` and `unload` apply to `scopes()`. No new dependency, no timer.
- **Suite:** `ConformanceFixture` gains `scopes: readonly { name: string; where: Filter }[]`: `Projects` (`{ folder: 'Projects' }`), `Private notes` (`{ folder: 'Private' }`, over the excluded folder) and `Done` (`{ property: 'status', op: 'eq', value: 'done' }`, unusable: `status` is not returnable). A backend must offer them as its scopes; no `ConformanceControl` member is needed. New gap `scopes` (from `supports('scopes')`) and a group "scopes": `scopes()` equals the three in order with `usable` true, true, false, keys only `name` and `usable`, plain JSON, a changed answer does not change the next; `search('platform', { scope: 'Projects' })` non-empty and only `Projects/`; `scope: 'projects'` the same; `scope: 'Projects'` with `where` `{ property: 'owner', op: 'eq', value: 'team-a' }` empty (AND); `scope: 'Private notes'` with `SECRET_WORD` in every mode and level: no hit; unknown, `Done`, `''` and `7` reject `invalid-argument` with neither `status` nor `done` in the message; `related({ path: LAKEHOUSE }, { scope: 'Projects' })` only `Projects/` when `has('related')`.
- **Latent's backend** (`tests/helpers/conformance-backend.cjs`): a `SearchScopes` over an in-memory settings port holding the fixture's scopes as `JSON.stringify(where)`, wired into `SearchService`, `RelatedService` and `createLatentV1`.

### Q7. Specs (accepted by Christoph on 2026-12-09)

**Pick:** the behaviour of a scope lives with its owner, `retrieval` (as the "Index scope" group's behaviour lives in `index-scope`): ADDED "The user defines search scopes in their own group", "A scope is checked when its box is left", "A scope follows the returnable properties", "A search or related call can name a search scope", "A search scope only narrows inside the index scope", "Search scope logs never carry a name or a filter"; MODIFIED "Search logs counts and times" and "Related calls log counts and times" (`scoped`). `public-api`: ADDED "A caller can list the search scopes", "Search and related take a search scope through the API", "The fake and the conformance suite cover search scopes" (it holds `control.setScopes`); MODIFIED "The API says what it supports" and "API calls are logged without content". `plugin-settings`: MODIFIED "The settings tab has one group per capability, in a fixed order" and "Buttons in the settings tab follow one style rule".

This differs from the brief's suggestion (the group as an ADDED requirement in `plugin-settings`): `plugin-settings` holds only tab-wide rules today, and each capability specifies its own group. "A caller drives the fake through its control" is left unmodified: its description is already over the 500 characters `openspec validate --strict` allows, and growing it would fail validation; the new control call is specified in the ADDED fake requirement instead.

### Q8. Docs (accepted by Christoph on 2026-12-09)

**Pick:** `docs/api.md` gains a section "Search scopes" after "Waiting for notes you wrote": what a scope is (defined by the user in Latent's settings, a name for a part of the vault), the example `if (v1.supports('scopes')) { const scopes = await v1.scopes(); … await v1.search(query, { scope: 'Wiki pages', where }) }`, that `where` and the scope both apply, that an unusable scope is listed with `usable: false` and rejects `invalid-argument`, that names match ignoring case, that the filter is never shown to plugins, that a scope only narrows and is not access control, and the fake's `scopes` option and `control.setScopes`. The options tables of `search` and `related` gain `scope`. README "Searching" gains a paragraph on the group (what a scope is for, the filter is the API's `where` as JSON with one example, problems shown under the row, synced with the vault). `AGENTS.md`: the status line (`search-scopes`) and a "Retrieval" pitfall sentence (a scope's filter is checked with `checkWhere` at every call; never a scope name or filter in a log or error; `SearchScope` vs `IndexScope`). `docs/architecture.md`: `settings.ts` and `search-scopes.ts` in the retrieval table, the group, `TabView.update()`.

### Q9. ADR (new; accepted by Christoph on 2026-12-09)

**Pick:** no ADR. "A search scope is not access control" is true of this change and stated in the `retrieval` spec, but L15 plans to bind MCP tokens to scopes, which would make a scope the boundary of what a token may read. An ADR now would decide L15's question ahead of it; L15 should write that ADR when it designs token binding. Reported as a finding.

## Libraries

| Library | Verdict | Why |
| --- | --- | --- |
| `JSON.parse` and `checkWhere` (core, existing) | Chosen | The filter check already exists and refuses what it does not know; a scope is checked by exactly the rules a caller's `where` is |
| `ajv`, `zod` (JSON schema validators) | Rejected | A second validator could disagree with `checkWhere`; adds a production dependency for one check |
| CodeMirror JSON mode for the filter box | Rejected | Too heavy for one box; Obsidian's text area is enough, and the problem line tells what is wrong |

## Log points

| Source | Level | Text | Details | Never |
| --- | --- | --- | --- | --- |
| `retrieval` | debug | `Search` (existing) | gains `scoped: boolean` | scope name, filter |
| `retrieval` | debug | `Related` (existing) | gains `scoped: boolean` | scope name, filter |
| `retrieval` | debug | `Search refused`, `Related refused` (existing) | unchanged (`code`, mode or target kind) | the scope name a caller passed |
| `retrieval` | info | `Search scopes saved` (new) | `scopes` (count), `unusable` (count) | names, filters, reasons per scope |
| `public-api` | debug | `API call` (existing) | for `call: 'scopes'`: `ms`, `scopes` (count), or `code` | names, filters |

Every line is tested with the recording log (`tests/helpers/recording-log.cjs`: source, level, text, no name or filter in text or details).

## Platform differences

None in behaviour: the group, the section and the services are shared code. On mobile the text area is the same Obsidian component; `data.json` syncs the scopes between devices, and each device decides usability against its own synced "Returnable properties" (the same list, as it is synced too).

## Risks / Trade-offs

- [A caller treats a scope as a security boundary] → the spec, `docs/api.md` and the type's doc comment say it only narrows; the index scope remains the only boundary, checked for every hit.
- [Scope names reach callers and so models] → names are the user's own labels, chosen for callers; `scopes()` never carries a filter, and logs never carry a name.
- [A synced scope edited on two devices at once] → last save wins, as for every setting in `data.json`; no merge.
- [Rebuilding the tab on Add or Delete loses focus or scroll] → Obsidian's `update()` is the documented way; the new name box gets focus. Checked in VERIFY.
- [The fake's checks drift from Latent's] → the conformance suite runs the same scope cases against both.

## Migration Plan

A new key with a default: no migration, `SETTINGS_VERSION` stays 1. Rollback: an older Latent keeps the unknown key `searchScopes` in `data.json` (plugin-settings "Saved data the plugin does not know is kept").

## Evidence

**Facts checked on 2026-12-09** (PROPOSE, branch `feat/search-scopes` cut from `main` at `69d79f2`):

- `origin/main` was `69d79f2` (PR 23, `0.11.0`); local `main` was at `ab20fde` and was fast-forwarded. No `feat/search-scopes` branch, no open PR, no `0.12.0*` tag.
- `FEATURES` and `API_VERSION` as listed under Context; `SearchOptions` and `RelatedOptions` (core and package) have no `scope`; `checkFilter` is private in `request.ts` with the limits 8 and 64; `src/core/retrieval/settings.ts` does not exist; `groups` and `SETTINGS_VERSION` as listed. All brief facts held.
- `npm test` on the branch base: 1,501 tests, all pass.

**Requirement → test:**

| Requirement | Tests (planned) |
| --- | --- |
| retrieval: The user defines search scopes in their own group | `tests/retrieval-settings.test.cjs` (section read, defaults, fallbacks, unknown keys kept); `tests/search-scopes-group.test.cjs` (add, edit on leave, delete with confirmation, cancel) |
| retrieval: A scope is checked when its box is left | `tests/retrieval-search-scopes.test.cjs` (every reason of Q3, first of two names usable); `tests/search-scopes-group.test.cjs` (saved as typed, problem shown, not saved while typing) |
| retrieval: A scope follows the returnable properties | `tests/retrieval-search-scopes.test.cjs` (list changed after save); `tests/search-scopes-group.test.cjs` (problem line after an index-scope change) |
| retrieval: A search or related call can name a search scope | `tests/retrieval-request.test.cjs` (option checks), `tests/retrieval-search.test.cjs` and `tests/retrieval-related.test.cjs` (AND, case, unknown, unusable, `''`, non-string, messages) |
| retrieval: A search scope only narrows inside the index scope | `tests/retrieval-search.test.cjs` (scope over an excluded folder), suite group "scopes" |
| retrieval: Search scope logs never carry a name or a filter; MODIFIED log requirements | recording-log cases in the three retrieval tests above |
| public-api: list, option, supports, log | `tests/api-v1.test.cjs` (`scopes()` shape, plain data, changed answer, unload, `supports('scopes')`, `apiVersion` `1.0.0`, the `API call` line) |
| public-api: fake and suite | `tests/api-fake.test.cjs`, `tests/api-fake-requests.test.cjs`, `tests/api-conformance.test.cjs` (fake and both modes of Latent's backend), `tests/api-conformance-catches.test.cjs` (a backend that widens the index scope; one without `supports('scopes')`) |
| plugin-settings: group order and buttons | `tests/search-scopes-group.test.cjs` (button styles), `tests/settings-tab-groups.test.cjs` (order), `tests/settings-tab.test.cjs` (`TabView.update()`) |
| The contract only grows | `npm run api:check` after `npm run api:report` (both report diffs read and committed) |
