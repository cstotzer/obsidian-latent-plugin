## ADDED Requirements

### Requirement: The search panel opens in the right sidebar
Latent SHALL offer a search panel in the right sidebar, opened by a ribbon icon and by the command "Open search view" (shown as "Latent: Open search view"). There SHALL be at most one panel: opening it again SHALL reveal the panel that is there instead of opening a second one. On a phone the panel SHALL open in the right drawer. The commands "Search notes" and "Show related notes" SHALL stay as they are.

#### Scenario: Opened by the command
- **GIVEN** no search panel is open
- **WHEN** the user runs "Latent: Open search view"
- **THEN** one search panel opens in the right sidebar and is shown

#### Scenario: Opened a second time
- **GIVEN** a search panel is open but another sidebar tab is in front
- **WHEN** the user clicks the ribbon icon
- **THEN** the same panel comes to the front and no second panel opens

#### Scenario: On a phone
- **WHEN** the user opens the search panel on a phone
- **THEN** it opens in the right drawer

### Requirement: The panel searches as the user types
The panel SHALL search the text in its search box with `api.v1.search` 250 ms after the last keystroke, for at most 20 hits, at section level with the default mode. Only the newest query's answer SHALL be shown: a query typed while an earlier one runs SHALL stop the earlier call through its signal, and an answer that arrives for an older query SHALL be ignored. The search box SHALL accept at most 1,000 characters.

#### Scenario: A pause before searching
- **WHEN** the user types `lakehouse` and stops
- **THEN** one search for `lakehouse` runs 250 ms after the last keystroke, and none runs before

#### Scenario: The newest query wins
- **GIVEN** a search for `lake` is running
- **WHEN** the user types on to `lakehouse` and the search for `lakehouse` answers first
- **THEN** the search for `lake` is stopped and the panel shows the hits for `lakehouse` only

### Requirement: An empty search box shows only the filters and the status
With an empty search box (or only spaces), the panel SHALL run no search and no name lookup and SHALL show only the filter row and the status line.

#### Scenario: Clearing the box
- **GIVEN** the panel shows hits for `lakehouse`
- **WHEN** the user clears the search box
- **THEN** the hits and name matches disappear, no call runs, and the filter row and status line stay

### Requirement: Filter chips narrow the search
The panel SHALL offer a "+ Filter" button that adds a tag, folder or property chip whose value the user types: a tag (with or without `#`), a folder path, or a property name with an operator (`exists`, `eq`, `ne`, `contains`, `lt`, `lte`, `gt`, `gte`) and a value (none for `exists`). Every counted chip SHALL narrow the search hits together with the others (all must match); the notes found by name are not narrowed. The panel SHALL NOT suggest names and SHALL offer no date filter.

#### Scenario: Two chips together
- **GIVEN** the search box holds `lakehouse`
- **WHEN** the user adds a tag chip `project` and a folder chip `Notes`
- **THEN** the search runs with both filters, and every hit is tagged `#project` (or a nested tag) and is in `Notes/` or below

#### Scenario: Removing a chip
- **GIVEN** the search runs with a tag chip and a folder chip
- **WHEN** the user clicks × on the tag chip
- **THEN** the search runs again with the folder chip only

#### Scenario: A property chip
- **GIVEN** "Returnable properties" lists `priority`
- **WHEN** the user adds a property chip `priority` `gt` `3`
- **THEN** the search runs with that property filter, the value compared as the number 3

#### Scenario: No suggestions
- **WHEN** the user types into a tag chip
- **THEN** the panel suggests no tag, folder or property name

### Requirement: A chip counts once confirmed
A chip SHALL count once its value is confirmed (Enter or leaving the field) and is not empty; Escape SHALL cancel a chip that was never confirmed, and × SHALL remove a chip. A change of the counted chips SHALL search again at once, without the pause, when the search box holds a query.

#### Scenario: An empty chip
- **WHEN** the user adds a tag chip and confirms it empty
- **THEN** the chip is removed and the search does not change

#### Scenario: Escape on a new chip
- **WHEN** the user adds a folder chip, types `No` and presses Escape
- **THEN** the chip is removed and no search runs

#### Scenario: Confirming searches at once
- **GIVEN** the search box holds `lakehouse`
- **WHEN** the user confirms a tag chip `project`
- **THEN** the search runs at once with the tag filter

### Requirement: A refused filter is shown at its chip
When a search is refused with the code `invalid-argument` while chips or a scope are set, the panel SHALL show no hits, SHALL mark the chip or the scope that the refusal concerns with a short reason (for a property: that it is not one of the returnable properties, or the value does not fit the operator), and SHALL keep the notes found by name. Finding the refused chip SHALL use only `api.v1`.

#### Scenario: A property that is not returnable
- **GIVEN** "Returnable properties" does not list `salary`, and the search box holds `budget`
- **WHEN** the user adds a property chip `salary` `exists`
- **THEN** no search hits are shown, the `salary` chip is marked as not usable with its reason, and the other chips are not marked

#### Scenario: Removing the refused chip
- **GIVEN** the `salary` chip is marked as refused
- **WHEN** the user removes it
- **THEN** the search runs again and its hits are shown

### Requirement: A scope picker narrows to a named search scope
When `api.v1.scopes()` lists at least one search scope, the panel SHALL show a scope picker beside the filter row with "No scope" first and then each scope by name in the order of the settings; a scope that is not usable SHALL be shown but SHALL NOT be selectable. The chosen scope SHALL be passed as the `scope` option of the search. Without scopes the picker SHALL be hidden. The list SHALL be asked again each time the panel is opened or shown.

#### Scenario: Scopes exist
- **GIVEN** the user defined the scopes `Work` and `Broken` (its filter needs fixing)
- **WHEN** the panel opens
- **THEN** the picker shows "No scope", `Work` and `Broken`, with `Broken` not selectable

#### Scenario: A chosen scope
- **WHEN** the user picks `Work` with `lakehouse` in the search box
- **THEN** the search runs with the scope `Work`

#### Scenario: No scopes
- **GIVEN** the user defined no search scope
- **THEN** the panel shows no scope picker

### Requirement: Notes named like the query are shown above the hits
For each query, the panel SHALL also ask `api.v1.findNote` for at most 3 notes and SHALL show them in a group "Notes named like this" above the search hits, each with its title and, when the alias matched, that alias. A click or Enter on one SHALL open the note at its top. The group SHALL be shown also while the index is starting or building, without the model, and when the search fails; it SHALL be hidden when no note matches. Only the newest query's answer SHALL be shown, as for the search.

#### Scenario: A typo of a title
- **GIVEN** a note `Lakehouse Architecture.md`
- **WHEN** the user types `lakehous arch`
- **THEN** "Notes named like this" shows `Lakehouse Architecture`, and clicking it opens the note at its first line

#### Scenario: An alias
- **GIVEN** a note `Plan.md` with the alias `Q3 roadmap`
- **WHEN** the user types `q3 road`
- **THEN** the group shows `Plan` with the alias `Q3 roadmap`

#### Scenario: Search not ready
- **GIVEN** the index is starting and search answers `not-ready`
- **WHEN** the user types a note's title
- **THEN** the note is shown under "Notes named like this" and the search hits show the not-ready text

### Requirement: Search hits show where they are
Each search hit SHALL show the note's title, the heading path (headings joined by ` › `), the snippet as the API returns it, and a score bar whose length is the hit's score divided by the best hit's score of the same answer. The score SHALL NOT be shown as a number. An answer with no hits SHALL show "No matching notes.".

#### Scenario: Hits with score bars
- **GIVEN** a search answers three hits with the scores 0.8, 0.4 and 0.2
- **THEN** their bars are full, half and a quarter long, and no score is shown as a number

#### Scenario: No hits
- **WHEN** a search answers no hits
- **THEN** the panel shows "No matching notes."

### Requirement: A hit opens at its section
A click or Enter on a search hit SHALL open the note at the first line of the section, as the "Search notes" dialog does; Mod-click or Mod-Enter SHALL open it in a new tab.

#### Scenario: Opening a hit
- **WHEN** the user clicks a hit whose section starts at line 12
- **THEN** the note opens at line 12

#### Scenario: In a new tab
- **WHEN** the user Mod-clicks a hit
- **THEN** the note opens in a new tab at the section

### Requirement: A line flags keyword-only and partial answers
A line above the hits SHALL say "Keyword search only." when the answer's mode is `keyword`, and "Partial: some notes are not indexed yet." when the answer is partial; otherwise it SHALL be hidden.

#### Scenario: Keyword only
- **GIVEN** the embedding model is not on this device
- **WHEN** a search answers with mode `keyword`
- **THEN** the line "Keyword search only." is shown above the hits

### Requirement: The status line shows what the index is doing
The panel SHALL show a status line at its bottom from `api.v1.status()`: "Starting…" for `starting` and for any state it does not know, "Indexing: done of total notes" for `indexing` (or "Indexing…" without progress), "Ready: N notes, M sections" for `ready`, and "Index error. The log has the details." for `error`. When search by meaning is not available (`semantic` false) after the start, the line SHALL add "Keyword search only.".

#### Scenario: Ready
- **GIVEN** the index is ready with 120 notes and 860 sections and search by meaning works
- **THEN** the status line reads "Ready: 120 notes, 860 sections"

#### Scenario: Keyword only after the start
- **GIVEN** the index is ready with 120 notes and 860 sections and the model is not on this device
- **THEN** the status line reads "Ready: 120 notes, 860 sections. Keyword search only."

### Requirement: The status line follows changes while the panel is open
The panel SHALL update the status line on every status change reported through `onStatusChange` while it is open, and SHALL stop listening when it closes.

#### Scenario: Progress while indexing
- **GIVEN** the panel is open
- **WHEN** the status changes to `indexing` with 40 of 120 notes done
- **THEN** the status line reads "Indexing: 40 of 120 notes" without the panel being reopened

#### Scenario: Closed
- **WHEN** the panel closes
- **THEN** it no longer listens to status changes

### Requirement: The panel keeps its query, chips and scope
The panel SHALL keep its query, its confirmed chips and its chosen scope in the view state of its leaf, so they come back when Obsidian restores the workspace, and SHALL search again once with them when the restored query is not empty. A restored scope that no longer exists or is not usable SHALL fall back to "No scope". The panel SHALL keep nothing of this in Latent's settings.

#### Scenario: After a reload
- **GIVEN** the panel shows hits for `lakehouse` with a tag chip `project`
- **WHEN** Obsidian is reloaded
- **THEN** the panel comes back with `lakehouse` and the tag chip and shows the hits of a new search

### Requirement: The panel shows only what the API returns
The panel SHALL show only what `api.v1` returns: it SHALL read no tags, folders, properties, note text or file list from Obsidian for display or suggestions, so a note the user excluded never appears in the hits, in the notes found by name, in a count or in a suggestion.

#### Scenario: An excluded note
- **GIVEN** an exclude rule for `Private/`, and a note `Private/Lakehouse.md`
- **WHEN** the user types `lakehouse`
- **THEN** `Private/Lakehouse.md` appears neither under "Notes named like this" nor in the search hits

### Requirement: Errors are shown by their code
The panel SHALL turn a failed call into text only by the error's `code`, checked with `isLatentError`: `not-ready` shows "The index is starting. Try again in a moment."; `invalid-argument` follows the refused-filter requirement; `aborted` shows nothing; every other code shows "Search failed. The log has the details.". A failed name lookup SHALL hide the name group without a text.

#### Scenario: Not ready
- **WHEN** a search is refused with the code `not-ready`
- **THEN** the panel shows "The index is starting. Try again in a moment." in place of the hits

#### Scenario: An unexpected failure
- **WHEN** a search fails with the code `internal`
- **THEN** the panel shows "Search failed. The log has the details."

### Requirement: The panel logs unexpected failures only
The panel SHALL log under the source `query-view`, and only one warn line "Query view call failed" per failed API call whose code is not `aborted`, `not-ready` or `invalid-argument`, with the call's name and the error's code as details. No log line of the panel SHALL carry a query, a filter value, a property name, a scope name, a path, a title, an alias or a snippet, at any level.

#### Scenario: An internal failure
- **WHEN** a search fails with the code `internal`
- **THEN** one warn line "Query view call failed" with the source `query-view`, the call `search` and the code `internal` is logged, and it holds no query, filter value or path

#### Scenario: An aborted call
- **WHEN** a search is stopped because the user typed on
- **THEN** the panel logs nothing
