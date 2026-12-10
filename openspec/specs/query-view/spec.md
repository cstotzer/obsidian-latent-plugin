# query-view Specification

## Purpose

A search panel in Obsidian's right sidebar (the right drawer on a phone) that lets a person search the index with filters while reading a note: search box, filter chips, scope picker, notes found by name, hits that open at their section and a status line, built only on the public `api.v1`.

## Requirements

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
The panel SHALL search the text in its search box with `api.v1.search` after a pause following the last keystroke, the same pause as the "Search notes" dialog's, for at most 20 hits, at section level with the default mode. Only the newest query's answer SHALL be shown: a query typed while an earlier one runs SHALL stop the earlier call through its signal, and an answer that arrives for an older query SHALL be ignored. The search box SHALL accept at most 1,000 characters.

#### Scenario: A pause before searching
- **WHEN** the user types `lakehouse` and stops
- **THEN** one search for `lakehouse` runs once the pause after the last keystroke has passed, and none runs before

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
When a search is refused with the code `invalid-argument` while chips or a scope are set, the panel SHALL show no hits, SHALL mark the chip or the scope that the refusal concerns with a short reason (for a property chip: not one of the returnable properties, or true or false compared with `lt`, `lte`, `gt` or `gte`), and SHALL keep the notes found by name. Finding the refused chip SHALL use only `api.v1`.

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
For each query, the panel SHALL ask `api.v1.findNote` for at most 3 notes, shown in a group "Notes named like this" above the search hits, each with its title and, when the alias matched, that alias; a click or Enter opens the note at its top. The group SHALL show also while the index starts or builds, without the model or when search fails, and hide when no note matches. Only the newest query's names SHALL be shown; chips and scope SHALL NOT change, hide or stop the name lookup.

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
- **THEN** the note is shown under "Notes named like this", and in place of the search hits a text says the index is starting

#### Scenario: A chip change keeps the names
- **GIVEN** the search box holds `lakehouse` and the name lookup for it has not answered yet
- **WHEN** the user confirms a tag chip `project`
- **THEN** the search runs again with the tag filter, and the notes found by name for `lakehouse` still arrive and are shown, unchanged by the chip

### Requirement: Search hits show where they are
Each search hit SHALL show the note's title, the heading path (the hit's headings in order, joined by a separator), the snippet as the API returns it, and a score bar whose length is the hit's score divided by the best hit's score of the same answer. The score SHALL NOT be shown as a number. An answer with no hits SHALL show a text that no note matches, or, when the cutoff dropped candidates, that no note matches closely enough.

#### Scenario: Hits with score bars
- **GIVEN** a search answers three hits with the scores 0.8, 0.4 and 0.2
- **THEN** their bars are full, half and a quarter long, and no score is shown as a number

#### Scenario: No hits
- **WHEN** a search answers no hits and no `cut` above 0
- **THEN** the panel shows a text that no note matches

### Requirement: A hit opens at its section
A click or Enter on a search hit SHALL open the note at the first line of the section, as the "Search notes" dialog does; Mod-click or Mod-Enter SHALL open it in a new tab.

#### Scenario: Opening a hit
- **WHEN** the user clicks a hit whose section starts at line 12
- **THEN** the note opens at line 12

#### Scenario: In a new tab
- **WHEN** the user Mod-clicks a hit
- **THEN** the note opens in a new tab at the section

### Requirement: A line flags keyword-only and partial answers
A line above the hits SHALL say that only keyword search is available when the answer's mode is `keyword`, and that some notes are not indexed yet when the answer is partial; otherwise it SHALL be hidden.

#### Scenario: Keyword only
- **GIVEN** the embedding model is not on this device
- **WHEN** a search answers with mode `keyword`
- **THEN** a line above the hits says that only keyword search is available

### Requirement: The status line shows what the index is doing
The panel SHALL show a status line at its bottom from `api.v1.status()`, saying: for `starting` and any unknown state, that the index is starting; for `indexing`, that it is indexing, with notes done and total when given; for `ready`, the number of notes and sections; for `error`, that the index failed and the log has the details. When `semantic` is false after the start, it SHALL add that only keyword search is available.

#### Scenario: Ready
- **GIVEN** the index is ready with 120 notes and 860 sections and search by meaning works
- **THEN** the status line says the index is ready with 120 notes and 860 sections

#### Scenario: Keyword only after the start
- **GIVEN** the index is ready with 120 notes and 860 sections and the model is not on this device
- **THEN** the status line says the index is ready with 120 notes and 860 sections, and that only keyword search is available

### Requirement: The status line follows changes while the panel is open
The panel SHALL update the status line on every status change reported through `onStatusChange` while it is open, and SHALL stop listening when it closes.

#### Scenario: Progress while indexing
- **GIVEN** the panel is open
- **WHEN** the status changes to `indexing` with 40 of 120 notes done
- **THEN** the status line says it is indexing, 40 of 120 notes, without the panel being reopened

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
The panel SHALL turn a failed call into text only by the error's `code`, checked with `isLatentError`: `not-ready` shows a text that the index is starting and to try again in a moment; `invalid-argument` follows the refused-filter requirement; `aborted` shows nothing; every other code shows a text that the search failed and the log has the details. A failed name lookup SHALL hide the name group without a text.

#### Scenario: Not ready
- **WHEN** a search is refused with the code `not-ready`
- **THEN** the panel shows, in place of the hits, a text that the index is starting and to try again in a moment

#### Scenario: An unexpected failure
- **WHEN** a search fails with the code `internal`
- **THEN** the panel shows a text that the search failed and the log has the details

### Requirement: The panel logs unexpected failures only
The panel SHALL log under the source `query-view`, and only one warn line per failed API call whose code is not `aborted`, `not-ready` or `invalid-argument`, with the call's name (`call`) and the error's code (`code`) as details. No log line of the panel SHALL carry a query, a filter value, a property name, a scope name, a path, a title, an alias or a snippet, at any level.

#### Scenario: An internal failure
- **WHEN** a search fails with the code `internal`
- **THEN** one warn line with the source `query-view`, the call `search` and the code `internal` is logged, and it holds no query, filter value or path

#### Scenario: An aborted call
- **WHEN** a search is stopped because the user typed on
- **THEN** the panel logs nothing

### Requirement: An answer the cutoff emptied offers weaker matches
When a search answers no hits and `cut` above 0, the panel SHALL show "No notes match closely enough." and a button "Show weaker matches". The button SHALL repeat the same search (query, chips, scope) once with `relevance: 'all'` and show its answer in place of the empty one. Any other empty answer SHALL show "No matching notes." without the button. The next search for any reason SHALL go back to the user's "Result cutoff"; the panel SHALL NOT keep the weaker search in its view state.

#### Scenario: An off-topic query
- **GIVEN** "Result cutoff" at `Normal`
- **WHEN** the user types `what is the capital of Australia` and the search answers no hits with `cut` 12
- **THEN** the panel shows "No notes match closely enough." and the button "Show weaker matches"

#### Scenario: The user asks for weaker matches
- **GIVEN** the panel shows "No notes match closely enough." for a query
- **WHEN** the user presses "Show weaker matches"
- **THEN** the panel searches once more for the same query, chips and scope with `relevance: 'all'`, and shows those hits

#### Scenario: A new query goes back to the setting
- **GIVEN** the panel shows the weaker matches of a query
- **WHEN** the user changes the query or a chip
- **THEN** the next search names no `relevance`

#### Scenario: Nothing was cut
- **WHEN** a search answers no hits and `cut` 0, or no `cut`
- **THEN** the panel shows "No matching notes." and no button

#### Scenario: The button by keyboard
- **GIVEN** the panel shows the button "Show weaker matches"
- **WHEN** the user moves the focus to it with Tab and presses Enter
- **THEN** the weaker search runs, and a screen reader names the button "Show weaker matches"

### Requirement: A weak hit has a muted score bar
A search hit whose `match` is `weak` SHALL show its score bar muted, with the same length rule as any hit and no added text or number. A hit with any other `match`, or without one, SHALL look as before.

#### Scenario: A weak and a strong hit
- **GIVEN** a search answers two hits, the second with `match` `weak`
- **THEN** the second hit's bar is muted and the first's is not, and neither shows a number or the word "weak"
