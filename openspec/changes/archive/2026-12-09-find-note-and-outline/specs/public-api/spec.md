## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: The API says what it supports
`v1.apiVersion` SHALL be the version of the v1 contract, independent of the plugin version; it SHALL stay `1.0.0` until Latent's plugin version reaches 1.0.0, and additions before that SHALL be detected with `supports()`. `v1.supports(feature)` SHALL be true for `search`, `related`, `read-section`, `events`, `link`, `settle`, `scopes`, `links`, `find-note` and `outline`, and false for any other value.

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
