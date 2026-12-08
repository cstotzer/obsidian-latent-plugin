# retrieval Specification

## Purpose

Answers queries over Latent's index of the vault: it finds sections and notes by meaning and by keywords, fuses both rankings, applies filters, and returns hits that carry only paths, headings, line hints, snippets and scores, on desktop and on mobile.

## ADDED Requirements

### Requirement: Search combines meaning and keywords
By default a search SHALL rank the sections in the index both by meaning (the query embedded on the device and compared with the sections' vectors) and by keywords, and SHALL return one list fused from both rankings, so a section found by only one of them can be returned and a section found by both ranks higher. The response SHALL name the mode that ran (`hybrid`, `semantic` or `keyword`).

#### Scenario: An exact code found by keyword
- **GIVEN** an index of English and German notes where only `Notes/Tickets.md` contains the code `DQ-4711`, and the model is on the device
- **WHEN** a search for `DQ-4711` runs in the default mode
- **THEN** a section of `Notes/Tickets.md` is the first hit, and the response's mode is `hybrid`

#### Scenario: A paraphrase found by meaning
- **GIVEN** a German note `Latent DE/Datenqualität.md` about checking data for errors, which contains none of the words `verify`, `correct` or `records`
- **WHEN** a search for `how do I verify that records are correct` runs in the default mode
- **THEN** a section of `Latent DE/Datenqualität.md` is among the hits

#### Scenario: Found by both ranks first
- **GIVEN** one section that contains the query's words and is close in meaning, and another that only contains the words
- **WHEN** a search runs in the default mode
- **THEN** the first section ranks above the second

### Requirement: A search can use one ranking only
A caller SHALL be able to ask for the mode `semantic` (meaning only) or `keyword` (keywords only) instead of the default `hybrid`. A `keyword` search SHALL NOT load or use the embedding model.

#### Scenario: Keyword only
- **GIVEN** the model is on the device and not loaded
- **WHEN** a search runs with mode `keyword`
- **THEN** the hits come from the keyword ranking only, the response's mode is `keyword`, and the model is still not loaded

#### Scenario: Semantic only
- **WHEN** a search runs with mode `semantic`
- **THEN** the hits come from the meaning ranking only, and the response's mode is `semantic`

### Requirement: Search works without the model
When the model is not on the device or cannot be loaded, the index holds no vectors, or the saved index is still loading, a search in the default mode SHALL answer by keywords alone and report the mode `keyword`, on desktop and mobile, also with "Index on this device" off. A `semantic` search SHALL then end with `not-ready`, or `backend-failed` if the model cannot be loaded. A failed load SHALL NOT be retried until the model files change or Obsidian restarts.

#### Scenario: A phone without the model
- **GIVEN** a phone with "Index on this device" off and no embedding model
- **WHEN** a search for `Lakehouse` runs in the default mode
- **THEN** it returns the sections that contain `Lakehouse`, and the response's mode is `keyword`

#### Scenario: Semantic asked without the model
- **GIVEN** the embedding model is not on the device
- **WHEN** a search runs with mode `semantic`
- **THEN** it is refused with the code `not-ready`, and nothing is downloaded

#### Scenario: The stored model cannot be loaded
- **GIVEN** the stored model cannot be loaded
- **WHEN** two searches run in the default mode
- **THEN** both answer by keyword with the mode `keyword`, and the model is tried once

### Requirement: Keyword matching ignores case and accents and tolerates small typos
Keyword matching SHALL ignore letter case, SHALL treat a letter with an accent or umlaut as the letter without it (`é` matches `e`, `ä` matches `a`, `ß` matches `ss`), SHALL split words at spaces, punctuation and symbols in any script, SHALL match the last query word of three or more letters as a prefix, and SHALL match a query word of five or more letters to a word one edit away. Words SHALL NOT be reduced to a stem.

#### Scenario: Accents
- **GIVEN** a section containing `Qualitätsprüfung`
- **WHEN** a keyword search for `qualitatsprufung` runs
- **THEN** that section is a hit

#### Scenario: Prefix of the last word
- **GIVEN** a section containing `Datenplattform`
- **WHEN** a keyword search for `daten` runs
- **THEN** that section is a hit

#### Scenario: A typo
- **GIVEN** a section containing `Lakehouse`
- **WHEN** a keyword search for `Lakehuose architecture` runs
- **THEN** that section is a hit

#### Scenario: A short word is matched exactly
- **GIVEN** a section containing `data` and no word `dta`
- **WHEN** a keyword search for `dta tables` runs
- **THEN** `data` does not count as a match of `dta`

### Requirement: Keyword matches in titles, aliases, headings and tags weigh more
In the keyword ranking a match in the note's title or aliases SHALL weigh three times a match in the section's text, and a match in the section's heading path or the note's tags twice. The values of properties listed in "Indexed properties" SHALL be keyword-searchable like the text, and no other property SHALL be.

#### Scenario: A title match first
- **GIVEN** a note titled `Lakehouse` and another note that mentions `lakehouse` once in its text
- **WHEN** a keyword search for `lakehouse` runs
- **THEN** a section of the note titled `Lakehouse` ranks first

#### Scenario: A property not allowed
- **GIVEN** "Indexed properties" is `summary` and a note has the property `owner: Anneliese`
- **WHEN** a keyword search for `Anneliese` runs
- **THEN** that note is not a hit because of its `owner` property

### Requirement: A long section is one hit
A section stored as several parts SHALL appear as at most one hit, ranked by its best part, with the section's heading path and the line range of the whole section.

#### Scenario: Two parts match
- **GIVEN** a section stored as three parts, two of which are close to the query
- **WHEN** a search runs
- **THEN** the section appears once among the hits

### Requirement: Search can return notes instead of sections
A caller SHALL be able to ask for the level `note` instead of the default `section`. At the level `note` each note SHALL appear at most once, ranked by its best section, and its hit SHALL carry no heading path and no line range.

#### Scenario: Three sections of one note match
- **GIVEN** a note with three sections that match the query
- **WHEN** a search runs with level `note`
- **THEN** the note appears once, with no heading path, no line range and a snippet from its best section

### Requirement: A search returns at most the asked number of hits
A search SHALL return at most `limit` hits, best first. `limit` SHALL default to 10 and SHALL be a whole number from 1 to 100.

#### Scenario: Default limit
- **GIVEN** 40 sections match the query
- **WHEN** a search runs without `limit`
- **THEN** it returns 10 hits

### Requirement: Scores rank within one response
Each hit SHALL carry a score between 0 and 1 that orders the hits of that response, higher first. A score SHALL NOT be comparable across responses, and no threshold SHALL be promised. The order of hits with equal scores is not specified.

#### Scenario: Scores in a response
- **WHEN** a search returns five hits
- **THEN** each score is between 0 and 1, and the scores do not rise from one hit to the next

### Requirement: Filters apply before ranking
A search SHALL accept a filter (`where`) and SHALL return only hits from notes that match it. The filter SHALL be applied before the hits are ranked and cut to `limit`, so `limit` counts only matching hits.

#### Scenario: A filter and a limit
- **GIVEN** 30 notes match the query, 5 of them tagged `#project`
- **WHEN** a search runs with `limit` 3 and the filter tag `project`
- **THEN** it returns 3 hits, all from notes tagged `#project`

### Requirement: Filters by tag, folder, property and modification time
A filter SHALL be one of: `tag` (a note with the tag or a nested tag under it, case-insensitive), `folder` (a note in the folder or a folder under it), `property` with `exists`, `eq`, `ne`, `contains`, `lt`, `lte`, `gt` or `gte`, `modified` with `after` and/or `before`, or `all`, `any` or `not` over filters. A value that does not fit the property's value SHALL NOT match, without an error.

#### Scenario: A nested tag
- **GIVEN** notes tagged `#project` and `#project/alpha`, and one tagged `#projects`
- **WHEN** a search runs with the filter tag `project`
- **THEN** hits come from the first two notes only

#### Scenario: Comparisons by the value's type
- **GIVEN** "Returnable properties" is `priority, due`, and notes with `priority: 2`, `priority: 5`, `priority: high` and `due: 2026-12-01`
- **WHEN** a search runs with the filter `priority` `gt` 3, then with `due` `lt` `2026-12-31`
- **THEN** the first returns only the note with `priority: 5`, the second only the note with that `due`

#### Scenario: Combined filters
- **WHEN** a search runs with the filter `all` of folder `Projekte` and `not` tag `archived`
- **THEN** every hit is in `Projekte/` or below and none is tagged `#archived`

#### Scenario: Modified after a date
- **WHEN** a search runs with the filter `modified` `after` `2026-12-01T00:00:00Z`
- **THEN** every hit is from a note last modified after that time

### Requirement: A property filter needs a returnable property
A filter that names a property not listed in "Returnable properties" (case-insensitive) SHALL be refused with the code `invalid-argument`, wherever it stands in the filter, so a caller cannot learn a private property's values from which notes match.

#### Scenario: A private property
- **GIVEN** "Returnable properties" is `status` and notes have the property `salary`
- **WHEN** a search runs with the filter `not` of `salary` `gt` 100000
- **THEN** it is refused with the code `invalid-argument`, and no hit is returned

### Requirement: An invalid request is refused
A search SHALL be refused with the code `invalid-argument` when the query is empty or only spaces, longer than 1,000 characters, or when `limit`, `level`, `mode` or the filter is not one the requirements allow, including an unknown filter kind, an object with two kinds, or a date that cannot be read. A request SHALL never be answered as if the part it does not understand were absent.

#### Scenario: An unknown filter kind
- **WHEN** a search runs with the filter `{ "author": "anna" }`
- **THEN** it is refused with the code `invalid-argument`

#### Scenario: Limit out of range
- **WHEN** a search runs with `limit` 500
- **THEN** it is refused with the code `invalid-argument`

### Requirement: Excluded or undecided notes are never returned
Before a hit is returned, Latent SHALL ask the index scope again about its note; a note that is out of scope, or whose scope is not decided yet, SHALL NOT be returned and SHALL NOT be read for a snippet, also when its sections are still in the index.

#### Scenario: A rule saved after indexing
- **GIVEN** `Privat/a.md` is in the index and matches the query
- **WHEN** the user saves the exclude rule `folder: Privat` and a search runs before the index has removed the note
- **THEN** no hit comes from `Privat/a.md`, and it is not read

#### Scenario: A note kept while its scope is undecided
- **GIVEN** an exclude rule `tag: #hr` and a stored note whose metadata Obsidian has not read yet
- **WHEN** a search whose query matches that note runs
- **THEN** no hit comes from it

### Requirement: Results never carry internals
A hit SHALL carry only the note's vault path, its title, the section's heading path (with the position of a heading among same-named siblings when it is not the first), a line range as a hint, a snippet and a score. It SHALL NOT carry chunk or part numbers, vectors, document ids, storage keys, the model's name or any other detail of how the index is built. Property values SHALL NOT be returned.

#### Scenario: The fields of a hit
- **WHEN** a search returns a hit
- **THEN** the hit has no fields other than path, title, heading path with positions, line range, snippet and score

### Requirement: Each hit carries a snippet from the current note
Each hit SHALL carry a snippet of about 200 characters read from the note as it is now: from the section found by its heading path, around the first query word it contains, else from the section's start, with comments and embeds removed and links shown as their text.

#### Scenario: A snippet around the match
- **GIVEN** a long section that contains `DQ-4711` near its end
- **WHEN** a keyword search for `DQ-4711` returns it
- **THEN** its snippet contains `DQ-4711`

### Requirement: A hit points at the note as it is now
A hit's line range SHALL be the section's lines in the current note. When the section is no longer in the note, the snippet SHALL come from the note's start and the line range SHALL be the one indexed. A hit whose note is gone SHALL be left out.

#### Scenario: A heading renamed since indexing
- **GIVEN** a section indexed under `## Alt`, whose heading was renamed to `## Neu` since, with "Index on this device" off
- **WHEN** a semantic search returns it
- **THEN** its snippet comes from the note's start

#### Scenario: Lines moved since indexing
- **GIVEN** a section indexed at line 12, and a line added above it since, with "Index on this device" off
- **WHEN** a search returns it
- **THEN** its line range starts at line 13

### Requirement: An incomplete answer is flagged as partial
A response SHALL say `partial: true` when a note in scope may be missing from a ranking that ran: the keyword index has not read every note in scope yet, or the meaning ranking ran while notes in scope are not in the saved index. Otherwise it SHALL say `partial: false`.

#### Scenario: While the keyword index is built
- **GIVEN** Obsidian has just started and the keyword index has read 40 of 219 notes in scope
- **WHEN** a keyword search runs
- **THEN** it answers from those 40 notes with `partial: true`

#### Scenario: A complete index
- **GIVEN** every note in scope is in the keyword index and in the saved index
- **WHEN** a search runs in the default mode
- **THEN** it answers with `partial: false`

### Requirement: A search before the index has started is not ready
A search that runs before Latent has started its index after Obsidian's layout is ready SHALL be refused with the code `not-ready`. From then on a search SHALL answer, flagged `partial` while incomplete.

#### Scenario: Right after start
- **GIVEN** Obsidian's layout is not ready yet
- **WHEN** a search runs
- **THEN** it is refused with the code `not-ready`

### Requirement: The model loads on the first query by meaning
When the model is on the device but not loaded, the first search whose mode needs the meaning ranking SHALL load it in the background worker; later searches SHALL use it without loading it again. Starting Latent SHALL NOT load the model for search.

#### Scenario: First and second query
- **GIVEN** the model is on the device, and no run has loaded it since Obsidian started
- **WHEN** two searches run in the default mode, one after the other
- **THEN** the model is loaded once, during the first search

### Requirement: A search can be stopped
A caller SHALL be able to stop a running search with an abort signal. A stopped search SHALL end with the code `aborted` and return no hits.

#### Scenario: Aborted while the query is embedded
- **WHEN** the caller aborts a search while its query is being embedded
- **THEN** the search ends with the code `aborted`

### Requirement: A failed search has a stable code
A search with the mode `semantic` that cannot be answered because the model cannot be loaded or the query cannot be embedded SHALL end with the code `backend-failed`; a search in the default mode SHALL answer by keyword instead. An unexpected error SHALL end with `internal`. Every refusal and failure SHALL carry one of the codes `not-ready`, `invalid-argument`, `aborted`, `backend-failed` or `internal`, and a message.

#### Scenario: The model cannot load
- **GIVEN** the stored model cannot be loaded
- **WHEN** a search runs with mode `semantic`
- **THEN** it ends with the code `backend-failed`

### Requirement: The search modal finds and opens notes
The command "Search notes" SHALL open a search modal on desktop and on mobile. As the user types, it SHALL show the hits of a default search with their title, heading path and snippet, and SHALL say when only keyword search ran and when the answer is partial. Choosing a hit with Enter or a click SHALL open its note at the section.

#### Scenario: Search and open
- **GIVEN** an index of the dev vault
- **WHEN** the user runs "Search notes", types `datenqualität prüfen` and presses Enter on the first hit
- **THEN** its note opens with the section's heading in view

#### Scenario: Keyword only in the modal
- **GIVEN** the embedding model is not on the device
- **WHEN** the user searches in the modal
- **THEN** the hits are shown, and the modal says that only keyword search ran

### Requirement: Search logs counts and times
Latent SHALL log with the source `retrieval`: at info, when the keyword index has read every note in scope for the first time after a start (notes, sections, duration); at debug, each search (mode asked and run, level, limit, filter kinds, hits per ranking and fused, partial, the duration of each stage); at warn, each failed search with its code.

#### Scenario: A search at level debug
- **GIVEN** the log level is debug
- **WHEN** a search runs in the default mode
- **THEN** the log has one debug line from `retrieval` with the modes, the hit counts and the durations

#### Scenario: The keyword index at level info
- **GIVEN** the log level is info
- **WHEN** Obsidian starts and the keyword index has read every note in scope
- **THEN** the log has one info line from `retrieval` with the notes, the sections and the duration

### Requirement: Search logs never carry the query
No log line of search SHALL hold the query text, a snippet, a note's text, a heading, a filter's value or a note path, at any level.

#### Scenario: A query at level debug
- **GIVEN** the log level is debug
- **WHEN** a search for `Gehaltsverhandlung Anneliese` with the filter folder `Privat` runs and fails
- **THEN** no log line contains `Gehaltsverhandlung`, `Anneliese`, `Privat` or any path
