# Design: query-view

## Context

Latent L10. The index answers through `api.v1` (search, `findNote`, `scopes`, `status`, `onStatusChange`), and the user reaches it today only through the "Search notes" and "Show related notes" dialogs (`src/ui/search/`), which use core services directly. `docs/architecture.md` already says "the query view uses only the public API", and [ADR 0010](../../../docs/adr/0010-the-public-api-grows-by-version-namespace.md) decision 7 (accepted) says Latent's own surfaces reach the index through `api.v1`, the same object other plugins get. Nothing enforces it yet: the folder rule (`eslint-rules/folder-boundaries.mjs`) lets `src/ui/` import `src/core/`, and only `src/api/` may import the types package (ADR 0001's amendment).

Facts checked on 2026-12-09 at `b16e830` (all from the brief still hold): `origin/main` at `b16e830` (`0.14.0`, API `1.0.0`); no `openspec/specs/query-view/`; `query-view` listed in `openspec/config.yaml`; `createLatentV1` returns `{ v1, dispose }` and `main.ts` registers `created.v1`; `openHit(app, hit)` takes core's `SearchHit`; the obsidian stub has no `ItemView`; `api.v1` gives no returnable-property list and no keyword-only reason. Also found: `IndexStatus` does not say whether indexing is paused (a paused index reports `ready`), and a refused `where` is one `invalid-argument` without saying which filter (both findings below). Obsidian `1.15.1` (`minAppVersion`) has `workspace.ensureSideLeaf` (since 1.7.2) and `setCssProps`.

## Goals / Non-Goals

**Goals:** a right-sidebar panel with search as you type, filter chips, a scope picker, notes found by name, hits with score bars that open at the section, a status line; built only on `api.v1`, with a lint guard; no API, setting or dependency change.

**Non-Goals:** related notes for the open note; snippet cleanup; a date filter; suggestions; any new API call; any change to the two dialogs, to core retrieval or to scope rules; the MCP endpoint.

## Accepted picks (Christoph, 2026-12-09, query-view BRIEF thread)

| # | Pick | Christoph's answer |
| --- | --- | --- |
| 1 | Where: a right-sidebar `ItemView` (like Backlinks), ribbon icon and "Latent: Open search view"; right drawer on a phone; the "Search notes" dialog stays unchanged | "a", 21:50:04Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5Rj14xtu37mThLPbEwE1N1j` |
| 2 | Empty box: only the filter row and the status line; "Show related notes" stays its own command | "a", 21:52:35Z, `cmsg_01JFeYtwwdns7gBVg3jASaW58qjaVnoTfaxK4AQ9qH9L36` |
| 3 | Chips: "+ Filter" adds tag, folder or property chips with typed values; all together (`{ all: [...] }`), × removes; scope picker when scopes exist; no date filter, no suggestions from the vault | "a", 21:55:02Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5C6gPiLe3TRuWFraCJ1FtPB` |
| 4 | Names: "Notes named like this", up to 3 `findNote` hits above the search hits, opening at the top, without index or model | "a", 21:55:17Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5L9zqs9j32rBVq5Ju8UuVmv` |
| 5 | Snippets as the API returns them; cleanup is a later change in core | "a)", 21:56:01Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5BEuAcE9VkdQqguTb2yyndi` |
| 6 | Size: one change, about 12 tasks | routine, kept as recommended |
| 7 | Only `api.v1`, handed in-process by the composition root; errors through `isLatentError` and `code`; no vault metadata of its own | routine, kept as recommended |
| 8 | Logging: source `query-view`, errors only, warn for an unexpected API failure (never `aborted`); never query, filter value, path, title or snippet | routine, kept as recommended |
| 9 | No setting, library or API change; query and chips may live in the leaf's view state | routine, kept as recommended |
| 10 | Release-worthy `0.15.0`, beta `0.15.0-beta.N` at gate V, phone check of the panel | routine, kept as recommended |

The runs file's picks and the brief agree; no pick differs.

## Decisions (accepted at gate P)

Gate P (2026-12-09, query-view gate P REVIEW thread): **Q3's refusal probe accepted by Christoph on 2026-12-09** (D1 "a", 22:14:41Z, `cmsg_01JFeYtwwdns7gBVg3jASaW5MwfcVKd6wY7DZLi1CsKdse`: "a refused filter finds its chip by probing chip by chip through `api.v1` … removed once the API names the refused filter, finding F2"; declined: b) no probe, the whole filter row marked; c) an API change now). **Q1, Q2 and Q4 to Q10 accepted by Christoph on 2026-12-09 as proposed** (routine, announced to him at gate P without a question, no objection), with the gate P items applied in UPDATE-1: the spec describes what each text tells the user and the exact texts, the heading separator, the log message and the 250 ms pause live here (Q4 to Q7); a chip or scope change leaves a running `findNote` alone (Q4); the property chip's reason names exactly what the API refuses (Q3); the evidence table has a row per requirement.

### Q1. The `api.v1` boundary (accepted)

- **Folder:** `src/ui/query-view/` with `query-view.ts` (the `ItemView`), `controller.ts` (the query logic without DOM: pause, aborts, calls, refusal probing, view state), `chips.ts` (chip model → `Filter`, value parsing), `render.ts` (hits, names, status line), `texts.ts` (all user texts and error texts by code).
- **Deps:** `QueryViewDeps { api: () => LatentV1 | null; timers: ViewTimers; log: ViewLog }`, built in `main.ts`. `api` is a getter over the plugin's `api?.v1` (the same object `registerApi` puts on the plugin; it is `null` after unload, and the view then shows "Starting…" and runs nothing). `ViewTimers` (`setTimeout`, `clearTimeout`) and `ViewLog` (`warn(message, details)`) are small interfaces declared in the view folder; core's `Timers` and the `Log` from `logger.forSource('query-view')` fit them structurally, so the view imports no core type.
- **Contract types:** a new `src/api/contract.ts` re-exports the contract's types the UI needs (`LatentV1`, `Filter`, `PropertyOperator`, `Hit`, `NoteMatch`, `SearchResponse`, `IndexStatus`, `SearchScope`, `LatentErrorCode`) and `isLatentError`, from `../../packages/obsidian-latent/src` (only `src/api/` may import the package). It holds no logic.
- **Lint:** `folder-boundaries.mjs` gets one more rule: a file under `src/ui/query-view/` may import only `obsidian`, files in `src/ui/query-view/`, `src/api/contract.ts` and `src/ui/search/open-hit.ts`; anything else under `src/` (core, adapters, other `src/api/` files, other `src/ui/` folders, main) is reported with its own message ("the query view uses only the public API: import its types from src/api/contract.ts (ADR 0010, decision 7)"). Done in the folder rule rather than `no-restricted-imports` because it resolves relative paths the same way the layer rules do. Fixtures `tests/fixtures/architecture/src/ui/query-view/{allowed,forbidden}.ts` and their lines in `tests/architecture-rules.test.cjs`; `src/api/contract.ts` and `src/ui/search/open-hit.ts` exist in the fixture tree as targets.
- **`openHit`:** its parameter becomes the structural `{ readonly locator: { readonly path: string; readonly lines?: readonly [number, number] } }`, which core's `SearchHit` and the contract's `Hit` both satisfy; it no longer imports core. The `eState.line` key stays only there. A name hit opens with `openHit(app, { locator: { path } })` (line 0). It gains an optional `newTab` flag (`getLeaf(newTab ? 'tab' : false)`); the dialogs call it as before, their tests are unchanged.

Alternatives: the view through `getAPI(app, 1)` (works, but needs `app.plugins` and the ready event for an object the composition root already holds); importing the package path from `src/ui/` (breaks ADR 0001's amendment); a separate `no-restricted-imports` block (cannot express "only these two files under src/").

### Q2. The view (accepted)

- View type `latent-search`, display text "Latent search", icon `scan-search` (Lucide, in Obsidian), ribbon tooltip "Open Latent search".
- Command id `open-search-view`, name "Open search view" (shown "Latent: Open search view"), `callback` (it works without an open note).
- Both call `activate()`: `workspace.ensureSideLeaf('latent-search', 'right', { active: true, reveal: true })`, which reuses an existing leaf, so there is never a second panel; on a phone the right side is the right drawer and `reveal` opens it. The plugin keeps no reference to the view (`obsidianmd/no-view-references-in-plugin`) and does not detach leaves on unload (`obsidianmd/detach-leaves`): Obsidian restores the panel where it was.
- `getState()` returns `{ query, chips, scope }` (confirmed chips only, as plain data: `{ kind, value }` or `{ kind: 'property', name, op, value? }`); `setState(state, result)` validates each field (unknown shapes are dropped, never thrown), fills the box and chips, and searches once at once (no pause) when the query is not empty. A restored scope that `scopes()` no longer lists as usable falls back to "No scope". Every query, chip or scope change calls `app.workspace.requestSaveLayout()` so the state is saved.
- `onOpen` builds the DOM, reads `status()`, subscribes `onStatusChange` (the `Unsubscribe` goes to `this.register`), and asks `scopes()`; `onClose` stops the pause and running calls and unsubscribes. The scope list is asked again on `onOpen` and when the leaf is shown again (`workspace.on('active-leaf-change')` for its own leaf, registered with `registerEvent`).
- Before `api.v1` exists (only between unload and close) the view shows the status "Starting…" and runs no call.

### Q3. Chips (accepted; the refusal probe by Christoph, D1 "a")

- "+ Filter" opens an Obsidian `Menu` with "Tag", "Folder", "Property". The chip appears with an input inside it, focused. Tag and folder chips have one input; a property chip has a name input, an operator `<select>` (`exists`, `eq`, `ne`, `contains`, `lt`, `lte`, `gt`, `gte`, labelled "exists", "=", "≠", "contains", "<", "≤", ">", "≥") and a value input hidden for `exists`.
- Enter or leaving the field confirms; Escape on a never-confirmed chip removes it; an empty value removes the chip on confirm (it never counts). × removes; a confirmed chip can be clicked to edit again.
- `Filter` per chip: tag → `{ tag: value }` with one leading `#` removed; folder → `{ folder: value }` with leading and trailing `/` removed (core treats it as a prefix folder); property → `{ property: name, op }` plus `value` for every operator but `exists`. The value is parsed: `true`/`false` → boolean, a text that `Number()` reads and that writes back the same (`String(Number(v)) === v`) → number, else the text (so `2026-12-31` stays a date text, `3` becomes 3). All counted chips → `{ all: [...] }`; one chip alone is still wrapped (one shape); no chip → no `where`.
- **Refusal at the chip:** a search refused `invalid-argument` while chips or a scope are set triggers a probe, using only `api.v1`: for each chip, `search(query, { limit: 1, where: chip })`, and for a scope, `search(query, { limit: 1, scope })`, run one after the other with the query's signal; each that is refused `invalid-argument` is marked (`is-refused` class and a reason under the filter row: "Not one of the returnable properties, or true/false compared with <, ≤, > or ≥." for a property (exactly the two refusals of `checkProperty` in `src/core/retrieval/request.ts` for a value the chip parser produces: a property outside "Returnable properties", and a boolean with `lt`, `lte`, `gt` or `gte`; a value that does not fit the property's values is no refusal, it matches no note, `retrieval` spec), "This scope cannot be used. Check it in Latent's settings." for a scope, "This filter cannot be used." otherwise). If no single part is refused (for example a scope filter and the chips together exceed a limit of the API), the row says "These filters cannot be used together.". No hits are shown until the user changes the chips or scope. At most 64 filters exist in the API; the panel caps the chips at 16, so a probe is at most 17 calls, only after a refusal.
- **Scope picker:** a `<select>` (Obsidian `DropdownComponent`), hidden when `scopes()` is empty or fails; "No scope" first, then each name in the settings order, an unusable one `disabled` with "(needs fixing)" after its name. The chips apply only to `search`, not to `findNote` (it has no `where`); the name group's heading says nothing about it (it is a name lookup, not a filtered list).

Alternatives: a small `Modal` per chip (one more window on a phone, and the chip row is the place the user looks); suggestions from `metadataCache.getTags()` or the folder list (pick 3: would show names of excluded notes).

### Q4. Calls per query (accepted)

- After the 250 ms pause (`SEARCH_DEBOUNCE_MS`, shared with the dialog as a value, not imported: the view keeps its own constant `QUERY_PAUSE_MS = 250`, asserted equal in a test), `search(query, { limit: 20, where?, scope?, signal })` and `findNote(query, { limit: 3, signal })` start together, **each under its own `AbortController`**. A new query aborts both. A chip or scope change with a query aborts and reruns only `search`, at once (no pause), and leaves `findNote` alone, also while it still runs (its answer cannot change: it has no `where` and no `scope`). Each answer is applied only when its own controller is the current one for its call.
- `findNote` is shown whatever `search` answers; a failed `findNote` hides the group.
- A note that is a name hit and has search hits appears in both (no dedup): the name group answers "which note is called this", the hits "what is about this", and hiding one would make the two lists disagree with the API.
- Constants: `SHOWN_HITS = 20`, `SHOWN_NAMES = 3`, `MAX_QUERY = 1000` (`maxLength` of the input; a query is trimmed before the call).

### Q5. The hit row (accepted)

Title (`div`), heading path (`small`, `headings.join(' › ')`, hidden when empty), snippet (`div`, as returned), score bar (`div.latent-score` with `setCssProps({ '--latent-score': ratio })`, width `calc(var(--latent-score) * 100%)` in `styles.css`; ratio `score / best` with 3 decimals, `1` for the best). The row is a `button`-like `div` with `tabindex=0`, `role="button"` and `aria-label` "Open <title>, <heading path>" (no score). Click or Enter opens (`openHit`); Mod-click or Mod-Enter opens in a new tab (`Keymap.isModEvent`). Arrow keys move between rows of both lists (from the box, Down goes to the first row). Name rows look the same, without heading path, snippet and bar, with "alias: <alias>" in `small` when `matchedOn` is `alias`. An answer with no hits shows "No matching notes." (the dialog's text). The separator ` › ` and this text are the exact forms of what the spec describes ("joined by a separator", "a text that no note matches").

### Q6. Status line and the answer line (accepted)

Status texts by `IndexStatus.state`: `starting` and any unknown state → "Starting…"; `indexing` → "Indexing: {done} of {total} notes" or "Indexing…" without progress; `ready` → "Ready: {notes} notes, {sections} sections"; `error` → "Index error. The log has the details.". When `semantic` is false and the state is not `starting`, " Keyword search only." is appended. Updated on every `onStatusChange` call (the API already throttles to once a second, so no throttle here). The answer line above the hits: "Keyword search only." for `mode: 'keyword'` and "Partial: some notes are not indexed yet." for `partial`, the dialog's texts; the dialog's reasons ("The embedding model is not on this device.", …) come from core's `keywordOnlyReason()` and are not in the API, so the panel says no reason (finding F3).

### Q7. Errors and logging (accepted)

`texts.ts` maps `code`: `not-ready` → "The index is starting. Try again in a moment."; `invalid-argument` → the chip refusal (Q3; without chips or scope, which only a 1,000+ character query could cause and `maxLength` prevents: "Search failed. The log has the details."); `aborted` → nothing; other codes and anything that is not a `LatentError` → "Search failed. The log has the details.". **Log points** (source `query-view`, `logger.forSource('query-view')` in `main.ts`, passed in the deps):

| Level | Message | Details | When |
| --- | --- | --- | --- |
| warn | `Query view call failed` | `{ call: 'search' \| 'findNote' \| 'scopes', code }` (`code` `internal` for a non-`LatentError`) | a call fails with a code other than `aborted`, `not-ready`, `invalid-argument` |

No other log point: no debug line per query (the API's `API call` line, source `public-api`, already counts calls and their results), no line per probe. Never a query, filter value, property name, scope name, path, title, alias or snippet, at any level. The API logs its own warn `API call failed` for `internal` and `backend-failed`; the two lines say different things (which API call failed; that the panel showed a failure) and are kept.

### Q8. Styles (accepted)

All in `styles.css` under `.latent-query-view`: `.latent-qv-box`, `.latent-qv-filters`, `.latent-qv-chip` (`.is-refused`), `.latent-qv-scope`, `.latent-qv-group` with its heading, `.latent-qv-row`, `.latent-qv-score`, `.latent-qv-answer`, `.latent-qv-status` (sticky at the bottom). Only Obsidian's CSS variables (`--background-modifier-hover`, `--text-muted`, `--interactive-accent`, `--text-error`, `--size-4-*`, `--radius-s`, `--font-ui-small`), so light and dark themes follow. No inline style but the one custom property through `setCssProps` (`obsidianmd/no-static-styles-assignment`). Chips wrap; touch targets at least `--size-4-8` high under `.is-mobile`; the panel reads on a 320 px drawer.

### Q9. Spec (accepted)

A new `specs/query-view/spec.md` with ADDED requirements only (the panel and how it opens, search as you type, the empty box, chips, the refused filter, the scope picker, notes by name, hits, the status line, view state, privacy, errors, logging). As the `retrieval` spec does for the dialog, the spec says what each text tells the user and that the pause equals the dialog's; the exact notice and status texts, the heading separator, the log message `Query view call failed` and the 250 ms are kept here (Q4 to Q7) and in the tests. The spec keeps the labels the picks name ("+ Filter", "Notes named like this", "No scope"), the command name, the limits (20 hits, 3 names, 1,000 characters) and the log source `query-view` with the details `call` and `code`. No delta to `retrieval` (the dialogs keep their requirements; `openHit`'s signature is not behaviour) or `public-api` (no contract change).

### Q10. Tests (accepted)

- `tests/helpers/obsidian-stub.cjs` gains `ItemView` (with `containerEl.children[1]` as content, `register`, `registerEvent`, `getState`/`setState`), `WorkspaceLeaf` shape in tests, `setIcon`, `Menu` (records items, `showAtMouseEvent` no-op), `Keymap.isModEvent`, `DropdownComponent`, and `setCssProps` on the stub elements.
- The view's backend in tests is **the fake from `obsidian-latent/testing`** (`createFakeLatent`, loaded through `load-source`), so the view's tests exercise the contract: real refusals for a non-returnable property, real `findNote` matches, `control.setStatus` to drive `onStatusChange`, `control.setScopes`. Where a test needs a pending call (newest query wins, aborts), a thin wrapper around the fake's `v1` holds the promise.
- `tests/query-view-controller.test.cjs` (no DOM): pause, newest wins, aborts, chips → `where`, value parsing, refusal probe, scope, names in parallel, view state round trip and restore.
- `tests/query-view.test.cjs` (stub DOM): open/reveal through `activate()` (one leaf), empty box, rows, score bar ratios, heading path, alias line, opening (line, top, new tab), status texts and updates, unsubscribe on close, error texts, the warn line (recording log, redaction).
- `tests/architecture-rules.test.cjs`: the query-view fixture lines. The dialogs' tests stay unchanged; `npm run api:check` shows no diff.

## Libraries

| Library | Decision | Reason |
| --- | --- | --- |
| Svelte, React or Preact for the panel | Rejected | Bundle size and a second rendering model beside Obsidian's DOM helpers, for a small panel; Latent's UI is plain `createEl` so far |
| A chip or tag-input library | Rejected | `createEl`, `setIcon`, `Menu` and `DropdownComponent` cover it; no suggestions are wanted |
| Obsidian's `ItemView`, `Menu`, `DropdownComponent`, `setIcon`, `Keymap`, `workspace.ensureSideLeaf` | Chosen | Public API since before `minAppVersion` 1.15.1; desktop and mobile |

No dependency is added.

## Platform differences

Desktop: right sidebar. Phone and tablet: `ensureSideLeaf(…, 'right')` opens the right drawer; touch targets larger under `.is-mobile`; arrow keys only where a keyboard exists. No Node or Electron API; the folder is shared code. Windows, macOS, Linux: no difference.

## Risks / Trade-offs

- **Probe calls after a refusal** cost up to 17 small searches; they run only after an `invalid-argument` with chips and are aborted by the next query. Removed once the API says which filter was refused (F2).
- **`ensureSideLeaf`** is public since 1.7.2; if a future Obsidian changes how it reveals on mobile, the manual phone check catches it.
- **View state in `workspace.json`** holds the query and chip values on the device (and in a synced vault's `.obsidian/workspace*.json` if the user syncs it). The user typed them; they are not note content. Said in the README.
- **Two warn lines** (API and panel) for one internal failure: accepted, they come from different sources.

## Evidence

**Requirement → test**

| Requirement | Test |
| --- | --- |
| The search panel opens in the right sidebar | `query-view.test.cjs`: `activate()` twice → one `ensureSideLeaf` leaf, revealed; command and ribbon registered (`plugin-load.test.cjs`) |
| The panel searches as the user types | controller: nothing before 250 ms, one call after; newest wins with a held older call; the older signal aborted; `maxLength` 1000 |
| An empty search box shows only the filters and the status | view: empty and spaces → no call, groups hidden |
| Filter chips narrow the search | controller: tag `#a` → `{ tag: 'a' }`, folder `/Notes/` → `{ folder: 'Notes' }`, property values parsed, `exists` without value, two chips → `{ all: [...] }`, × removes; view: no suggestion element |
| A chip counts once confirmed | `query-view.test.cjs` (DOM): Escape on a never-confirmed chip removes it and no search runs; an empty confirm removes the chip and the search does not change; confirming a chip with a query searches at once (no pause); `query-view-chips.test.cjs`: an empty value never counts |
| A refused filter is shown at its chip | controller over the fake: `salary` not returnable → probe marks only that chip with the property reason, no hits, names kept; removing it searches again |
| A scope picker narrows | controller and view over the fake: hidden without scopes, unusable disabled, chosen scope passed, restored unknown scope → none |
| Notes named like the query | `query-view-controller.test.cjs` over the fake: at most 3, alias kept, shown when search answers `not-ready`; a chip change while `findNote` is held: the names still arrive and are shown; `query-view.test.cjs`: alias line, opens at line 0 |
| Search hits show where they are | `query-view.test.cjs`: heading path, snippet as given, bar ratios 1/0.5/0.25, aria-label without a number, "No matching notes." |
| A hit opens at its section | `query-view.test.cjs`: click and Enter open at `lines[0]`, Mod-click and Mod-Enter in a new tab; `open-hit.test.cjs`: `lines[0]`, 0 without lines, `newTab` |
| A line flags keyword-only and partial answers | `query-view-controller.test.cjs`: the keyword and partial lines from `mode` and `partial`; `query-view.test.cjs`: the line shown above the hits and hidden otherwise |
| The status line shows what the index is doing | `query-view.test.cjs` with `control.setStatus`: each state's text, an unknown state as starting, `semantic` false |
| The status line follows changes while the panel is open | `query-view.test.cjs`: a live update through `control.setStatus` while open; no listener left after close |
| The panel keeps its query, chips and scope | controller: `getState` → `setState` round trip, malformed state dropped, restore searches once |
| The panel shows only what the API returns | over the fake with `excluded: ['Private/']`: an excluded note in neither list; lint fixture: no `src/core/` import |
| Errors are shown by their code | view: `not-ready`, `internal`, a non-`LatentError`, `aborted` silent |
| The panel logs unexpected failures only | recording log: one warn with `call` and `code`; none for `aborted`, `not-ready`, `invalid-argument`; no query, filter value, path or title in any entry |

The scenario "On a phone" has no automated test: it is covered only by the manual check 5.2 "(human, mobile)" on the beta.

**Findings where `api.v1` falls short for the panel** (each for a later, additive API change; none is a new known gap, none is worked around by importing core):

- **F1. No list of returnable properties.** A property chip cannot offer or check property names; the user types one and learns at the chip that it is refused. Belongs to a later API change (for example `api.v1.properties()` listing returnable names, with `supports('properties')`).
- **F2. A refused `where` does not say which filter.** The panel probes chip by chip. Belongs to a later API change (for example a `detail` path on `invalid-argument`).
- **F3. No reason why a search is keyword only.** `IndexStatus.semantic` and `mode` say that, not why (model missing, failed, no vectors); the dialog gets it from core. Belongs to a later API change (for example `IndexStatus.keywordOnlyReason`, an open enum).
- **F4. No paused state.** A paused index reports `ready`; the panel cannot say "Paused". Belongs to a later API change (for example `IndexStatus.paused`).
- **F5. Snippets carry raw HTML and callout markers** (pick 5): the snippet-cleanup change after L10.
- **F6. Related notes for the open note**: a later change (pick 2); `related({ path })` already offers it.

## Open Questions

None. Q1 to Q10 were accepted at gate P on 2026-12-09 (see "Decisions"). No ADR is drafted: the rule "Latent's own surfaces use only the public API" is ADR 0010's accepted decision 7; this change adds its lint guard.
