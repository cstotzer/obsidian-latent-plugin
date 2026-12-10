## ADDED Requirements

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

## MODIFIED Requirements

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
