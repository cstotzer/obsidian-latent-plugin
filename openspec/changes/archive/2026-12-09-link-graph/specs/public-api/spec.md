## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: The API says what it supports
`v1.apiVersion` SHALL be the version of the v1 contract, independent of the plugin version; it SHALL stay `1.0.0` until Latent's plugin version reaches 1.0.0, and additions before that SHALL be detected with `supports()`. `v1.supports(feature)` SHALL be true for `search`, `related`, `read-section`, `events`, `link`, `settle`, `scopes` and `links`, and false for any other value.

#### Scenario: A feature of a later version
- **WHEN** a plugin calls `v1.supports('outline')`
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

### Requirement: API calls are logged without content
Latent SHALL log with the source `public-api`: at info when the API registers and unregisters; at debug per call its name, its time and its result counts (as the scenarios name them per call) or error code; at warn an `internal` or `backend-failed` answer. Query text, target text, paths, headings, links, link texts, snippets, note text, scope names and filters SHALL NOT be logged at any level, nor any caller id.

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
