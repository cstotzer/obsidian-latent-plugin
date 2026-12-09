## ADDED Requirements

### Requirement: The user defines search scopes in their own group
The settings group "Search scopes" SHALL list the search scopes in the order they were added, one row each with a name, a filter box and a Delete button, and SHALL offer one "Add scope" button. A filter SHALL be the API's `where` filter written as JSON; the empty box SHALL show an example. The scopes SHALL be stored in the setting `searchScopes` (a list of name and filter text, default empty), saved with the vault's plugin data. The group SHALL be the same on desktop and mobile.

#### Scenario: Add a scope
- **GIVEN** no search scope
- **WHEN** the user clicks "Add scope", types `Wiki pages` as its name and `{ "folder": "Wiki/pages" }` as its filter, and leaves the box
- **THEN** the group shows one row named `Wiki pages` without a problem, and the saved data holds that name and that filter text

#### Scenario: Delete a scope
- **GIVEN** the scopes `Wiki pages` and `Project X`
- **WHEN** the user clicks Delete on `Wiki pages` and confirms the dialog
- **THEN** only `Project X` remains, in the saved data too; cancelling the dialog keeps both

#### Scenario: The defaults
- **WHEN** the saved data holds no `searchScopes`, or a value that is not a list
- **THEN** there is no search scope

### Requirement: A scope is checked when its box is left
The name and the filter of a scope SHALL be checked and saved when their box is left, never while typing. A name SHALL be 1 to 40 characters after trimming and unique among the scopes ignoring case. A filter SHALL be JSON that is a valid `where` filter, with the limits and rules of `where`, naming only properties listed in "Returnable properties". A scope that fails a check SHALL still be saved as typed, SHALL show its problem under its row, and SHALL NOT be usable.

#### Scenario: A filter that is not JSON
- **WHEN** the user types `{ folder: Wiki }` as a filter and leaves the box
- **THEN** the text is saved as typed, the row says the filter is not JSON, and the scope is not usable

#### Scenario: A filter that is no valid where
- **WHEN** the user saves the filter `{ "folder": "Wiki", "tag": "x" }`
- **THEN** the row says the filter is not valid, and the scope is not usable

#### Scenario: Two names that differ in case
- **GIVEN** a scope named `Wiki`
- **WHEN** the user names a second scope ` wiki `
- **THEN** the second row says the name is taken, and the second scope is not usable while the first stays usable

#### Scenario: An empty or long name
- **WHEN** the user leaves a scope's name empty, or types a name of 41 characters
- **THEN** the row says what is wrong with the name, and the scope is not usable

### Requirement: A scope follows the returnable properties
A scope whose filter names a property SHALL be usable only while that property is listed in "Returnable properties". Usability SHALL be decided again on every call that names the scope and every time the group is shown, against the list as it is then.

#### Scenario: A property removed from the list later
- **GIVEN** a usable scope with the filter `{ "property": "status", "op": "eq", "value": "done" }` and `status` returnable
- **WHEN** the user removes `status` from "Returnable properties" and a plugin searches with that scope
- **THEN** the search rejects with `invalid-argument`, and the group shows the scope's problem

### Requirement: A search or related call can name a search scope
A search and a related call SHALL take an optional scope name, matched against the usable scopes after trimming and ignoring case. With a scope, only notes that match the scope's filter and the call's own filter, if any, SHALL be returned. Each filter SHALL be checked on its own limits. A scope that is unknown or not usable, or a scope name that is not a non-empty string, SHALL be refused with `invalid-argument`, whose message SHALL NOT hold the scope's filter.

#### Scenario: A scope and a filter together
- **GIVEN** the usable scope `Projects` with the filter `{ "folder": "Projects" }`
- **AND** `owner` is listed in "Returnable properties"
- **WHEN** a plugin searches `platform` with the scope `projects` and the filter `{ "property": "owner", "op": "eq", "value": "team-b" }`
- **THEN** every hit lies in `Projects/` and has `owner` `team-b`

#### Scenario: A related call with a scope
- **GIVEN** the usable scope `Projects`
- **WHEN** a plugin asks for notes related to `Notes/Lakehouse.md` with the scope `Projects`
- **THEN** every hit lies in `Projects/`

#### Scenario: An unknown scope
- **WHEN** a plugin searches with the scope `Nowhere`
- **THEN** the call rejects with `invalid-argument`

#### Scenario: An unusable scope
- **GIVEN** a scope `Done` whose filter names a property that is not returnable
- **WHEN** a plugin searches with the scope `Done`
- **THEN** the call rejects with `invalid-argument`, and the message holds neither the property's name nor its value

#### Scenario: A scope name that is empty or no string
- **WHEN** a plugin searches with the scope `''`, `'  '` or `7`
- **THEN** the call rejects with `invalid-argument`

### Requirement: A search scope only narrows inside the index scope
A search scope SHALL only narrow what a search or a related call may return. A note outside the index scope SHALL NOT be returned, read or named because a scope's filter matches it. A search scope SHALL NOT be treated as access control.

#### Scenario: A scope over an excluded folder
- **GIVEN** the exclude rule `folder: Private` and a usable scope `Private notes` with the filter `{ "folder": "Private" }`
- **WHEN** a plugin searches a word that only an excluded note holds, with the scope `Private notes`
- **THEN** the search returns no hit

### Requirement: Search scope logs never carry a name or a filter
When the scope settings are saved, Latent SHALL log one info line with the source `retrieval` holding the number of scopes and the number not usable. No log line SHALL hold a scope's name, its filter or a filter value, at any level.

#### Scenario: Saving the scopes
- **GIVEN** the scopes `Health` (usable) and `Broken` (its filter is not JSON)
- **WHEN** the user leaves the filter box of `Broken`
- **THEN** the log has one info line from `retrieval` with `scopes` 2 and `unusable` 1, and no line holds `Health`, `Broken` or any part of a filter

#### Scenario: A scoped search at level debug
- **GIVEN** the log level is debug and the usable scope `Health`
- **WHEN** a plugin searches with the scope `Health`, and again with the unknown scope `Gesundheit`
- **THEN** no log line holds `Health`, `Gesundheit` or any part of the scope's filter

## MODIFIED Requirements

### Requirement: Search logs counts and times
Latent SHALL log with the source `retrieval`: at info, when the keyword index has read every note in scope for the first time after a start (notes, sections, duration); at debug, each search (mode asked and run, level, limit, filter kinds, whether it named a search scope, hits per ranking and fused, partial, the duration of each stage); at warn, each failed search with its code.

#### Scenario: A search at level debug
- **GIVEN** the log level is debug
- **WHEN** a search runs in the default mode
- **THEN** the log has one debug line from `retrieval` with the modes, `scoped` false, the hit counts and the durations

#### Scenario: A scoped search at level debug
- **GIVEN** the log level is debug and a usable search scope
- **WHEN** a search names that scope
- **THEN** the debug line from `retrieval` has `scoped` true

#### Scenario: The keyword index at level info
- **GIVEN** the log level is info
- **WHEN** Obsidian starts and the keyword index has read every note in scope
- **THEN** the log has one info line from `retrieval` with the notes, the sections and the duration

### Requirement: Related calls log counts and times
Latent SHALL log each related call at debug with the source `retrieval`: the target kind (`path`, `section` or `text`), level, filter kinds, whether it named a search scope, limit, candidates, hits returned and dropped, partial, whether the call loaded the model, whether free text was cut at the model's limit, and the duration of each stage.

#### Scenario: A related call at level debug
- **GIVEN** the log level is debug
- **WHEN** a related call runs for a note
- **THEN** the log has one debug line from `retrieval` with the target kind `path`, `scoped` false, the counts and the durations
