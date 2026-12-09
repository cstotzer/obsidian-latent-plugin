## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: The API says what it supports
`v1.apiVersion` SHALL be the version of the v1 contract, independent of the plugin version; it SHALL stay `1.0.0` until Latent's plugin version reaches 1.0.0, and additions before that SHALL be detected with `supports()`. `v1.supports(feature)` SHALL be true for `search`, `related`, `read-section`, `events`, `link`, `settle` and `scopes`, and false for any other value.

#### Scenario: A feature of a later version
- **WHEN** a plugin calls `v1.supports('links')`
- **THEN** it gets false

#### Scenario: Settle is there without a version bump
- **WHEN** a plugin calls `v1.supports('settle')` and reads `v1.apiVersion`
- **THEN** it gets true and `1.0.0`

#### Scenario: Scopes are there without a version bump
- **WHEN** a plugin calls `v1.supports('scopes')` and reads `v1.apiVersion`
- **THEN** it gets true and `1.0.0`

### Requirement: API calls are logged without content
Latent SHALL log with the source `public-api`: at info when the API registers and unregisters; at debug per call its name, its time and its result count or error code (for `settle`: the number of paths named, the number pending and whether the timeout passed; for `scopes`: the number of scopes); at warn an `internal` or `backend-failed` answer. Query text, target text, paths, headings, links, snippets, note text, scope names and filters SHALL NOT be logged at any level, nor any caller id.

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
