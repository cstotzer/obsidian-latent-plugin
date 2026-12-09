## ADDED Requirements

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
The fake SHALL come with a `control` that sets the status (calling status listeners at once), adds, changes or removes a note (calling index listeners with the paths that are not excluded), makes the next call reject with a given code, and unloads the fake (every later call rejects `not-ready`, reason `unloaded`, and no listener is called). The fake SHALL use no timer, no I/O and no dependency, and its names SHALL be guarded by an API report of their own.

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

## MODIFIED Requirements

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
