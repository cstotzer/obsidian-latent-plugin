## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: The API says what it supports
`v1.apiVersion` SHALL be the version of the v1 contract, independent of the plugin version; it SHALL stay `1.0.0` until Latent's plugin version reaches 1.0.0, and additions before that SHALL be detected with `supports()`. `v1.supports(feature)` SHALL be true for `search`, `related`, `read-section`, `events`, `link` and `settle`, and false for any other value.

#### Scenario: A feature of a later version
- **WHEN** a plugin calls `v1.supports('links')`
- **THEN** it gets false

#### Scenario: Settle is there without a version bump
- **WHEN** a plugin calls `v1.supports('settle')` and reads `v1.apiVersion`
- **THEN** it gets true and `1.0.0`

### Requirement: API calls are logged without content
Latent SHALL log with the source `public-api`: at info when the API registers and unregisters; at debug per call its name, its time and its result count or error code (for `settle`: the number of paths named, the number pending and whether the timeout passed); at warn an `internal` or `backend-failed` answer. Query text, target text, paths, headings, links, snippets and note text SHALL NOT be logged at any level, nor any caller id.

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

### Requirement: A caller drives the fake through its control
The fake SHALL come with a `control` that sets the status (calling status listeners at once), adds, changes or removes a note (calling index listeners with the paths that are not excluded), makes the next call reject with a given code, holds and releases paths for `settle`, and unloads the fake (every later call rejects `not-ready`, reason `unloaded`, and no listener is called). The fake SHALL use no timer, no I/O and no dependency, and its names SHALL be guarded by an API report of their own.

#### Scenario: A failure the caller asks for
- **WHEN** the caller calls `control.failNext('backend-failed')` and then `search('lakehouse')`
- **THEN** the call rejects with an error that `isLatentError` recognises, code `backend-failed`, and the next search answers again

#### Scenario: The fake is unloaded
- **GIVEN** a status listener and an index listener on the fake
- **WHEN** the caller calls `control.unload()`, then `search('lakehouse')` and `control.setNote('Notes/Other.md', 'text')`
- **THEN** the search rejects with `not-ready`, reason `unloaded`, `status().state` is `starting`, and neither listener is called
