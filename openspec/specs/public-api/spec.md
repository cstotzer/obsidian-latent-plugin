# public-api Specification

## Purpose

Lets other Obsidian plugins use Latent's index through a stable, versioned API (`api.v1`) and the `obsidian-latent` package's types and helpers: search, related notes, section reads, status and change events, as plain data that only grows within a major version.

## Requirements

### Requirement: Other plugins get the API by version
Latent SHALL offer its API on its plugin instance as `api` with `versions` (the major versions it serves, `[1]`) and `v1`. The `obsidian-latent` package's `getAPI(app, 1)` SHALL return the v1 object, and SHALL return undefined when Latent is not installed, not enabled, still loading, or serves no v1, without throwing.

#### Scenario: Latent is enabled
- **GIVEN** Latent is enabled and has finished loading
- **WHEN** another plugin calls `getAPI(app, 1)`
- **THEN** it gets an object whose `apiVersion` is `1.0.0`

#### Scenario: Latent is missing or disabled
- **GIVEN** Latent is not installed, or is installed and disabled
- **WHEN** another plugin calls `getAPI(app, 1)`
- **THEN** it gets undefined and no error

#### Scenario: A version Latent does not serve
- **WHEN** another plugin calls `getAPI(app, 2)`
- **THEN** it gets undefined

### Requirement: A caller can wait until the API is there
`whenReady(app, 1, { timeoutMs })` SHALL resolve with the v1 object at once when it exists, else when Latent fires the workspace event `latent:api-ready`, whatever order the plugins load in. It SHALL reject with a Latent error `not-ready`, reason `timeout`, after `timeoutMs` (default 10,000 ms), and SHALL leave no listener behind either way. It SHALL NOT poll.

#### Scenario: Latent loads after the caller
- **GIVEN** a plugin calls `whenReady(app, 1)` before Latent has loaded
- **WHEN** Latent finishes loading
- **THEN** the promise resolves with the v1 object

#### Scenario: Latent never comes
- **GIVEN** Latent is disabled
- **WHEN** a plugin calls `whenReady(app, 1, { timeoutMs: 500 })`
- **THEN** after 500 ms the promise rejects with an error that `isLatentError` recognises, code `not-ready`, reason `timeout`

### Requirement: An unloaded API answers not ready
When Latent is disabled or reloaded, it SHALL remove `api` from its instance. A v1 object a caller kept from before SHALL reject every call with `not-ready`, reason `unloaded`, SHALL report the state `starting`, and SHALL never call its listeners again. After a reload `latent:api-ready` SHALL fire again with a new v1 object.

#### Scenario: A kept object after a reload
- **GIVEN** a plugin kept the v1 object and subscribed to status changes
- **WHEN** Latent is reloaded and the plugin calls `search` on the kept object
- **THEN** the call rejects with `not-ready`, reason `unloaded`, the old listener is not called, and `getAPI(app, 1)` returns the new object

### Requirement: Search answers through the API as in core
`v1.search(query, options)` SHALL answer as Latent's own search does, with the same options, defaults and limits (`limit` 10 by default, at most 100; `level` `section`; `mode` `hybrid`; filters with `where`; `signal`), in an envelope `{ results, partial, mode }`. Each hit SHALL be `{ locator, title, link, snippet, score }`, and each locator `{ path, headings?, headingOrdinals?, lines? }`. The API SHALL add no rule of its own to what is valid.

#### Scenario: The same hits as the search modal
- **GIVEN** an index of the dev vault
- **WHEN** a plugin calls `v1.search('Lakehouse', { limit: 5 })`
- **THEN** it gets the same hits in the same order as Latent's own search for `Lakehouse` with limit 5, each with `locator`, `title`, `link`, `snippet` and `score`

#### Scenario: A keyword answer on a phone without the model
- **GIVEN** a phone with no embedding model
- **WHEN** a plugin calls `v1.search('Lakehouse')`
- **THEN** it gets the sections that contain `Lakehouse`, and `mode` is `keyword`

### Requirement: Related notes answer through the API as in core
`v1.related(target, options)` SHALL accept a note (`{ path }`), a section (`{ locator }`) or free text (`{ text }`) and SHALL answer as Latent's related notes do, with the same options and defaults (`level` `note`, `limit` 10), in the same envelope as a search.

#### Scenario: Related to a note
- **GIVEN** an index with vectors
- **WHEN** a plugin calls `v1.related({ path: 'Concepts/Data Pipeline.md' })`
- **THEN** it gets up to 10 note-level hits, none from `Concepts/Data Pipeline.md`

#### Scenario: Related to free text without the model
- **GIVEN** the embedding model is not on the device
- **WHEN** a plugin calls `v1.related({ text: 'data quality checks' })`
- **THEN** the call rejects with `not-ready`, reason `model-missing`

### Requirement: A section is read through the API as in core
`v1.readSection(locator, options)` SHALL return the section as Latent reads it now: `{ locator, link, text, stale, truncated? }`, with `maxChars` 20,000 by default and at most 100,000.

#### Scenario: Reading a hit's section
- **GIVEN** a search hit for a section of `Latent DE/Lakehouse Fixture.md`
- **WHEN** a plugin calls `v1.readSection(hit.locator)`
- **THEN** it gets the section's heading with everything under it, its current lines in `locator.lines`, `stale` false, and the same `link` as the hit

### Requirement: Every hit and section carries a link Obsidian resolves
Each hit and each read section SHALL carry `link`: link text that opens that note, and that section when there is one, when written as `[[link]]` in any note of the vault. The note part SHALL be Obsidian's shortest name that is unique in the whole vault, without `.md`. A note-level hit and the text before the first heading SHALL link to the note only.

#### Scenario: A unique note name
- **GIVEN** the vault holds one note named `Datenqualität`, at `Latent DE/Datenqualität.md`
- **WHEN** a note-level hit for it is returned
- **THEN** its `link` is `Datenqualität`

#### Scenario: A name used by several notes
- **GIVEN** the vault holds `Plan.md`, `Projects/Plan.md` and `VT/Plan.md`
- **WHEN** hits for `Projects/Plan.md` and `Plan.md` are returned at level `note`
- **THEN** their links are `Projects/Plan` and `Plan`, and each opens its own note from any folder

#### Scenario: A section link
- **GIVEN** a section with the heading path `Konzepte` › `Vorteile` in `Latent DE/Lakehouse Fixture.md`, where `Vorteile` appears once in the note
- **WHEN** a hit for it is returned
- **THEN** its `link` is `Lakehouse Fixture#Vorteile`

### Requirement: A section link names the heading path when the heading repeats
When the last heading's text appears more than once in the note, the link SHALL name every heading of the section's path, each joined with `#`. Characters Obsidian does not allow in a link's heading part SHALL be removed as Obsidian removes them. A heading repeated under the same parent SHALL link to its first occurrence; its locator still names the exact one.

#### Scenario: The same heading under two parents
- **GIVEN** `Latent DE/Projektwoche.md` has `Notizen` under `Woche 1` and under `Woche 2`
- **WHEN** a hit for `Woche 2` › `Notizen` is returned
- **THEN** its `link` ends with `#Woche 2#Notizen`, and the link opens that section

#### Scenario: A heading with characters a link cannot hold
- **GIVEN** a section whose only heading is `C# | F#`
- **WHEN** a hit for it is returned
- **THEN** the heading part of its `link` has no `#` or `|` of the heading, and the link opens that section

### Requirement: The status says what works on this device
`v1.status()` SHALL return `{ state, progress?, counts, updatedAt?, error?, semantic }`. `state` SHALL be `starting` until Latent has started, loaded its saved index and, unless paused, filled its keyword index; `indexing` during a run; `error` after a failed load or run; else `ready`. `progress` is `{ done, total }` in notes, `counts` `{ notes, sections }` that search can return here, `error` `{ code, message }`. `semantic` SHALL be true only when search by meaning can run now.

#### Scenario: Before the layout is ready
- **WHEN** a plugin calls `v1.status()` while Latent is still starting
- **THEN** `state` is `starting` and `semantic` is false

#### Scenario: Right after the saved index has loaded
- **GIVEN** Latent was reloaded and has loaded its saved index, and the keyword index has not read the vault yet
- **WHEN** a plugin calls `v1.status()`, or a status listener is called
- **THEN** `state` is `starting`, never `ready` with counts 0 and 0, and a search may already answer by keyword; once the keyword index has read the vault, `state` is `ready` and `counts` holds its notes and sections

#### Scenario: A phone that indexes by keyword only
- **GIVEN** "Index on this device" is off and there is no model
- **WHEN** the keyword index has read the vault and a plugin calls `v1.status()`
- **THEN** `state` is `ready`, `semantic` is false and `counts` holds the notes and sections in the keyword index

#### Scenario: Indexing on desktop
- **GIVEN** a build runs over 200 notes
- **WHEN** a plugin calls `v1.status()` after 50 notes
- **THEN** `state` is `indexing` and `progress` is 50 of 200

### Requirement: Callers treat unknown values as not usable
`state`, the error `code`, the `not-ready` `reason` and the status error's `code` SHALL be open enums: a later 1.x MAY add values, and the package's types and documentation SHALL say that a caller treats an unknown `state` as not ready and an unknown code as a failure.

#### Scenario: The types allow a new value
- **WHEN** a caller's code switches over `status().state`
- **THEN** the package's type of `state` admits any other string besides `starting`, `indexing`, `ready` and `error`

### Requirement: Errors are recognised by code
Every rejected call SHALL reject with an error whose `name` is `LatentError`, with a `code`, a fixed message that never holds what the caller sent, and with `not-ready` a `reason`. `isLatentError(e)` SHALL recognise such an error from any copy of the package, and SHALL NOT need `instanceof`.

#### Scenario: Each code
- **WHEN** calls are made for an excluded note, a missing heading, a `limit` of 500, an aborted signal and a `semantic` search without the model
- **THEN** they reject with `excluded`, `not-found`, `invalid-argument`, `aborted` and `not-ready` respectively, each recognised by `isLatentError`

#### Scenario: Another copy of the helpers
- **GIVEN** an error made by Latent's own copy of the package
- **WHEN** a plugin that bundles its own copy calls `isLatentError` on it
- **THEN** it returns true, and it returns false for a plain `Error` and for `{ code: 'not-found' }`

### Requirement: An unexpected failure is internal
A failure that is none of the known cases SHALL reject with `internal` and its fixed message, never with the original error, its message or its stack.

#### Scenario: A core service throws
- **GIVEN** a core service throws a `TypeError` with a message holding a path
- **WHEN** the API call that used it rejects
- **THEN** the error's code is `internal`, its message is the fixed one, and it holds no path

### Requirement: Callers hear about status changes
`v1.onStatusChange(listener)` SHALL call the listener with the new status whenever it changes, at most once a second while indexing and always with the latest status at the end, and SHALL return a function that removes the listener.

#### Scenario: A build of many notes
- **GIVEN** a listener is subscribed
- **WHEN** a build runs for 10 seconds
- **THEN** the listener is called at most about 11 times, and its last call has `state` `ready`

#### Scenario: Unsubscribed
- **GIVEN** a listener was subscribed and the returned function was called
- **WHEN** the status changes
- **THEN** the listener is not called

### Requirement: Callers hear about changed notes
`v1.onIndexChange(listener)` SHALL call the listener with `{ paths }` after the index changed what a search can return: once per run or sync, at each intermediate save of a long run, and once per batch of removals and moves (a move with both paths). It SHALL return a function that removes the listener.

#### Scenario: A note is edited
- **GIVEN** a listener is subscribed and `Concepts/Data Pipeline.md` is in scope
- **WHEN** the note is edited and the sync has run
- **THEN** the listener is called once with `paths` holding `Concepts/Data Pipeline.md`

#### Scenario: A note is renamed
- **WHEN** `Notes/a.md` is renamed to `Notes/b.md`
- **THEN** the listener is called with `paths` holding both

### Requirement: A failing listener never breaks the index
A listener that throws SHALL NOT stop other listeners, the index, or the call that changed the status. The error SHALL be logged at warn with its kind only.

#### Scenario: One listener throws
- **GIVEN** two status listeners, the first of which throws
- **WHEN** the status changes
- **THEN** the second listener is called, the index goes on, and the log has one warn line from `public-api` with the error kind and no message text

### Requirement: Excluded notes never reach a caller
No result, section, link or event SHALL name or come from a note that is excluded or not yet decided by the index scope. An event's paths SHALL be checked against the scope again right before the listener is called; a path out of scope SHALL be left out, also for a removal. A path no longer in the vault SHALL be decided by the path rules and Obsidian's excluded files only, as tag and property rules cannot read a note that is gone.

#### Scenario: A folder is excluded
- **GIVEN** a listener is subscribed and the exclude rule `folder: Latent DE` is saved
- **WHEN** the index removes those notes
- **THEN** no event names a path under `Latent DE/`, and no search or related call returns one

#### Scenario: A note is deleted while a tag rule is saved
- **GIVEN** a listener is subscribed, the exclude rule `tag: privat` is saved, and the indexed note `Notes/a.md` does not have that tag
- **WHEN** `Notes/a.md` is deleted
- **THEN** the listener is called with `paths` holding `Notes/a.md`

#### Scenario: A note a new tag rule excludes stays hidden
- **GIVEN** a listener is subscribed and the indexed note `Notes/c.md` has the tag `privat`
- **WHEN** the exclude rule `tag: privat` is saved and the index removes `Notes/c.md`
- **THEN** no event names `Notes/c.md`

#### Scenario: Reading an excluded note
- **GIVEN** `Latent DE/Datenqualität.md` is excluded
- **WHEN** a plugin calls `v1.readSection({ path: 'Latent DE/Datenqualität.md' })`
- **THEN** the call rejects with `excluded`

### Requirement: The API answers only with plain data
Every value the API returns or passes to a listener SHALL be plain JSON data: objects, arrays, strings, numbers, booleans; no class instances, typed arrays, functions or Obsidian objects. It SHALL carry no chunk ids, part numbers, vectors, storage keys or model details. Changing a returned value SHALL NOT change Latent's state.

#### Scenario: A round trip through JSON
- **WHEN** a search, a related call, a section read and a status call return
- **THEN** each value equals `JSON.parse(JSON.stringify(value))`, and each object holds only the fields this spec names

#### Scenario: A caller changes a result
- **GIVEN** a caller removed every heading from a returned locator
- **WHEN** the same search runs again
- **THEN** its hits carry their headings

### Requirement: The API says what it supports
`v1.apiVersion` SHALL be the version of the v1 contract, independent of the plugin version; it SHALL stay `1.0.0` until Latent's plugin version reaches 1.0.0, and additions before that SHALL be detected with `supports()`. `v1.supports(feature)` SHALL be true for `search`, `related`, `read-section`, `events`, `link`, `settle`, `scopes`, `links`, `find-note`, `outline` and `relevance`, and false for any other value.

#### Scenario: A feature of a later version
- **WHEN** a plugin calls `v1.supports('heading-search')`
- **THEN** it gets false

#### Scenario: Settle is there without a version bump
- **WHEN** a plugin calls `v1.supports('settle')` and reads `v1.apiVersion`
- **THEN** it gets true and `1.0.0`

#### Scenario: Scopes are there without a version bump
- **WHEN** a plugin calls `v1.supports('scopes')` and reads `v1.apiVersion`
- **THEN** it gets true and `1.0.0`

#### Scenario: Links are there without a version bump
- **WHEN** a plugin calls `v1.supports('links')` and reads `v1.apiVersion`
- **THEN** it gets true and `1.0.0`

#### Scenario: Find note and the outline are there without a version bump
- **WHEN** a plugin calls `v1.supports('find-note')` and `v1.supports('outline')` and reads `v1.apiVersion`
- **THEN** it gets true, true and `1.0.0`

#### Scenario: The cutoff level is there without a version bump
- **WHEN** a plugin calls `v1.supports('relevance')` and reads `v1.apiVersion`
- **THEN** it gets true and `1.0.0`

### Requirement: The contract only grows within v1
Within major version 1 the API SHALL only add calls, optional options, optional result fields, `supports()` features and values of open enums. It SHALL NOT rename, remove or retype a name, change a meaning or a default, or make an optional input required. A breaking change SHALL ship as `v2` next to `v1`.

#### Scenario: An unplanned change to the contract
- **GIVEN** a change renames a field of a hit in the package's types
- **WHEN** the API check runs in CI
- **THEN** it fails until the API report is updated on purpose, and the change shows in the report's diff

### Requirement: API calls are logged without content
Latent SHALL log with the source `public-api`: at info when the API registers and unregisters; at debug per call its name, its time and its result counts (as the scenarios name them per call) or error code; at warn an `internal` or `backend-failed` answer. Query text, target text, paths, headings, links, link texts, titles, aliases, snippets, note text, scope names and filters SHALL NOT be logged at any level, nor any caller id.

#### Scenario: A search at debug
- **GIVEN** the log level is debug
- **WHEN** a plugin searches for `Lakehouse` and gets 5 hits
- **THEN** the log has a `public-api` line with `search`, a time and the count 5, and no line holds `Lakehouse`, a path, a heading or a link

#### Scenario: A refusal is not a fault
- **WHEN** a call rejects with `invalid-argument`
- **THEN** the `public-api` line for it is at debug, not warn

#### Scenario: A settle at debug
- **GIVEN** the log level is debug
- **WHEN** a plugin settles `Notes/a.md` and `Privat/x.md` (excluded) and the call times out with `Notes/a.md` pending
- **THEN** the log has a `public-api` line with `settle`, a time, `notes` 2, `pending` 1 and `timedOut` true, and no line holds either path

#### Scenario: Scopes at debug
- **GIVEN** the log level is debug and the scopes `Health` and `Wiki pages`
- **WHEN** a plugin calls `v1.scopes()`
- **THEN** the log has a `public-api` line with `scopes`, a time and the count 2, and no line holds `Health` or `Wiki pages`

#### Scenario: Links at debug
- **GIVEN** the log level is debug, and `Notes/Lakehouse.md` has 2 outgoing links, 3 backlinks and the unresolved link `[[Missing page]]`
- **WHEN** a plugin calls `v1.links('Notes/Lakehouse.md')`
- **THEN** the log has a `public-api` line with `links`, a time, `outgoing` 2, `backlinks` 3 and `unresolved` 1, and no line holds `Lakehouse`, `Missing page` or any path

#### Scenario: Find note at debug
- **GIVEN** the log level is debug and `Projects/Plan.md` has the alias `Q3 roadmap`
- **WHEN** a plugin calls `v1.findNote('q3 roadmap')` and gets 1 hit
- **THEN** the log has a `public-api` line with `findNote`, a time and the count 1, and no line holds `q3 roadmap`, `Q3 roadmap`, `Plan` or any path

#### Scenario: A search with a cutoff level at debug
- **GIVEN** the log level is debug
- **WHEN** a plugin calls `v1.search('what is the capital of Australia', { relevance: 'strict' })` and gets no hits with `cut` 7
- **THEN** the log has a `public-api` line with `search`, a time, the count 0, `relevance` `strict` and `cut` 7, and no line holds a word of the query

#### Scenario: A search without a level or a cutoff at debug
- **GIVEN** the log level is debug and "Result cutoff" at `Off`
- **WHEN** a plugin calls `v1.search('lakehouse')`
- **THEN** the `public-api` line for it has neither `relevance` nor `cut`

#### Scenario: An unknown level is not logged
- **GIVEN** the log level is debug
- **WHEN** a plugin calls `v1.search('lakehouse', { relevance: 'loud' })`
- **THEN** the `public-api` line has the code `invalid-argument` and no line holds `loud`

### Requirement: A fake of the API ships for callers' tests
The `obsidian-latent` package SHALL offer `createFakeLatent(options)` in its own testing entry (`obsidian-latent/testing`), not its main entry: an in-memory `api.v1` over Markdown notes by path, its `api` ready for `getAPI`. It SHALL split notes into sections per heading as the contract's locators describe (heading paths, ordinals, a preamble), rank deterministically by query words, apply the 1.0 options, limits, filters and codes, never return or name an excluded note, and answer in plain JSON.

#### Scenario: A caller tests its search code against the fake
- **GIVEN** a fake made with the notes `Notes/Lakehouse.md` (`# Lakehouse` and `## Advantages`) and `Notes/Other.md`
- **WHEN** the caller's code calls `getAPI(app, 1)` on a fake `app` holding the fake's `api`, then `search('lakehouse advantages')`
- **THEN** it gets the section `Lakehouse` › `Advantages` first, with `link` `Notes/Lakehouse#Advantages`, a score in (0, 1], and `mode` `hybrid`

#### Scenario: An excluded note in the fake
- **GIVEN** a fake whose `excluded` holds `Private/Secret.md`, and an index listener
- **WHEN** the caller searches for a word only that note holds, reads it with `readSection`, and changes it through `control.setNote`
- **THEN** the search returns no hit from it, the read rejects with `excluded`, and the listener is not called for it

#### Scenario: A fake without search by meaning
- **GIVEN** a fake made with `semantic: false`
- **WHEN** the caller searches with the default mode and calls `related({ text: 'lakehouse' })`
- **THEN** the search answers with `mode` `keyword` and the related call rejects with `not-ready`, reason `model-missing`

### Requirement: A caller drives the fake through its control
The fake SHALL come with a `control` that sets the status (calling status listeners at once), adds, changes or removes a note (calling index listeners with the paths that are not excluded), makes the next call reject with a given code, holds and releases paths for `settle`, and unloads the fake (every later call rejects `not-ready`, reason `unloaded`, and no listener is called). The fake SHALL use no timer, no I/O and no dependency, and its names SHALL be guarded by an API report of their own.

#### Scenario: A failure the caller asks for
- **WHEN** the caller calls `control.failNext('backend-failed')` and then `search('lakehouse')`
- **THEN** the call rejects with an error that `isLatentError` recognises, code `backend-failed`, and the next search answers again

#### Scenario: The fake is unloaded
- **GIVEN** a status listener and an index listener on the fake
- **WHEN** the caller calls `control.unload()`, then `search('lakehouse')` and `control.setNote('Notes/Other.md', 'text')`
- **THEN** the search rejects with `not-ready`, reason `unloaded`, `status().state` is `starting`, and neither listener is called

### Requirement: A conformance suite checks any backend against the contract
The testing entry SHALL offer `runConformance(name, createBackend, { test, skip?, unsupported? })`, which checks a backend on its own fixture vault: the surface, the status, allowed keys, plain JSON, scores in (0, 1] best first, `limit`, every locator read back with `readSection`, filters, the error codes, that an excluded note is never returned, read or named, and events and unload when offered. Ranking, scores across calls, snippet text, exact link text and timing SHALL NOT be checked.

#### Scenario: A backend that leaks an excluded note
- **GIVEN** a backend whose `search` returns a hit from the fixture's excluded folder
- **WHEN** the suite runs against it
- **THEN** the privacy case fails and its error names the case and the excluded path

#### Scenario: A backend with an extra field
- **GIVEN** a backend whose hits carry a key the contract does not name
- **WHEN** the suite runs against it
- **THEN** the shape case fails and its error names the extra key

### Requirement: The suite runs in any test runner and says what it skipped
`runConformance` SHALL register its cases at once through the `test(name, fn)` it is given, a fresh backend from `createBackend(fixture)` per case group, and import no test runner, assertion library or Node module. A case whose need the caller lists in `unsupported` SHALL be reported skipped, through `skip` when given, else as a passing test named as skipped with the reason. A case whose need is missing but not listed SHALL fail and name what to list. A failing case SHALL say what differed.

#### Scenario: A backend without control
- **GIVEN** a backend that offers no `control`, listed as `unsupported: ['set-note', 'unload']`
- **WHEN** the suite runs against it with `node:test`'s `test` and no `skip`
- **THEN** the event and unload cases are reported as passing tests whose names start with `skipped:` and give the reason

#### Scenario: A missing need that is not listed
- **GIVEN** a backend whose `supports('related')` is false and whose `unsupported` does not list `related`
- **WHEN** the suite runs against it
- **THEN** the related case fails and its error says `related` is missing and to list it in `unsupported`

### Requirement: Latent's backend and the fake pass the conformance suite
Latent's tests SHALL run the conformance suite on every operating system CI uses, against Latent's own backend built from the fixture vault (with search by meaning and keyword-only) and against the fake. A case that Latent's backend fails SHALL fail CI. While the suite runs against Latent's backend, no log line at any level SHALL hold a fixture query, path, heading, link or note text from Latent's API or search, and no log line of any part SHALL name or quote an excluded fixture note.

#### Scenario: The tests run in CI
- **WHEN** `npm test` runs on Windows, macOS or Linux
- **THEN** the conformance suite runs against Latent's backend in both modes and against the fake, and every case passes or is reported as skipped with its reason

#### Scenario: A change breaks a promise but keeps the types
- **GIVEN** a change that makes Latent's `readSection` answer `not-found` instead of `excluded` for an excluded note
- **WHEN** `npm test` runs
- **THEN** the suite's privacy case fails against Latent's backend

### Requirement: The test tools stay out of the plugins that use the API
Latent's plugin bundle SHALL NOT contain the fake or the suite, and nothing in Latent outside the testing entry SHALL import it. The testing entry SHALL import nothing of Latent's plugin code, nothing of Obsidian and no Node module, so a caller's tests can run it in any JavaScript test runner. The main entry of the package and its API report SHALL stay as they are, so a caller's plugin that imports only the main entry never carries test code.

#### Scenario: Latent's bundle
- **WHEN** Latent's release build is made
- **THEN** `main.js` contains neither `createFakeLatent` nor `runConformance`

#### Scenario: The main entry's report
- **WHEN** the API check runs after this change
- **THEN** the main entry's report is unchanged and the testing entry's names appear only in the testing entry's report

### Requirement: A caller can wait until named notes are indexed
`v1.settle(paths, { timeoutMs?, signal? })` SHALL resolve `{ settled, pending }` once every named note in scope is indexed as it is now: its current modified time and size equal what the keyword index holds, and also what the stored index holds where this device embeds. `pending` SHALL list the named in-scope notes that are not, each once, in the caller's order; `settled` SHALL be true exactly when `pending` is empty. With `timeoutMs: 0` it SHALL check once and resolve at once.

#### Scenario: A note the caller just wrote
- **GIVEN** "Index on this device" is on, the model is on the device, and a caller has just written `Wiki/Lakehouse.md` with a word no other note holds
- **WHEN** the caller calls `settle(['Wiki/Lakehouse.md'])` and then `search` for that word
- **THEN** settle resolves `{ settled: true, pending: [] }` without waiting for the 2 s after the write, and the search returns the note

#### Scenario: A note that is already indexed
- **GIVEN** `Notes/a.md` has not changed since it was indexed
- **WHEN** a caller calls `settle(['Notes/a.md'])`
- **THEN** it resolves `{ settled: true, pending: [] }` at once and no note text is read

#### Scenario: A note that is gone
- **GIVEN** the caller deleted `Notes/old.md`, which the index held
- **WHEN** the caller calls `settle(['Notes/old.md'])`
- **THEN** it resolves settled once neither the keyword index nor the stored index holds the note

#### Scenario: The timeout passes
- **GIVEN** `Notes/b.md` cannot be indexed in time
- **WHEN** a caller calls `settle(['Notes/a.md', 'Notes/b.md', 'Notes/b.md'], { timeoutMs: 500 })`
- **THEN** after 500 ms it resolves `{ settled: false, pending: ['Notes/b.md'] }` and does not reject

#### Scenario: A timeout of zero
- **GIVEN** indexing is not paused and `Notes/b.md` is behind
- **WHEN** a caller calls `settle(['Notes/b.md'], { timeoutMs: 0 })`
- **THEN** it resolves `{ settled: false, pending: ['Notes/b.md'] }` at once, and the note is still moved past its 2 s wait

#### Scenario: An empty list
- **WHEN** a caller calls `settle([])`
- **THEN** it resolves `{ settled: true, pending: [] }` at once

### Requirement: Settle answers for excluded notes as for missing ones
A path that the index scope excludes or has not decided yet SHALL count as settled at once: it SHALL never be in `pending`, SHALL get no stamp check and no read, and SHALL get the same answer as a path that does not exist. The scope SHALL be asked again when settle answers, so a path excluded during the wait is left out.

#### Scenario: An excluded path among others
- **GIVEN** `Privat/` is excluded and `Notes/a.md` is in scope and behind
- **WHEN** a caller calls `settle(['Privat/x.md', 'Notes/a.md'], { timeoutMs: 0 })`
- **THEN** it resolves `{ settled: false, pending: ['Notes/a.md'] }`, `Privat/x.md` gets no stamp check and no read, and the text of `Notes/a.md` is not read by settle

#### Scenario: Excluded and missing look the same
- **WHEN** a caller calls `settle(['Privat/x.md'])` for an excluded note and `settle(['Nowhere/y.md'])` for a path that does not exist
- **THEN** both resolve `{ settled: true, pending: [] }` at once

### Requirement: Settle answers at once when nothing can bring a note in
While indexing is paused, settle SHALL answer at once with the named in-scope notes that are behind; it SHALL check their file stamps but SHALL NOT read the text of any note. On a device that only keeps the keyword index (indexing off on this device, or no model), a note SHALL count as indexed when the keyword index holds it as it is now. Settle SHALL NOT change the status.

#### Scenario: Paused
- **GIVEN** indexing is paused and the caller has just changed `Notes/a.md`
- **WHEN** the caller calls `settle(['Notes/a.md'])`
- **THEN** it resolves `{ settled: false, pending: ['Notes/a.md'] }` at once and the note's text is not read

#### Scenario: Indexing off on this device or no model
- **GIVEN** "Index on this device" is off, or the model is missing, and the caller has just changed `Notes/a.md`
- **WHEN** the caller calls `settle(['Notes/a.md'])`
- **THEN** it resolves settled once the keyword index holds the note as it is now, and nothing is embedded

### Requirement: Settle checks its arguments and can be stopped
`paths` SHALL be an array of 0 to 1,000 non-empty strings of at most 4,096 characters, and `timeoutMs` a number of milliseconds from 0 to 60,000 (10,000 by default); anything else SHALL reject `invalid-argument`. An aborted `signal` SHALL reject `aborted`, before or during the wait. After unload the call SHALL reject `not-ready`, reason `unloaded`. Each SHALL leave no timer or listener behind.

#### Scenario: Too many paths
- **WHEN** a caller calls `settle` with 1,001 paths, or with `{ timeoutMs: 60001 }`
- **THEN** the call rejects with `invalid-argument` and a message that holds no path

#### Scenario: Aborted during the wait
- **GIVEN** a settle is waiting for `Notes/a.md`
- **WHEN** the caller aborts its signal
- **THEN** the call rejects with `aborted`, and no timer or listener of it remains

#### Scenario: Unloaded during the wait
- **GIVEN** a settle is waiting for `Notes/a.md`
- **WHEN** Latent is disabled
- **THEN** the call rejects with `not-ready`, reason `unloaded`

### Requirement: The fake settles at once unless told to hold
The fake's `settle` SHALL check its arguments as Latent does and answer at once: settled, unless a named, not excluded path is held by `control.holdSettle(paths)`. Held paths SHALL answer at once as a timeout would, `{ settled: false, pending }` in the caller's order, whatever the `timeoutMs`. `control.releaseSettle(paths)` and `control.setNote` for a path SHALL release it.

#### Scenario: A held note
- **GIVEN** a fake on which the caller called `control.holdSettle(['Notes/New.md'])`
- **WHEN** the caller calls `settle(['Notes/New.md', 'Notes/Other.md'])`, then `control.setNote('Notes/New.md', 'text')` and `settle(['Notes/New.md'])` again
- **THEN** the first call resolves `{ settled: false, pending: ['Notes/New.md'] }` and the second `{ settled: true, pending: [] }`

#### Scenario: A held excluded note
- **GIVEN** a fake whose `excluded` holds `Private/Secret.md`, and `control.holdSettle(['Private/Secret.md'])`
- **WHEN** the caller calls `settle(['Private/Secret.md'])`
- **THEN** it resolves `{ settled: true, pending: [] }`

### Requirement: The conformance suite checks settle
When a backend supports `settle`, the suite SHALL check that it answers in the contract's shape and in plain JSON, settles an empty list and the fixture's indexed notes, never names an excluded path in `pending`, rejects a pre-aborted signal with `aborted` and bad arguments with `invalid-argument`, and, with `set-note`, that a note changed through `control.setNote` is found by `search` after settle. It SHALL NOT check timing. A backend without it SHALL list `settle` in `unsupported`.

#### Scenario: A backend that names an excluded note
- **GIVEN** a backend whose `settle` puts a path from the fixture's excluded folder into `pending`
- **WHEN** the suite runs against it
- **THEN** the settle privacy case fails and its error names the case and the excluded path

#### Scenario: A backend without settle
- **GIVEN** a backend whose `supports('settle')` is false and whose `unsupported` lists `settle`
- **WHEN** the suite runs against it
- **THEN** the settle cases are reported skipped with the reason

### Requirement: A caller can list the search scopes
`v1.scopes()` SHALL resolve one `{ name, usable }` per search scope, in the order of the settings, as plain JSON data. It SHALL never carry a scope's filter or any part of it. After Latent unloads it SHALL reject `not-ready`, reason `unloaded`.

#### Scenario: Two scopes, one unusable
- **GIVEN** the scopes `Wiki pages` (filter `{ "folder": "Wiki/pages" }`) and `Done` (its filter names a property that is not returnable)
- **WHEN** a plugin calls `v1.scopes()`
- **THEN** it gets `[{ name: 'Wiki pages', usable: true }, { name: 'Done', usable: false }]`, with no other key and nothing of either filter

#### Scenario: No scope
- **WHEN** a plugin calls `v1.scopes()` while the user has defined no scope
- **THEN** it gets an empty list

#### Scenario: A changed answer
- **WHEN** a plugin changes the list or an entry it got from `v1.scopes()` and calls it again
- **THEN** the second answer is as the first was, and the settings are unchanged

### Requirement: Search and related take a search scope through the API
`search` and `related` SHALL take the option `scope` (a scope's name) and answer as core does: the scope's filter and `where` both apply, and an unknown or unusable scope, or a `scope` that is not a non-empty string, rejects with `invalid-argument`. A call without `scope` SHALL answer as before.

#### Scenario: A plugin searches a named part of the vault
- **GIVEN** the usable scope `Wiki pages` with the filter `{ "folder": "Wiki/pages" }`
- **WHEN** a plugin checks `v1.supports('scopes')`, then calls `v1.search('lakehouse', { scope: 'Wiki pages' })`
- **THEN** `supports` gives true and every hit's path starts with `Wiki/pages/`

#### Scenario: The code of an unusable scope
- **WHEN** a plugin searches with a scope that `scopes()` lists as not usable
- **THEN** the call rejects with an error that `isLatentError` recognises, code `invalid-argument`

### Requirement: The fake and the conformance suite cover search scopes
The fake SHALL take scopes as names with a `where` filter, in its options and through `control.setScopes(scopes)`, and SHALL answer `scopes()` and the `scope` option as Latent does, deciding usability with its own checks. The conformance suite SHALL hand each backend the fixture's scopes and check, unless the backend lists `scopes` as unsupported: the list, scope AND `where`, a name in another case, unknown and unusable scopes, that a scope never widens the index scope, and plain JSON.

#### Scenario: A caller tests its scope handling against the fake
- **GIVEN** a fake made with the scope `Projects` (`{ folder: 'Projects' }`) and notes in `Projects/` and `Notes/`
- **WHEN** the caller's code searches with the scope `Projects`, then calls `control.setScopes([])` and searches again
- **THEN** the first search returns only notes in `Projects/`, and the second rejects with `invalid-argument`

#### Scenario: The caller replaces the scopes
- **WHEN** the caller calls `control.setScopes([{ name: 'Done', where: { property: 'status', op: 'exists' } }])` on a fake whose returnable properties do not hold `status`, then `scopes()`
- **THEN** it gets `[{ name: 'Done', usable: false }]`

#### Scenario: A backend whose scope widens the index scope
- **GIVEN** a backend that returns a note of the fixture's excluded folder for a scope over that folder
- **WHEN** the suite runs against it
- **THEN** the scopes case fails and names the path

#### Scenario: Latent's backend and the fake pass
- **WHEN** `npm test` runs the suite against the fake and both modes of Latent's backend
- **THEN** the scopes cases pass for each

### Requirement: Links answer through the API as in core
`v1.links(path, options?)` SHALL answer a note's links as core does, with the options `query`, `direction`, `limit`, `where`, `scope` and `signal`, and the same codes. The answer SHALL be plain JSON data and SHALL carry nothing of an excluded or undecided note. After Latent unloads the call SHALL reject `not-ready`, reason `unloaded`.

#### Scenario: A plugin walks the link graph
- **GIVEN** `Notes/Lakehouse.md` links `[[Pipeline]]` twice and `[[Missing page]]` once, and `Projects/Plan.md` links it
- **WHEN** a plugin checks `v1.supports('links')`, then calls `v1.links('Notes/Lakehouse.md')`
- **THEN** `supports` gives true, `outgoing` holds `Notes/Pipeline.md` with `mentions` 2 and a `link` that opens it, `backlinks` holds `Projects/Plan.md`, `unresolved` is `[{ text: 'Missing page', mentions: 1 }]`, and the answer has no `mode` and no hit has a `score`

### Requirement: A links answer has a fixed shape
A links answer SHALL hold `outgoing` and `backlinks` (lists of hits, best first), `totals` (`outgoing`, `backlinks`, `unresolved`), `unresolved` (a list of `{ text, mentions }`), `partial`, and `mode` (`hybrid` or `keyword`) only when a query was given. A hit SHALL hold `path`, `title`, `link`, `mentions`, `degree` and `hub`, and `score` in (0, 1] only when a query ranked it. `link` SHALL be the link text a search hit of the note carries.

#### Scenario: A query through the API
- **WHEN** a plugin calls `v1.links('Notes/Lakehouse.md', { direction: 'out', query: 'pipeline' })`
- **THEN** `backlinks` is empty, `totals.backlinks` is 0, `mode` is `hybrid` or `keyword`, and the set of outgoing paths is the same as without the query

#### Scenario: An excluded source through the API
- **GIVEN** `Private/Secret.md` is excluded
- **WHEN** a plugin calls `v1.links('Private/Secret.md')`
- **THEN** the call rejects with an error that `isLatentError` recognises, code `excluded`

#### Scenario: A changed answer
- **WHEN** a plugin removes every hit from an answer of `v1.links` and calls it again
- **THEN** the second answer holds the hits

### Requirement: The fake answers links
The fake SHALL take links per source note (targets and unresolved link texts, each with a count), in its options as `links` and through `control.setLinks(links)`, and SHALL answer `links` as Latent does: notes only, directions, limits, totals, unresolved texts, order by mentions, its own word match for a query that never drops a neighbour, hubs last at a degree of 30, excluded notes in no hit, total or degree, `where`, `scope`, the same codes, `failNext` and `unload`.

#### Scenario: A caller tests its link walking against the fake
- **GIVEN** a fake with the notes `Notes/A.md` and `Notes/B.md` and the links `{ 'Notes/A.md': { out: { 'Notes/B.md': 2 }, unresolved: { Gap: 1 } } }`
- **WHEN** the caller's code calls `links('Notes/A.md')` and `links('Notes/B.md', { direction: 'in' })`
- **THEN** the first answer has `Notes/B.md` as outgoing hit with `mentions` 2 and `unresolved` `[{ text: 'Gap', mentions: 1 }]`, and the second has the backlink `Notes/A.md` with `mentions` 2 and the backlink total 1

#### Scenario: The caller replaces the links
- **WHEN** the caller calls `control.setLinks({})` and then `links('Notes/A.md')`
- **THEN** the answer has no hit and no unresolved text

### Requirement: The conformance suite checks links
The conformance suite SHALL hand each backend the fixture's links and check, unless the backend lists `links` as unsupported: both directions, totals and limits, the order by mentions, that a query keeps the neighbours and totals, that `hub` agrees with `degree` and hubs come last, unresolved texts, that an attachment is no neighbour, an excluded neighbour and source, `not-found`, `where` and `scope`, invalid arguments, and plain JSON.

#### Scenario: A backend that counts an excluded neighbour
- **GIVEN** a backend whose backlink total of a fixture note counts the fixture's excluded note
- **WHEN** the suite runs against it
- **THEN** the link-graph case fails and says which total was wrong

#### Scenario: Latent's backend and the fake pass
- **WHEN** `npm test` runs the suite against the fake and both modes of Latent's backend
- **THEN** the link-graph cases pass for each

### Requirement: Find note answers through the API as in core
`v1.findNote(query, options?)` SHALL find notes by name as core does, with the options `limit` and `signal`, and the same codes. The answer SHALL be plain JSON data and SHALL carry nothing of an excluded or undecided note. After Latent unloads the call SHALL reject `not-ready`, reason `unloaded`.

#### Scenario: A plugin turns a name into a path
- **GIVEN** `Projects/Plan.md` has the alias `Q3 roadmap`
- **WHEN** a plugin checks `v1.supports('find-note')`, then calls `v1.findNote('q3 roadmap')`
- **THEN** `supports` gives true, and the first hit has `path` `Projects/Plan.md`, `title` `Plan`, a `link` that opens it, `matchedOn` `alias` and `alias` `Q3 roadmap`

#### Scenario: An excluded note through the API
- **GIVEN** `Private/Secret.md` is excluded
- **WHEN** a plugin calls `v1.findNote('secret')`
- **THEN** no hit has the path `Private/Secret.md`

### Requirement: A find-note answer has a fixed shape
A find-note answer SHALL hold `results`, a list of hits, best first, and nothing else. A hit SHALL hold `path`, `title`, `link` and `matchedOn`, and `alias` only when `matchedOn` is `alias`. `matchedOn` SHALL be an open enum of `title`, `alias` and `path`; a caller SHALL treat a value it does not know as a match on some other name. `link` SHALL be the link text a search hit of the note carries.

#### Scenario: The keys of a hit
- **WHEN** a plugin calls `v1.findNote('lakehouse')` and gets a hit matched on the title
- **THEN** the hit's keys are exactly `path`, `title`, `link` and `matchedOn`

#### Scenario: A changed answer
- **WHEN** a plugin removes every hit from an answer of `v1.findNote` and calls it again
- **THEN** the second answer holds the hits

### Requirement: The outline is read through the API as in core
`v1.readSection(locator, { outline: true })` SHALL return `outline` as core does: a list of entries `{ level, heading, line, locator }`, each locator in the shape of every other locator of the API and accepted by `readSection` as it is. Without `outline: true` the answer SHALL be exactly as before this option existed.

#### Scenario: A plugin picks a section from the outline
- **GIVEN** `Notes/Pipeline.md` has `# Week 1`, `## Notes`, `# Week 2` and two `## Notes` under it
- **WHEN** a plugin checks `v1.supports('outline')`, calls `v1.readSection({ path: 'Notes/Pipeline.md' }, { outline: true })` and reads the locator of the last entry
- **THEN** `supports` gives true, the outline has five entries, and the last read returns the text under the second `## Notes` of `Week 2`, with `headingOrdinals` `[1, 2]` in its locator

#### Scenario: The outline of an excluded note
- **GIVEN** `Private/Secret.md` is excluded
- **WHEN** a plugin calls `v1.readSection({ path: 'Private/Secret.md' }, { outline: true })`
- **THEN** the call rejects with an error that `isLatentError` recognises, code `excluded`

### Requirement: The fake finds notes
The fake SHALL answer `findNote` as Latent does: titles, aliases (as Obsidian reads them: key `aliases`, any case; a list's strings, or a text as one alias, not split at commas; not `alias`) and paths without `.md`, one hit per note with its best name, the tie rules, `limit`, the same refusals, `failNext`, `unload`, never an excluded note. Its matcher SHALL be its own (case-insensitive, letters in order, an exact name best), so its order MAY differ from Latent's except where this spec fixes it.

#### Scenario: A caller tests its name lookup against the fake
- **GIVEN** a fake with the note `Notes/Lakehouse.md` whose frontmatter has `aliases: [Datenplattform]`
- **WHEN** the caller's code calls `findNote('datenplattform')` and `findNote('lakehouse')`
- **THEN** the first answer's hit has `matchedOn` `alias` and `alias` `Datenplattform`, and the second's has `matchedOn` `title`

#### Scenario: A comma text is one alias
- **GIVEN** a fake with the note `a.md` whose frontmatter has `Aliases: Q3, roadmap` and the note `b.md` whose frontmatter has only `alias: Other`
- **WHEN** the caller calls `findNote('q3, roadmap')` and `findNote('other')`
- **THEN** the first answer's hit has `matchedOn` `alias` and `alias` `Q3, roadmap`, and the second answer has no hits

### Requirement: The fake lists outlines
The fake SHALL answer `readSection` with `outline: true` with the headings of its own Markdown model, each entry's locator read back by its `readSection`.

#### Scenario: The outline in the fake
- **GIVEN** a fake with a note that has `# A`, `## B` and `## B`
- **WHEN** the caller reads it with `outline: true`
- **THEN** the outline has three entries, and the last one's locator has the ordinals `[1, 2]`

### Requirement: The conformance suite checks find note
Unless the backend lists `find-note` as unsupported, the conformance suite SHALL check: a fixture title found first with `matchedOn` `title`, an alias with `matchedOn` `alias` and its text, a folder name with `matchedOn` `path`, each note at most once, `limit`, that the excluded note is never found by its title, alias or path, invalid arguments, and plain JSON. Order between hits SHALL be checked only where this spec fixes it.

#### Scenario: A backend that finds the excluded note by its alias
- **GIVEN** a backend whose `findNote` returns the fixture's excluded note for its alias
- **WHEN** the suite runs against it
- **THEN** the find-note case fails and names the case and the excluded path

#### Scenario: Latent's backend and the fake pass find note
- **WHEN** `npm test` runs the suite against the fake and both modes of Latent's backend
- **THEN** the find-note cases pass for each

### Requirement: The conformance suite checks the outline
Unless the backend lists `outline` as unsupported, the conformance suite SHALL check: the outline of the whole note from a section's locator, duplicate headings with their ordinals, that every entry's locator reads back with `stale` false, that the outline is absent unless asked, and `excluded` for the excluded note.

#### Scenario: A backend whose entry does not read back
- **GIVEN** a backend whose outline entries carry no `headingOrdinals` for repeated headings
- **WHEN** the suite runs against it
- **THEN** the outline case fails and says which entry read back another section

#### Scenario: Latent's backend and the fake pass the outline
- **WHEN** `npm test` runs the suite against the fake and both modes of Latent's backend
- **THEN** the outline cases pass for each

### Requirement: Search and related take a cutoff level through the API
`v1.search` and `v1.related` SHALL take an optional `relevance`: `all`, `loose`, `normal` or `strict`. Without it the user's "Result cutoff" SHALL apply. `all` SHALL run no cutoff, as the setting's `Off` does; the other three SHALL apply that level, stricter or looser than the setting. Any other value SHALL reject with `invalid-argument`. The level SHALL only change which in-scope hits pass, never what the index scope allows.

#### Scenario: A caller asks for everything
- **GIVEN** "Result cutoff" at `Normal` and an index of more than ten sections
- **WHEN** a plugin calls `v1.search('what is the capital of Australia', { relevance: 'all' })`
- **THEN** it gets 10 hits, as with the setting at `Off`

#### Scenario: A caller asks for stricter than the setting
- **GIVEN** "Result cutoff" at `Off`
- **WHEN** a plugin calls `v1.search('data quality checks', { relevance: 'strict', limit: 100 })`
- **THEN** it gets no more hits than the same call with `relevance: 'loose'`, and each hit has a `match`

#### Scenario: Without the option
- **GIVEN** "Result cutoff" at `Strict`
- **WHEN** a plugin calls `v1.search('data quality checks')`
- **THEN** it gets the same hits as with `relevance: 'strict'`

#### Scenario: An unknown level
- **WHEN** a plugin calls `v1.related({ text: 'lakehouse' }, { relevance: 'loud' })`
- **THEN** the call rejects with `invalid-argument`

#### Scenario: A looser level does not reach excluded notes
- **GIVEN** an exclude rule for `Private/` and a note `Private/Lakehouse.md`
- **WHEN** a plugin calls `v1.search('lakehouse', { relevance: 'all' })`
- **THEN** no hit is from `Private/Lakehouse.md`

### Requirement: A hit says how it passed the cutoff
When a cutoff ran, every hit of `search` and `related` SHALL carry `match`: `strong` (by meaning at the floor), `weak` (by meaning just below it, with a keyword match) or `keyword` (by keywords alone). When no cutoff ran (`relevance: 'all'`, or no option and the setting at `Off`) no hit SHALL carry `match`. `match` SHALL be an open enum; the API's documentation SHALL tell callers to treat an unknown value as `strong`. No hit SHALL carry a similarity or a threshold.

#### Scenario: Bands at Normal
- **GIVEN** "Result cutoff" at `Normal`
- **WHEN** a plugin calls `v1.search('change data capture')`
- **THEN** every hit has `match` `strong`, `weak` or `keyword`, and no hit has a key that names a similarity

#### Scenario: No band without a cutoff
- **WHEN** a plugin calls `v1.search('change data capture', { relevance: 'all' })`
- **THEN** no hit has a `match` key

#### Scenario: Keyword only
- **GIVEN** a phone without the embedding model and "Result cutoff" at `Normal`
- **WHEN** a plugin calls `v1.search('Lakehouse')`
- **THEN** `mode` is `keyword` and every hit has `match` `keyword`

### Requirement: An answer says how many candidates the cutoff dropped
When a cutoff ran, the answer of `search` and `related` SHALL carry `cut`: the number of candidates (sections, or notes at level `note`) that the cutoff dropped, `0` included. Hits left out only because of `limit` SHALL NOT count. Only notes the index scope and the call's filters let through SHALL count. When no cutoff ran the answer SHALL carry no `cut`. `results: []` with `cut` above 0 means nothing in the vault was close enough.

#### Scenario: Nothing close enough
- **GIVEN** "Result cutoff" at `Normal` and an index of the dev vault
- **WHEN** a plugin calls `v1.search('what is the capital of Australia')`
- **THEN** it gets `results: []`, `partial` false and `cut` above 0

#### Scenario: Nothing indexed
- **GIVEN** "Result cutoff" at `Normal` and an empty index
- **WHEN** a plugin calls `v1.search('lakehouse', { mode: 'keyword' })`
- **THEN** it gets `results: []` and `cut` 0

#### Scenario: No count without a cutoff
- **WHEN** a plugin calls `v1.search('what is the capital of Australia', { relevance: 'all' })`
- **THEN** the answer has no `cut` key

#### Scenario: An excluded note is not counted
- **GIVEN** an exclude rule for `Private/`, and only `Private/Lakehouse.md` holds the word `lakehouse`
- **WHEN** a plugin calls `v1.search('lakehouse', { mode: 'keyword', relevance: 'normal' })`
- **THEN** it gets `results: []` and `cut` 0

### Requirement: The fake applies a cutoff by shared words
The fake SHALL take `relevance` on `search` and `related` as Latent does, and the option `relevance` as the user's level (default `all`). For a query or text, a hit SHALL pass by its share of the query's words: all at `strict`, half at `normal`, one at `loose` (below half as `weak`). For a note or section target, the share SHALL be relative to the best candidate's, stricter per level, all `strong`. Other candidates SHALL count in `cut`. Without search by meaning, `match` SHALL be `keyword`.

#### Scenario: A caller tests its empty answer against the fake
- **GIVEN** a fake made with `relevance: 'normal'` and the note `Notes/Lakehouse.md` holding `lakehouse` but not `capital`, `australia` or `city`
- **WHEN** the caller searches for `lakehouse capital australia city`
- **THEN** it gets `results: []` and `cut` 1

#### Scenario: Weaker matches from the fake
- **GIVEN** the same fake
- **WHEN** the caller searches for `lakehouse capital australia city` with `relevance: 'loose'`
- **THEN** it gets one hit with `match` `weak` and `cut` 0

#### Scenario: The fake's default
- **GIVEN** a fake made without `relevance`
- **WHEN** the caller searches for `lakehouse capital australia city`
- **THEN** it gets the hit as before this change, with no `match`, and the answer has no `cut`

### Requirement: The conformance suite checks the cutoff level
When a backend supports `relevance`, the suite SHALL check what holds whatever its vectors: the feature, an unknown level refused with `invalid-argument`, no `match` and no `cut` under `all`, a string `match` on every hit and a whole `cut` of 0 or more under the other levels, hit counts that never grow from `all` to `loose` to `normal` to `strict` at a `limit` of 100, and an empty answer that is no error. It SHALL NOT check which query is cut.

#### Scenario: Counts by level
- **GIVEN** a backend that supports `relevance`
- **WHEN** the suite searches one fixture query with `limit` 100 at `all`, `loose`, `normal` and `strict`
- **THEN** the case fails unless each count is at most the one before

#### Scenario: A backend that reports a band without a cutoff
- **GIVEN** a backend whose hits carry `match` under `relevance: 'all'`
- **WHEN** the suite runs against it
- **THEN** the relevance case fails and its error names `match`

#### Scenario: A backend without the feature
- **GIVEN** a backend whose `supports('relevance')` is false, listed as `unsupported: ['relevance']`
- **WHEN** the suite runs against it
- **THEN** the relevance cases are reported as skipped with the reason

### Requirement: Another plugin installs the package from a packed file
Latent's repository SHALL make the `obsidian-latent` package into one packed file, `obsidian-latent-<version>.tgz`, with one command from the repository root on Windows, macOS and Linux. Another plugin SHALL be able to install that file with no network, no registry and no checkout of Latent. The package SHALL declare no dependency and no peer dependency, and SHALL hold only its `package.json`, a README, the licence and the built entries with their declarations.

#### Scenario: Installed into an empty project with no network
- **GIVEN** the packed file made from Latent's repository and an empty project folder
- **WHEN** the file is installed into that folder with the network refused
- **THEN** the install succeeds, adds no other package, and `obsidian-latent` and `obsidian-latent/testing` resolve by name

#### Scenario: What the packed file holds
- **WHEN** the packed file is listed
- **THEN** it holds the package's `package.json`, the README, the licence, and the built JavaScript and declarations of both entries, and no TypeScript source, test or API report

### Requirement: The installed package is reached by name with its types
Once installed, the main entry SHALL be reached as `obsidian-latent` and the testing entry as `obsidian-latent/testing`, each as JavaScript that a bundler, an ES module and Node's `require` can load, with its own type declarations. The main entry SHALL offer `getAPI`, `whenReady`, `LATENT_API_READY_EVENT` and `isLatentError`; the testing entry SHALL offer `createFakeLatent` and `runConformance`. Each entry SHALL offer exactly the names of its API report.

#### Scenario: The main entry loads with its types
- **GIVEN** the package installed in a project
- **WHEN** a module of that project loads `obsidian-latent`, as an ES module and through Node's `require`
- **THEN** `getAPI`, `whenReady` and `isLatentError` are functions, `getAPI` on an `app` without Latent returns undefined, and a TypeScript file that uses them and the contract's types type-checks against the installed declarations

#### Scenario: The testing entry runs the conformance suite on the fake
- **GIVEN** the package installed in a project
- **WHEN** the project's test loads `obsidian-latent/testing` and runs `runConformance` against `createFakeLatent`
- **THEN** every case of the suite passes, and a TypeScript file that imports both entries type-checks

#### Scenario: The API is the same as before
- **WHEN** the API check runs after the package became packable
- **THEN** both API reports are unchanged and `apiVersion` is `1.0.0`

### Requirement: A plugin that imports only the main entry carries no test code
The packed package's main entry SHALL hold no code of the testing entry, so a plugin bundle that imports only `obsidian-latent` carries none of the fake or the conformance suite.

#### Scenario: A plugin that imports only the main entry
- **GIVEN** a plugin whose source imports `getAPI` and `isLatentError` from `obsidian-latent` and nothing from `obsidian-latent/testing`
- **WHEN** it is bundled
- **THEN** the bundle contains neither `createFakeLatent` nor `runConformance` nor any other name of the testing entry

### Requirement: The package's version follows Latent's version
The `obsidian-latent` package SHALL carry the same version as Latent's plugin (`manifest.json`), so the packed file's name says which Latent it was made from. A change that raises the plugin's version SHALL raise the package's version to the same value, and the repository's version check SHALL fail when the two differ. The package's version SHALL NOT be the API's version: `apiVersion` and the `versions` the plugin serves stay as ADR 0011 says.

#### Scenario: The versions agree
- **GIVEN** `manifest.json` at version `0.17.1`
- **WHEN** the package is packed
- **THEN** the file is named `obsidian-latent-0.17.1.tgz` and the installed package's version is `0.17.1`

#### Scenario: A bump that forgets the package
- **GIVEN** a change that sets `manifest.json`, `package.json` and `versions.json` to a new version but leaves the package at the old one
- **WHEN** the version check runs
- **THEN** it fails and names the package's version and the plugin's version
