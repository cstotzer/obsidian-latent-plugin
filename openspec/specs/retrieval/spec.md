# retrieval Specification

## Purpose

Answers queries over Latent's index of the vault: it finds sections and notes by meaning and by keywords, fuses both rankings, applies filters, and returns hits that carry only paths, headings, line hints, snippets and scores, on desktop and on mobile.

## Requirements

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
Before a hit of a search or a related call is returned, Latent SHALL ask the index scope again about its note; a note that is out of scope, or whose scope is not decided yet, SHALL NOT be returned and SHALL NOT be read for a snippet, also when its sections are still in the index.

#### Scenario: A rule saved after indexing
- **GIVEN** `Privat/a.md` is in the index and matches the query
- **WHEN** the user saves the exclude rule `folder: Privat` and a search runs before the index has removed the note
- **THEN** no hit comes from `Privat/a.md`, and it is not read

#### Scenario: A note kept while its scope is undecided
- **GIVEN** an exclude rule `tag: #hr` and a stored note whose metadata Obsidian has not read yet
- **WHEN** a search whose query matches that note runs
- **THEN** no hit comes from it

#### Scenario: A related hit excluded after indexing
- **GIVEN** `Privat/b.md` is in the index and close in meaning to the target note
- **WHEN** the user saves the exclude rule `folder: Privat` and a related call runs before the index has removed the note
- **THEN** no hit comes from `Privat/b.md`, and it is not read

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
The command "Search notes" SHALL open a search modal on desktop and on mobile. As the user types, it SHALL show the hits of a default search with their title, heading path and snippet, and SHALL say when only keyword search ran and when the answer is partial. When the cutoff left no hit, it SHALL say that no notes match closely enough. Choosing a hit with Enter or a click SHALL open its note at the section.

#### Scenario: Search and open
- **GIVEN** an index of the dev vault
- **WHEN** the user runs "Search notes", types `datenqualität prüfen` and presses Enter on the first hit
- **THEN** its note opens with the section's heading in view

#### Scenario: Keyword only in the modal
- **GIVEN** the embedding model is not on the device
- **WHEN** the user searches in the modal
- **THEN** the hits are shown, and the modal says that only keyword search ran

#### Scenario: Nothing close enough in the modal
- **GIVEN** an index of the dev vault and "Result cutoff" at `Normal`
- **WHEN** the user types `what is the capital of Australia`
- **THEN** the modal shows no hit and says that no notes match closely enough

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

### Requirement: Search logs never carry the query
No log line of search SHALL hold the query text, a snippet, a note's text, a heading, a filter's value or a note path, at any level.

#### Scenario: A query at level debug
- **GIVEN** the log level is debug
- **WHEN** a search for `Gehaltsverhandlung Anneliese` with the filter folder `Privat` runs and fails
- **THEN** no log line contains `Gehaltsverhandlung`, `Anneliese`, `Privat` or any path

### Requirement: Related notes are found by meaning
Latent SHALL answer a related call for a target that is a note (its vault path), a section (a locator with a heading path) or free text by ranking the indexed sections by meaning alone, whether or not they link to the target. No keyword ranking SHALL take part, and the response's mode SHALL be `semantic`.

#### Scenario: An unlinked note in the other language
- **GIVEN** an index of English and German notes where `Notes/Data quality.md` is about checking data for errors, `Latent DE/Datenqualität.md` is about the same subject, and neither links to the other
- **WHEN** a related call runs for the note `Notes/Data quality.md`
- **THEN** `Latent DE/Datenqualität.md` is among the hits, and the response's mode is `semantic`

#### Scenario: Related to a draft
- **GIVEN** the model is on the device
- **WHEN** a related call runs for the text `How do we test that records are complete before loading them?`
- **THEN** the hits are the sections closest in meaning to that text, best first

### Requirement: A related target is compared as a whole
A note target SHALL be compared by the average of all its stored section vectors, each stored part counting once; a section target by the average of its stored parts; a free-text target by the text embedded on the device.

#### Scenario: A note with two subjects
- **GIVEN** a note with one section about lakehouses and one about data quality
- **WHEN** a related call runs for that note
- **THEN** notes about either subject can be among the hits

### Requirement: Related leaves out the source
A related call for a note SHALL return no hit from that note. A related call for a section SHALL return no hit for that section; other sections of the same note MAY be returned. Linked notes SHALL be neither hidden nor ranked higher for being linked.

#### Scenario: A note target
- **WHEN** a related call runs for the note `Notes/Lakehouse.md` at level `section`
- **THEN** no hit has the path `Notes/Lakehouse.md`

#### Scenario: A section target
- **GIVEN** a note with the sections `## Setup` and `## Operations` about related subjects
- **WHEN** a related call runs for the section `## Setup` of that note at level `section`
- **THEN** no hit is the section `## Setup` of that note, and the section `## Operations` may be a hit

### Requirement: Related returns notes by default
A related call SHALL accept `limit` (a whole number from 1 to 100, default 10) and `level` (`note` or `section`, default `note`). At level `note` each note SHALL appear at most once and its hit SHALL carry no heading path and no line range.

#### Scenario: Default level and limit
- **GIVEN** 30 notes are close in meaning to the target note
- **WHEN** a related call runs without `level` and `limit`
- **THEN** it returns 10 hits, each a different note, with no heading path and no line range

### Requirement: Related filters and hits work as in a search
A related call SHALL accept a filter (`where`) and an abort signal with the meaning and validation of a search: the filter applies before ranking and a property filter needs a returnable property. Scores SHALL rank within one response between 0 and 1, a long section SHALL be at most one hit, and each hit SHALL carry the fields of a search hit and no others, with a snippet from the start of its section in the current note.

#### Scenario: A private property in the filter
- **GIVEN** "Returnable properties" is `status`
- **WHEN** a related call runs with the filter `salary` `exists`
- **THEN** it is refused with the code `invalid-argument`

#### Scenario: A tag filter and a limit
- **GIVEN** 20 notes are close in meaning to the target, 4 of them tagged `#project`
- **WHEN** a related call runs with `limit` 3 and the filter tag `project`
- **THEN** it returns 3 hits, all from notes tagged `#project`

### Requirement: Related needs stored vectors, not the model, for a note or section
A related call for a note or a section SHALL rank against vectors already stored on the device and SHALL NOT load or use the embedding model, also when "Index on this device" is off or the model is not on the device.

#### Scenario: Indexing switched off with vectors kept
- **GIVEN** "Index on this device" is off, the index built earlier is kept, and the model is not loaded
- **WHEN** a related call runs for an indexed note
- **THEN** it returns related notes, and the model is still not loaded

### Requirement: Related for free text needs the model
A related call for free text SHALL load the model on its first use, as a search by meaning does. It SHALL be refused with `not-ready` and the reason `model-missing` when the model is not on the device, and SHALL end with `backend-failed` when the model cannot be loaded or the text cannot be embedded.

#### Scenario: Free text without the model
- **GIVEN** the embedding model is not on the device
- **WHEN** a related call runs for free text
- **THEN** it is refused with the code `not-ready` and the reason `model-missing`, and nothing is downloaded

### Requirement: Related says why it is not ready
A related call SHALL be refused with `not-ready` before Latent has started its index after Obsidian's layout is ready (reason `starting`), while the saved index is still loading (`loading`), and when the device holds no vectors (`no-vectors`). Every `not-ready` refusal of a related call SHALL carry one of the reasons `starting`, `loading`, `no-vectors`, `source-not-indexed` or `model-missing`.

#### Scenario: A phone with no vectors
- **GIVEN** a phone with "Index on this device" off and no stored vectors
- **WHEN** a related call runs for a note
- **THEN** it is refused with the code `not-ready` and the reason `no-vectors`

### Requirement: A related target that is not indexed yet
A related call for a note or section in scope whose stored vectors were made from an older state of the file SHALL answer from those vectors with `partial: true`. A call for a note in scope with no stored vectors SHALL be refused with `not-ready` and the reason `source-not-indexed`, and nothing SHALL be embedded for it at query time.

#### Scenario: The source changed since indexing
- **GIVEN** `Notes/Lakehouse.md` was edited after it was indexed, and "Index on this device" is off
- **WHEN** a related call runs for that note
- **THEN** it returns hits ranked by its stored vectors, with `partial: true`

#### Scenario: A new note
- **GIVEN** a note created a moment ago that the index does not hold yet
- **WHEN** a related call runs for it
- **THEN** it is refused with the code `not-ready` and the reason `source-not-indexed`, and the model is not loaded

### Requirement: A related answer missing notes is partial
A related response SHALL say `partial: true` when its source's stored vectors are older than the file or when notes in scope are not in the saved index, and `partial: false` otherwise.

#### Scenario: Notes not indexed yet
- **GIVEN** 5 notes in scope are not in the saved index
- **WHEN** a related call runs for an indexed note
- **THEN** it answers with `partial: true`

### Requirement: A related target that does not exist is not found
A related call for a path in scope (not out of scope or undecided) that is not a Markdown note in the vault, or for a section whose heading path is not among the stored sections of its note, SHALL end with `not-found`.

#### Scenario: An unknown heading
- **WHEN** a related call runs for the section `## Does not exist` of an indexed note
- **THEN** it ends with the code `not-found`

### Requirement: An excluded target is never used
Before anything else of its target is looked at, a related call for a note or section SHALL ask the index scope about the target's note; a note that is out of scope, or whose scope is not decided yet, SHALL end the call with `excluded`, also when its sections are still stored and also when no note exists at that path, and SHALL NOT be read nor its vectors used.

#### Scenario: A note excluded after indexing
- **GIVEN** `Privat/a.md` is in the index
- **WHEN** the user saves the exclude rule `folder: Privat` and a related call runs for `Privat/a.md` before the index has removed it
- **THEN** it ends with the code `excluded`

#### Scenario: A missing note under an excluded folder
- **GIVEN** the exclude rule `folder: Privat` and no note `Privat/neu.md`
- **WHEN** a related call runs for `Privat/neu.md`
- **THEN** it ends with the code `excluded`

### Requirement: A section is read as it is now
A section read SHALL find the section in the current note by its heading texts and the positions of headings among same-named siblings, never by its lines. It SHALL return the heading line with everything under it, up to the next heading with as many `#` or fewer, or to the note's end. A locator with no heading path SHALL return the note's whole body; an empty heading path SHALL return the text before the first heading.

#### Scenario: A heading with sub-headings
- **GIVEN** a note with `## Setup`, under it `### Install` and `### Configure`, then `## Operations`
- **WHEN** the section `## Setup` is read
- **THEN** the text starts with the line `## Setup`, holds `### Install` and `### Configure` with their text, and ends before `## Operations`

#### Scenario: A duplicate heading
- **GIVEN** a note with two sibling headings `## Notes`
- **WHEN** the second `## Notes` is read
- **THEN** the text is the one under the second heading

### Requirement: A section read returns the Markdown without frontmatter and comments
The text of a section read SHALL be the Markdown as written in the note, without the frontmatter and without comments (`%%…%%` and `<!--…-->`); embeds, links and code SHALL stay as written, and line endings SHALL be `\n`. The result SHALL carry the locator with the current line range of the returned text.

#### Scenario: Frontmatter and comments
- **GIVEN** a note with frontmatter, no heading, a `%% private remark %%` and an embed `![[diagram.png]]`
- **WHEN** it is read with a locator that has no heading path
- **THEN** the text holds neither the frontmatter nor `private remark`, and holds `![[diagram.png]]`

### Requirement: A section read needs no model
A section read SHALL NOT need the embedding model or stored vectors, and SHALL work on desktop and mobile and while the index is being built.

#### Scenario: No model on the device
- **GIVEN** a phone with no embedding model and no stored vectors
- **WHEN** a section is read
- **THEN** its text is returned

### Requirement: A long section read is cut and says so
A section read SHALL accept `maxChars`, a whole number from 1 to 100,000, default 20,000. A longer text SHALL be cut at the end of the last whole line that fits (a single longer first line at `maxChars` characters), and the result SHALL say `truncated: true`; otherwise `truncated` SHALL be absent. The locator's line range SHALL stay the range of the whole section.

#### Scenario: A small maxChars
- **GIVEN** a section of 5,000 characters over 60 lines
- **WHEN** it is read with `maxChars` 1,000
- **THEN** the text has at most 1,000 characters, ends at a line's end, and the result says `truncated: true`

### Requirement: A section read reports when its lines moved
A section read SHALL say `stale: true` when the locator it was given has a line range that equals neither the lines the section has as the index splits it, up to the next heading of any level, nor those of the returned text.

#### Scenario: A line added above
- **GIVEN** a search hit for a section at lines 12 to 20, and a line added above it since
- **WHEN** that hit's locator is read
- **THEN** the text is the section's, `stale` is true, and the returned locator's lines start at 13

#### Scenario: Nothing changed
- **GIVEN** a search hit for a section, and no edit since
- **WHEN** that hit's locator is read
- **THEN** `stale` is false

### Requirement: A section read reports when it changed since indexing
When the keyword index holds the note, a section read SHALL also say `stale: true` when the lines the keyword index holds for the section differ from its current lines as the index splits it, counting a section present on one side only as changed. When the keyword index does not hold the note yet, only the locator's line range SHALL count, and without one `stale` SHALL be false.

#### Scenario: Read while the keyword index has an older copy
- **GIVEN** the keyword index read a note before a line was added above a section, and has not read it again
- **WHEN** that section is read with a locator that has no line range
- **THEN** `stale` is true

### Requirement: A missing section is not found
A section read for a heading path that is not in the current note, or an empty heading path in a note with no text before its first heading, SHALL end with `not-found`; no other section SHALL be returned in its place. A section read for a path in scope (not out of scope or undecided) that is not a Markdown note in the vault SHALL end with `not-found`.

#### Scenario: A renamed heading
- **GIVEN** a locator for `## Alt`, whose heading was renamed to `## Neu` since
- **WHEN** it is read
- **THEN** it ends with the code `not-found`

### Requirement: An excluded note is never read
A section read SHALL ask the index scope about the note before it reads it and again after; a note that is out of scope, or whose scope is not decided yet, SHALL end the read with `excluded`, never with `not-found`, a text or an outline, whether or not the heading path is in the note, whether or not `outline` was asked, and also when no note exists at that path.

#### Scenario: Probing an excluded note
- **GIVEN** the exclude rule `folder: Privat` and a note `Privat/a.md` with the heading `## Gehalt`
- **WHEN** the sections `## Gehalt` and `## Does not exist` of `Privat/a.md` are read
- **THEN** both end with the code `excluded`, and the note is not read

#### Scenario: Asking for the outline of an excluded note
- **GIVEN** the exclude rule `folder: Privat` and a note `Privat/a.md`
- **WHEN** `Privat/a.md` is read with `outline: true`
- **THEN** it ends with the code `excluded`, and no heading of the note is returned

### Requirement: Related and section reads have stable codes
Every refusal and failure of a related call or a section read SHALL carry one of the codes `not-ready`, `invalid-argument`, `aborted`, `backend-failed`, `not-found`, `excluded` or `internal`, and a fixed message that never holds what the caller sent. A section read SHALL be refused with `not-ready`, reason `starting`, before Latent has started its index after Obsidian's layout is ready, and reason `loading` while Obsidian has not read the note's headings or they no longer match its text.

#### Scenario: A read right after start
- **GIVEN** Obsidian's layout is not ready yet
- **WHEN** a section is read
- **THEN** it is refused with the code `not-ready`

#### Scenario: A note Obsidian has not read yet
- **GIVEN** a note whose headings Obsidian has not parsed yet
- **WHEN** a section of it is read
- **THEN** it is refused with the code `not-ready` and the reason `loading`

### Requirement: An invalid related or read request is refused
A related call or section read SHALL be refused with `invalid-argument` when its target or locator, `limit`, `level`, filter, `maxChars` or `outline` is not one the requirements allow, including a target with more or less than one kind, free text that is empty or longer than 10,000 characters, and an `outline` that is not `true` or `false`.

#### Scenario: Two kinds of target
- **WHEN** a related call runs with the target `{ "path": "a.md", "text": "x" }`
- **THEN** it is refused with the code `invalid-argument`

#### Scenario: An outline that is not a boolean
- **WHEN** a section is read with `outline: 'yes'`
- **THEN** it is refused with the code `invalid-argument`

### Requirement: A related call can be stopped
A caller SHALL be able to stop a related call with an abort signal; it SHALL then end with `aborted` and return no hits.

#### Scenario: Aborted while the text is embedded
- **WHEN** the caller aborts a related call for free text while the text is being embedded
- **THEN** it ends with the code `aborted`

### Requirement: The related list opens related notes
The command "Show related notes" SHALL be offered while a Markdown note is the active file, on desktop and on mobile. It SHALL open a list of the notes related to the active note, each with its title, heading path when it has one and snippet, and SHALL say when the answer is partial, when the index is not ready (with its reason), when the note is excluded, and when the cutoff left no hit. Choosing a hit with Enter or a click SHALL open its note at the section.

#### Scenario: Show and open
- **GIVEN** an index of the dev vault and an English note open
- **WHEN** the user runs "Show related notes" and presses Enter on the first hit
- **THEN** that note opens, and the active note was not in the list

#### Scenario: No vectors on the device
- **GIVEN** a phone with "Index on this device" off and no stored vectors
- **WHEN** the user runs "Show related notes"
- **THEN** the list says that the index holds no vectors on this device

### Requirement: Related calls log counts and times
Latent SHALL log each related call at debug with the source `retrieval`: the target kind (`path`, `section` or `text`), level, filter kinds, whether it named a search scope, limit, candidates, hits returned and dropped, partial, whether the call loaded the model, whether free text was cut at the model's limit, and the duration of each stage.

#### Scenario: A related call at level debug
- **GIVEN** the log level is debug
- **WHEN** a related call runs for a note
- **THEN** the log has one debug line from `retrieval` with the target kind `path`, `scoped` false, the counts and the durations

### Requirement: Section reads log counts and times
Latent SHALL log each section read at debug with the source `retrieval`: stale, truncated, the length in characters, whether an outline was asked, the number of outline entries (0 when not asked) and the duration.

#### Scenario: A read at level debug
- **GIVEN** the log level is debug
- **WHEN** a section is read
- **THEN** the log has one debug line from `retrieval` with stale, truncated, the length and the duration

#### Scenario: A read with the outline at level debug
- **GIVEN** the log level is debug and a note with 4 headings
- **WHEN** it is read with `outline: true`
- **THEN** the read's debug line says `outline` true and `entries` 4, and no line holds a heading or a path

### Requirement: Related and read refusals log at debug, failures at warn
Latent SHALL log each refusal of a related call or section read at debug with its code (`not-ready` with its reason, `invalid-argument`, `aborted`, `not-found`, `excluded`), and each failure at warn with its code (`backend-failed`, `internal`).

#### Scenario: An excluded read at level info
- **GIVEN** the log level is info
- **WHEN** a section of an excluded note is read
- **THEN** no line is logged for it

### Requirement: Related and section read logs never carry paths or text
No log line of a related call or a section read SHALL hold a note path, a heading text, the target's or a query's text, a snippet, a filter's value or a note's text, at any level.

#### Scenario: Private words at level debug
- **GIVEN** the log level is debug
- **WHEN** a related call for the text `Gehaltsverhandlung Anneliese` runs, and the section `## Gehalt` of `Privat/a.md` is read and ends with `excluded`
- **THEN** no log line contains `Gehaltsverhandlung`, `Anneliese`, `Gehalt`, `Privat` or any path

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

### Requirement: A note's links come from Obsidian's link graph
A links call for a note SHALL answer the notes it links to (outgoing) and the notes that link to it (backlinks), as Obsidian's link graph holds them. Each hit SHALL carry the note's path, its title (the file name without `.md`), its link text, `mentions` (how often the source links it, or it links the source), `degree` and `hub`. A note that the source links and that links the source SHALL appear once in each direction.

#### Scenario: Outgoing links and backlinks
- **GIVEN** `Notes/Lakehouse.md` links `[[Pipeline]]` twice and `[[Plain]]` once, and `Projects/Plan.md` links `[[Lakehouse]]` once
- **WHEN** a plugin asks for the links of `Notes/Lakehouse.md`
- **THEN** the outgoing hits are `Notes/Pipeline.md` with `mentions` 2 and `Notes/Plain.md` with `mentions` 1, and the backlinks hold `Projects/Plan.md` with `mentions` 1

#### Scenario: A note linked both ways
- **GIVEN** `Notes/Lakehouse.md` links `[[Pipeline]]` and `Notes/Pipeline.md` links `[[Lakehouse]]`
- **WHEN** a plugin asks for the links of `Notes/Lakehouse.md` in both directions
- **THEN** `Notes/Pipeline.md` is one outgoing hit and one backlink

### Requirement: Only notes are neighbours
A neighbour SHALL be a Markdown note. A link that resolves to an attachment, a canvas or any other file that is not a Markdown note SHALL be left out of the hits and the totals, and SHALL NOT count as unresolved; a link to an attachment that does not exist resolves to no file and SHALL count as unresolved. A link from a note to itself SHALL be left out. An embed (`![[…]]`) SHALL count as a link.

#### Scenario: An attachment and a self-link
- **GIVEN** `Notes/Lakehouse.md` embeds `![[diagram.png]]`, links `[[Lakehouse#Operations]]`, embeds `![[Pipeline]]` and embeds `![[gone.png]]`, and no file `gone.png` exists
- **WHEN** a plugin asks for its outgoing links
- **THEN** no hit names `diagram.png`, `gone.png` or `Notes/Lakehouse.md`, `diagram.png` is not in `unresolved`, `gone.png` is in `unresolved`, and `Notes/Pipeline.md` is a hit

### Requirement: A links call answers per direction within its limit
A links call SHALL take a direction, `out`, `in` or `both` (default `both`), and a limit of 1 to 100 (default 20). Each asked direction SHALL return at most `limit` hits, and SHALL report its total: how many neighbours it has after the index scope, the call's filter and its search scope, before the limit. A direction that was not asked SHALL answer an empty list and a total of 0.

#### Scenario: More backlinks than the limit
- **GIVEN** 35 notes in scope link `Notes/Lakehouse.md`
- **WHEN** a plugin asks for its backlinks with `direction` `in` and no limit
- **THEN** it gets 20 backlinks, the backlink total 35, no outgoing hit and the outgoing total 0

#### Scenario: Outgoing only
- **WHEN** a plugin asks for the links of `Notes/Lakehouse.md` with `direction` `out` and `limit` 1
- **THEN** it gets at most one outgoing hit, the outgoing total of all its in-scope outgoing neighbours, and no backlink

### Requirement: Unresolved links are listed from the source note
A links call that asks for outgoing links SHALL list the link texts written in the source note that resolve to no file, each with how often it is written, most first and then by text, at most `limit` of them, with their total. A link text SHALL come only from a source note in scope. A call with `direction` `in` SHALL answer an empty list and a total of 0. Unresolved link texts SHALL NOT be narrowed by the call's filter or search scope, as they name no note.

#### Scenario: A missing page
- **GIVEN** `Notes/Lakehouse.md` links `[[Missing page]]` twice and `[[Other gap]]` once, and no file resolves either
- **WHEN** a plugin asks for its links
- **THEN** `unresolved` is `Missing page` with 2, then `Other gap` with 1, and their total is 2

### Requirement: Links are ordered by mentions and hubs come last
Without a query, the hits of each direction SHALL be ordered by `mentions`, most first, then by path. A hub SHALL come after every neighbour that is not a hub, in the same order among hubs.

#### Scenario: Order without a query
- **GIVEN** `Notes/Lakehouse.md` links `Notes/Pipeline.md` three times, `Notes/Plain.md` once and the hub `Index.md` five times
- **WHEN** a plugin asks for its outgoing links
- **THEN** the hits come in the order `Notes/Pipeline.md`, `Notes/Plain.md`, `Index.md`

### Requirement: A hub is a note with thirty or more neighbours
A neighbour's `degree` SHALL be the number of distinct Markdown notes in the index scope that it links to or that link to it, itself left out. It SHALL count neither excluded nor undecided notes, and SHALL NOT depend on the call's filter or search scope. `hub` SHALL be true exactly when `degree` is 30 or more. The threshold SHALL be fixed; there is no setting for it.

#### Scenario: An index note
- **GIVEN** `Index.md` links 40 notes, 12 of them in the excluded folder `Private`, and no other note links `Index.md`
- **WHEN** a plugin asks for the links of a note that `Index.md` links
- **THEN** `Index.md` is a backlink with `degree` 28 and `hub` false

#### Scenario: A hub
- **GIVEN** `Index.md` links 30 notes in scope, and no other note links `Index.md`
- **WHEN** a plugin asks for the links of one of them
- **THEN** `Index.md` is a backlink with `degree` 30 and `hub` true

### Requirement: A query only orders the links
A links call SHALL take an optional query of 1 to 1,000 characters. With a query, the neighbours of each direction SHALL be ranked as a search at note level ranks notes, restricted to those neighbours: by meaning and keywords where search by meaning can run, else by keywords. Neighbours that the ranking finds SHALL come first, in its order; then the others by `mentions`, then by path. Hubs SHALL still come last. A query SHALL NOT add or drop a neighbour or change a total.

#### Scenario: A query moves a neighbour up
- **GIVEN** the embedding model is not on this device, so the call ranks by keywords
- **AND** `Notes/Lakehouse.md` links `Notes/Plain.md` three times and `Notes/Pipeline.md` once, and only `Notes/Pipeline.md` is about pipelines
- **WHEN** a plugin asks for its outgoing links with the query `pipeline`
- **THEN** `Notes/Pipeline.md` comes first with a score, `Notes/Plain.md` follows without one, and the outgoing total is as without the query

### Requirement: A links answer says which ranking ran
With a query, the answer SHALL say which ranking ran (`hybrid` or `keyword`), and each neighbour the ranking found SHALL carry a score in (0, 1]; the others SHALL carry none. Without a query the answer SHALL carry no ranking and no score.

#### Scenario: Scores only on matches
- **GIVEN** the embedding model is not on this device, so the call ranks by keywords
- **WHEN** a plugin asks for links with a query that one neighbour matches
- **THEN** that neighbour has a score, the others have none, and the answer says `keyword`

#### Scenario: Hybrid ranking scores every neighbour with a vector
- **GIVEN** search by meaning runs on this device and every outgoing neighbour of `Notes/Lakehouse.md` but `Notes/Draft.md` has stored vectors
- **AND** the query `pipeline` matches no term of `Notes/Draft.md`
- **WHEN** a plugin asks for its outgoing links with that query
- **THEN** the answer says `hybrid`, every neighbour with stored vectors is ranked first with a score, and `Notes/Draft.md` follows by `mentions` without one

#### Scenario: A query on a device without the model
- **GIVEN** the embedding model is not on this device
- **WHEN** a plugin asks for links with a query
- **THEN** the call answers, ranked by keywords, and says `keyword`

### Requirement: Links answer without the index
A links call SHALL answer from Obsidian's link graph on every device, while the index is building, with no index on this device and without the model. A query SHALL load the model only as a default search would, and SHALL fall back to keywords where a default search would. While Obsidian has not yet read the metadata of every note, the answer SHALL be flagged partial. Before Latent has started, a links call SHALL be refused with `not-ready`, reason `starting`.

#### Scenario: While indexing
- **GIVEN** the index is still building and Obsidian has read every note
- **WHEN** a plugin asks for the links of `Notes/Lakehouse.md` without a query
- **THEN** it gets every in-scope neighbour, and the answer is not partial

#### Scenario: Right after Obsidian starts
- **GIVEN** Obsidian has not yet read the metadata of every note
- **WHEN** a plugin asks for links
- **THEN** the answer is flagged partial

### Requirement: Excluded or undecided notes never show in links
A links call for a source note that the index scope excludes or has not decided SHALL be refused with `excluded` before anything of it is read, also when no note exists at that path; any other path that is no Markdown note, or no file, SHALL be refused with `not-found`. An excluded or undecided neighbour SHALL appear in no hit, no total and no degree. Every hit SHALL be checked with the index scope again right before it is returned.

#### Scenario: An excluded source
- **GIVEN** the exclude rule `folder: Private`
- **WHEN** a plugin asks for the links of `Private/Secret.md`
- **THEN** the call rejects with `excluded`

#### Scenario: A missing note under an excluded folder
- **GIVEN** the exclude rule `folder: Private`, and no note `Private/Neu.md`
- **WHEN** a plugin asks for the links of `Private/Neu.md`
- **THEN** the call rejects with `excluded`

#### Scenario: An excluded neighbour
- **GIVEN** the exclude rule `folder: Private`, and `Notes/Lakehouse.md` links `Private/Secret.md` and is linked by it
- **WHEN** a plugin asks for the links of `Notes/Lakehouse.md`
- **THEN** no hit names `Private/Secret.md`, the totals do not count it, and no hit's `degree` counts it

#### Scenario: No such note
- **GIVEN** no tag or property rule is set and no rule covers `Notes/`
- **WHEN** a plugin asks for the links of `Notes/Nowhere.md`, or of `Notes/diagram.png`
- **THEN** the call rejects with `not-found`

### Requirement: Filters and search scopes narrow the links
A links call SHALL take the filter `where` and the search scope `scope` of a search, checked by the same rules and refused with the same `invalid-argument`s. Only neighbours that match the scope's filter and `where` both SHALL be returned and counted in the totals. A neighbour whose filter answer is not known yet SHALL be left out, as in a search. A search scope SHALL only narrow inside the index scope.

#### Scenario: Backlinks from one folder
- **GIVEN** `Notes/Lakehouse.md` has backlinks from `Projects/Plan.md` and `Notes/Pipeline.md`
- **WHEN** a plugin asks for its backlinks with `where` `{ "folder": "Projects" }`
- **THEN** it gets only `Projects/Plan.md`, and the backlink total is 1

#### Scenario: A scope over a folder
- **GIVEN** the usable search scope `Projects` with the filter `{ "folder": "Projects" }`
- **WHEN** a plugin asks for the links of `Notes/Lakehouse.md` with the scope `projects`
- **THEN** every hit lies in `Projects/`

#### Scenario: A filter on a property that is not returnable
- **GIVEN** `status` is not listed in "Returnable properties"
- **WHEN** a plugin asks for links with `where` `{ "property": "status", "op": "exists" }`
- **THEN** the call rejects with `invalid-argument`

### Requirement: An invalid links request is refused
A links call SHALL be refused with `invalid-argument` when the path is not a non-empty string, the direction is not one of `out`, `in` and `both`, the limit is not an integer from 1 to 100, the query is given but is not a string of 1 to 1,000 characters after trimming, or the filter or scope is invalid. No message SHALL hold the path, the query, a link text, a scope name or a filter value.

#### Scenario: Unknown direction
- **WHEN** a plugin asks for the links of `Notes/Lakehouse.md` with `direction` `sideways`
- **THEN** the call rejects with `invalid-argument`

#### Scenario: An empty query
- **WHEN** a plugin asks for links with the query `'  '`
- **THEN** the call rejects with `invalid-argument`

### Requirement: A links call can be stopped and fails with a stable code
A links call whose signal is aborted SHALL be refused with `aborted`. An unexpected failure SHALL answer `internal`, with a fixed message.

#### Scenario: Stopped
- **WHEN** a plugin aborts the signal it passed to a links call before the call answers
- **THEN** the call rejects with `aborted`

### Requirement: Links calls log counts and times
Latent SHALL log each links call at debug with the source `retrieval`: the counts of outgoing hits, backlinks, unresolved link texts and hubs returned, the totals, the direction, whether a query was given, whether a search scope applied, the filter kinds, the ranking that ran, partial, and the duration of each stage. A refusal SHALL be logged at debug with its code, a failure (`internal`, `backend-failed`) at warn with its code.

#### Scenario: An excluded source at level info
- **GIVEN** the log level is info
- **WHEN** a plugin asks for the links of an excluded note
- **THEN** no line is logged for it

### Requirement: Links logs never carry paths or link texts
No log line of a links call SHALL hold a path, a link text, a heading, the query, a scope name or a filter value, at any level.

#### Scenario: A links call at level debug
- **GIVEN** the log level is debug
- **AND** `Notes/Lakehouse.md` links the excluded note `Privat/Gehalt.md` and `[[Missing page]]`
- **WHEN** a plugin asks for the links of `Notes/Lakehouse.md` with the query `Gehaltsverhandlung`
- **THEN** the log has one debug line from `retrieval` with the counts, `queried` true and the durations, and no line contains `Gehalt`, `Lakehouse`, `Missing page`, `Privat` or any path

### Requirement: A note is found by its name
A find-note call SHALL match a query, as Obsidian's quick switcher matches, against three names of every Markdown note in the index scope: its title (the file name without `.md`), each of its aliases (the frontmatter `aliases`, as Obsidian reads them) and its vault path without `.md`. It SHALL return the notes with at least one matching name, each once.

#### Scenario: A typo in the title
- **GIVEN** the notes `Projects/2026/Q3 Plan.md` and `Notes/Lakehouse.md`
- **WHEN** a find-note call runs for `q3 pln`
- **THEN** the first hit is `Projects/2026/Q3 Plan.md` with the title `Q3 Plan` and `matchedOn` `title`, and `Notes/Lakehouse.md` is not a hit

#### Scenario: An alias
- **GIVEN** the note `Notes/Lakehouse.md` with the alias `Datenplattform`
- **WHEN** a find-note call runs for `datenplattform`
- **THEN** it returns `Notes/Lakehouse.md` once, with `matchedOn` `alias` and `alias` `Datenplattform`

#### Scenario: A folder name
- **GIVEN** the note `Projects/Plan.md`, whose title and aliases do not match `projects`
- **WHEN** a find-note call runs for `projects`
- **THEN** it returns `Projects/Plan.md` with `matchedOn` `path` and no `alias`

### Requirement: A found note says which name matched
Each find-note hit SHALL hold the note's path, its title, which of its names matched best (`title`, `alias` or `path`) and, only when an alias matched, that alias as written. A hit SHALL carry no score.

#### Scenario: The keys of an alias hit
- **GIVEN** the note `Notes/Lakehouse.md` with the alias `Datenplattform`
- **WHEN** a find-note call runs for `datenplattform`
- **THEN** the hit holds the path `Notes/Lakehouse.md`, the title `Lakehouse`, `matchedOn` `alias`, `alias` `Datenplattform`, and no score

### Requirement: Found notes are ordered by how well a name matches
A find-note answer SHALL be ordered by the score of each note's best name, best first. Between equal scores a title SHALL come before an alias and an alias before a path, then notes SHALL be ordered by path. Of a note's names that score equally, the title SHALL count before an alias and an alias before the path, and of several aliases the first in the frontmatter. The same vault and query SHALL give the same order.

#### Scenario: Title and alias match equally
- **GIVEN** the note `Notes/Pipeline.md` with the alias `Pipeline`
- **WHEN** a find-note call runs for `pipeline`
- **THEN** it returns `Notes/Pipeline.md` once, with `matchedOn` `title`

#### Scenario: A tie between two notes
- **GIVEN** the notes `B/Budget.md` and `A/Budget.md`
- **WHEN** a find-note call runs for `budget`
- **THEN** `A/Budget.md` comes before `B/Budget.md`

### Requirement: Aliases are searched and shown whatever the returnable properties say
A find-note call SHALL match and return aliases also when `aliases` is not in "Returnable properties", because Obsidian treats them as names of the note. No other frontmatter property SHALL be matched or returned by it.

#### Scenario: Aliases not returnable
- **GIVEN** "Returnable properties" is empty and the note `Notes/Lakehouse.md` has the alias `Datenplattform` and the property `owner: team-a`
- **WHEN** find-note calls run for `datenplattform` and for `team-a`
- **THEN** the first returns the note with `alias` `Datenplattform`, and the second does not return it

### Requirement: A find-note call returns at most the asked number of notes
A find-note call SHALL accept `limit`, a whole number from 1 to 50, default 10, and SHALL return at most that many notes, the best ones.

#### Scenario: More matches than the limit
- **GIVEN** 30 notes whose titles start with `Meeting`
- **WHEN** a find-note call runs for `meeting` with `limit` 5
- **THEN** it returns 5 notes

### Requirement: Finding a note needs no index
A find-note call SHALL NOT need the embedding model, stored vectors or the keyword index, and SHALL answer on desktop and mobile, while the index is being built, while indexing is paused and when "Index on this device" is off. A note whose metadata Obsidian has not read yet SHALL be matched on its title and path only, if the index scope lets it through.

#### Scenario: While the index builds
- **GIVEN** a phone with no embedding model, and the index is being built
- **WHEN** a find-note call runs for a note's title
- **THEN** it returns that note

### Requirement: Excluded or undecided notes are never found
A find-note call SHALL ask the index scope about every note before any of its names is matched, and again about every hit before it is returned. A note that is out of scope, or whose scope is not decided yet, SHALL appear in no hit, whatever its title, aliases or path, and SHALL NOT be counted in what the answer holds.

#### Scenario: The title of an excluded note
- **GIVEN** the exclude rule `folder: Private` and the note `Private/Secret.md` with the alias `Passwords`
- **WHEN** find-note calls run for `secret`, `passwords` and `private`
- **THEN** none returns `Private/Secret.md`

#### Scenario: Excluded between matching and returning
- **GIVEN** a find-note call that matched `Notes/a.md`, and an exclude rule for it is saved before the hit is returned
- **WHEN** the answer is returned
- **THEN** it does not hold `Notes/a.md`

### Requirement: An invalid find-note request is refused
A find-note call SHALL be refused with `invalid-argument` when the query is not a string, is empty after trimming spaces or is longer than 1,000 characters after trimming, when `limit` is not one the requirements allow, or when the options are not an object. Matching SHALL ignore case and the spaces around the query. The message SHALL NOT hold the query.

#### Scenario: An empty query
- **WHEN** a find-note call runs for `   `
- **THEN** it is refused with the code `invalid-argument`

#### Scenario: A limit too high
- **WHEN** a find-note call runs for `plan` with `limit` 51
- **THEN** it is refused with the code `invalid-argument`

### Requirement: A find-note call can be stopped and fails with a stable code
A caller SHALL be able to stop a find-note call with an abort signal; it SHALL then end with `aborted` and return no hits. A find-note call SHALL be refused with `not-ready`, reason `starting`, before Latent has started after Obsidian's layout is ready, and SHALL otherwise never answer `not-ready`. An unexpected failure SHALL end with `internal`. Every refusal and failure SHALL carry a fixed message that never holds what the caller sent.

#### Scenario: Stopped before the answer
- **WHEN** the caller aborts a find-note call before it answers
- **THEN** it ends with the code `aborted`

#### Scenario: Right after start
- **GIVEN** Obsidian's layout is not ready yet
- **WHEN** a find-note call runs
- **THEN** it is refused with the code `not-ready` and the reason `starting`

### Requirement: Find-note calls log counts and times
Latent SHALL log each find-note call at debug with the source `retrieval`: the limit, the number of candidate notes, hits returned, hits per matched name (`title`, `alias`, `path`), hits dropped by the last scope check, and the duration. A refusal SHALL be logged at debug with its code (and the `not-ready` reason), a failure at warn with its code. No log line of a find-note call SHALL hold the query, a path, a title, an alias or a heading, at any level.

#### Scenario: A find-note call at level debug
- **GIVEN** the log level is debug and the note `Notes/Lakehouse.md` with the alias `Datenplattform`
- **WHEN** a find-note call runs for `datenplattform` and returns that note
- **THEN** the log has one debug line from `retrieval` with 1 hit, 1 alias hit and the duration, and no line holds `datenplattform`, `Datenplattform`, `Lakehouse` or any path

### Requirement: A section read can list the note's headings
A section read with `outline: true` SHALL also return `outline`: every heading of the whole note, in document order, also when the locator names one section, from the same reading of the note as the text. Each entry SHALL hold the heading's level (1 to 6), its text as Obsidian reads it, its line (from 0) and a locator of its section. The text before the first heading SHALL have no entry; a note without headings SHALL have an empty outline.

#### Scenario: The outline of one section's read
- **GIVEN** a note with `# Week 1`, `## Notes`, `# Week 2`, `## Notes` and `## Notes`
- **WHEN** the section `# Week 1` is read with `outline: true`
- **THEN** the text is that of `# Week 1`, and the outline has five entries in order; the last has level 2, heading `Notes`, the heading path `Week 2` › `Notes` and the ordinals 1 and 2

### Requirement: An outline entry's locator reads its section back
An outline entry's locator SHALL be one a section read accepts as it is: the path, the heading path, the heading ordinals when a heading text repeats among its siblings, and the lines a read of that section returns.

#### Scenario: An entry's locator reads back
- **GIVEN** an outline returned for a note
- **WHEN** any entry's locator is read
- **THEN** the text starts with that entry's heading line, `stale` is false, and the returned locator equals the entry's

### Requirement: The outline is whole and present only when asked
The outline SHALL NOT be cut by `maxChars`. Without `outline: true` the result of a section read SHALL hold no `outline`.

#### Scenario: A small maxChars
- **GIVEN** a note of 5,000 characters with 12 headings
- **WHEN** the whole note is read (a locator with only its path) with `maxChars` 100 and `outline: true`
- **THEN** the result says `truncated: true` and the outline has 12 entries

#### Scenario: Not asked
- **WHEN** a section is read without `outline`
- **THEN** the result has no `outline`

### Requirement: A search answers with nothing when nothing is close enough
A search SHALL return only hits that pass the relevance cutoff set by "Result cutoff". When no candidate passes, it SHALL return no hits as a complete answer: not partial because of the cutoff, and not an error. The cutoff SHALL apply in every mode and at both levels, on desktop and mobile.

#### Scenario: An off-topic query
- **GIVEN** an index of the dev vault (data engineering notes), the model on the device and "Result cutoff" at `Normal`
- **WHEN** a search for `what is the capital of Australia` runs in the default mode
- **THEN** it returns no hits, the response is not partial, and its mode is `hybrid`

#### Scenario: An answerable query keeps its first hit
- **GIVEN** the same index and setting, and the note `Concepts/Data Ingestion/Change Data Capture.md` that is the first hit of `what is change data capture` with "Result cutoff" at `Off`
- **WHEN** the same search runs at `Normal`
- **THEN** a section of `Concepts/Data Ingestion/Change Data Capture.md` is still the first hit

### Requirement: A hit by meaning must reach the model's floor
A section ranked by meaning SHALL pass the cutoff only when its similarity to the query is at least the floor of the model in use (as shifted by "Result cutoff"). A section below the floor SHALL NOT be returned because of its meaning ranking.

#### Scenario: Below the floor
- **GIVEN** a `semantic` search whose best section lies below the floor
- **WHEN** the search runs
- **THEN** it returns no hits

#### Scenario: At the floor
- **GIVEN** a `semantic` search whose best section lies exactly at the floor, and every other section below it
- **WHEN** the search runs
- **THEN** it returns that one section

### Requirement: A hit just below the floor needs a keyword match
A section whose similarity lies in the model's narrow band just below the floor SHALL pass the cutoff only when the keyword ranking of the same search also passed it. Below that band, a keyword match SHALL NOT bring a section back by meaning; it can still pass as a keyword hit. A `semantic` search SHALL pass no section from that band.

#### Scenario: Weak by meaning, confirmed by keywords
- **GIVEN** a default search where a section lies just below the floor and also matches enough of the query's words
- **WHEN** the search runs
- **THEN** that section is a hit

#### Scenario: Weak by meaning, no keyword match
- **GIVEN** a default search where a section lies just below the floor and matches none of the query's words
- **WHEN** the search runs
- **THEN** that section is not a hit

### Requirement: Hits far below the best one are dropped
A section ranked by meaning SHALL pass the cutoff only when its similarity is within the model's drop of the best similarity among the sections the search may return, so a query with one clear answer is not padded with distant ones.

#### Scenario: One clear answer
- **GIVEN** a `semantic` search whose best section scores well above the floor and whose other sections above the floor all lie more than the drop below it
- **WHEN** the search runs
- **THEN** it returns only the best section

### Requirement: Stop words do not count as keyword matches
The keyword ranking of a search SHALL ignore the query's English, German, French, Italian and Spanish stop words, folded like every keyword (`für` is `fur`). The stored keyword index SHALL be unchanged. When every word of the query is a stop word, all its words SHALL count. The meaning ranking SHALL always see the whole query.

#### Scenario: A question in English
- **GIVEN** no section contains `capital` or `australia`, and many contain `what`, `is`, `the` and `of`
- **WHEN** a keyword search for `what is the capital of Australia` runs
- **THEN** it returns no hits

#### Scenario: A question in German
- **GIVEN** a section that contains `Lakehouse` and many that contain `was`, `ist` and `ein`
- **WHEN** a keyword search for `Was ist ein Lakehouse?` runs
- **THEN** the section that contains `Lakehouse` is a hit and no section is a hit only for `was`, `ist` or `ein`

#### Scenario: Only stop words
- **GIVEN** a note titled `The Who`
- **WHEN** a keyword search for `the who` runs
- **THEN** that note is a hit

### Requirement: A keyword hit matches at least half of the query's weight
A section ranked by keywords SHALL pass the cutoff only when the counted query words it matches carry more than zero and at least close to half of the query's total weight, so that two words of nearly equal rarity are treated alike. A word SHALL weigh more the fewer of the sections the search may return contain it (as BM25 weighs a word); a word none of them contains SHALL weigh as a word one of them contains. The rule SHALL be the same at every level and on every device.

#### Scenario: A rare word alone passes
- **GIVEN** an index of 100 sections, 3 of which contain `airflow` and 40 of which contain `used`, and a section that contains `airflow` and not `used`
- **WHEN** a keyword search for `what is airflow used for` runs
- **THEN** that section is a hit

#### Scenario: A common word alone does not pass
- **GIVEN** the same index, and a section that contains `used` and not `airflow`
- **WHEN** a keyword search for `what is airflow used for` runs
- **THEN** that section is not a hit

#### Scenario: A rare and a common word need the rare one
- **GIVEN** the same index
- **WHEN** a keyword search for `airflow used` runs
- **THEN** every section that contains `airflow` is a hit, and no section that contains only `used` is a hit

#### Scenario: Two words of equal rarity need either
- **GIVEN** an index where `kafka` and `debezium` are each contained in the same number of sections, a section that contains `kafka` and not `debezium`, and one that contains `debezium` and not `kafka`
- **WHEN** a keyword search for `kafka debezium` runs
- **THEN** both sections are hits

#### Scenario: Two words of nearly equal rarity need either
- **GIVEN** an index of 100 sections, 5 of which contain `spark` and 6 of which contain `streaming`, a section that contains `spark` and not `streaming`, and one that contains `streaming` and not `spark`
- **WHEN** a keyword search for `spark streaming` runs
- **THEN** both sections are hits

#### Scenario: One word
- **GIVEN** a section that contains `used`
- **WHEN** a keyword search for `used` runs
- **THEN** that section is a hit

#### Scenario: Three words, one matched
- **GIVEN** an index where `kafka`, `partition` and `rebalancing` are each contained in the same number of sections, and a section that contains `kafka` and neither `partition` nor `rebalancing`
- **WHEN** a keyword search for `kafka partition rebalancing` runs
- **THEN** that section is not a hit

#### Scenario: A word no section contains still weighs
- **GIVEN** an index of 100 sections, 10 of which contain `airflow`, and no section that contains `xyzzy`
- **WHEN** a keyword search for `airflow xyzzy` runs by keywords alone
- **THEN** no section that contains `airflow` is a hit

#### Scenario: Two words, one matched with a typo
- **GIVEN** an index where `Lakehouse` and `architecture` are each contained in the same number of sections, and a section that contains `Lakehouse` and not `architecture`
- **WHEN** a keyword search for `Lakehuose architecture` runs
- **THEN** that section is a hit

#### Scenario: A short word matched only with a typo
- **GIVEN** a section that contains `Woche` and neither `koche` nor `risotto`
- **WHEN** a keyword search for `koche risotto` runs
- **THEN** that section is not a hit

#### Scenario: Weak by meaning, confirmed only by the common word
- **GIVEN** a default search for `what is airflow used for` on the index of the first scenario, and a section that lies just below the meaning floor and contains `used` and not `airflow`
- **WHEN** the search runs
- **THEN** that section is not a hit

### Requirement: The cutoff runs before fusion and the limit
The cutoff SHALL be decided on each ranking before the rankings are fused, and the fused hits SHALL then be cut to `limit`, so `limit` counts only hits that passed and a search may return fewer hits than `limit`. A section that passes in one ranking and not in the other SHALL be ranked by the ranking it passed. Scores SHALL still only order the hits of one response.

#### Scenario: Fewer than the limit
- **GIVEN** three sections pass the cutoff for a query
- **WHEN** a search runs with `limit` 10
- **THEN** it returns those three hits

### Requirement: A search by keywords alone applies only the keyword rule
When a search runs by keywords alone (mode `keyword`, or the default mode without the model, without vectors or while the saved index loads), only the stop word and weight rules SHALL apply, on desktop and on a phone without the model.

#### Scenario: A phone without the model
- **GIVEN** a phone with no embedding model and "Result cutoff" at `Normal`
- **WHEN** a search for `what is the capital of Australia` runs in the default mode
- **THEN** it answers by keywords with no hit for `what`, `is`, `the` or `of` alone, and its mode is `keyword`

#### Scenario: A question on a phone without the model
- **GIVEN** a phone with no embedding model, "Result cutoff" at `Normal`, and an index where far fewer sections contain `airflow` than `used`
- **WHEN** a search for `what is airflow used for` runs in the default mode
- **THEN** it answers by keywords, and no hit is a section that contains `used` and not `airflow`

#### Scenario: A filter leaves no section with one of the words
- **GIVEN** a filter that leaves only sections that contain `platform` and none that contains `pipeline`
- **WHEN** a search for `platform pipeline` runs by keywords alone with that filter
- **THEN** it returns no hit and reports that the cutoff dropped candidates
- **AND WHEN** the same search runs with no cutoff (`relevance` `all`)
- **THEN** it returns the sections that contain `platform`

### Requirement: Related to a note or section drops only distant neighbours
A related call for a note or a section SHALL pass a neighbour only when its similarity is within the model's related drop of the best neighbour's; no floor SHALL apply. Such a call SHALL return at least one hit whenever it has a candidate.

#### Scenario: A note with a close neighbour and a distant one
- **GIVEN** a note whose best neighbour is close and whose second neighbour lies more than the related drop below it
- **WHEN** a related call runs for that note
- **THEN** it returns only the best neighbour

#### Scenario: Never empty with candidates
- **GIVEN** a note whose neighbours all lie far from it
- **WHEN** a related call runs for that note at `Normal`
- **THEN** it returns at least its best neighbour

### Requirement: Related to a free text needs the floor
A related call for a free text SHALL pass a section only when its similarity reaches the model's floor and lies within the model's drop of the best one, as a `semantic` search does; it SHALL return no hits when none passes.

#### Scenario: An off-topic draft
- **GIVEN** an index of the dev vault and the model on the device
- **WHEN** a related call runs for the text `Wie backe ich Sauerteigbrot?`
- **THEN** it returns no hits and is not partial

### Requirement: The user sets how strict the cutoff is
The settings group "Search" SHALL offer "Result cutoff", a dropdown with `Off`, `Loose`, `Normal` and `Strict`, described in words without numbers. It SHALL be stored as `resultCutoff` (`off`, `loose`, `normal`, `strict`; default `normal`) with the vault's plugin data, the same on desktop and mobile, and SHALL apply to the next search or related call.

#### Scenario: The default
- **WHEN** the saved data holds no `resultCutoff`, or a value that is not one of the four
- **THEN** "Result cutoff" shows `Normal` and searches use it

#### Scenario: A change applies at once
- **GIVEN** "Result cutoff" at `Normal`
- **WHEN** the user chooses `Strict`
- **THEN** the saved data holds `strict`, and the next search uses it without a restart

### Requirement: Strict passes no more than Normal and Loose no fewer
For the same query, index and filters, every section that passes the cutoff at `Strict` SHALL also pass at `Normal`, and every section that passes at `Normal` SHALL also pass at `Loose`. The weak band and the keyword rule SHALL be the same at all three levels.

#### Scenario: Three levels on one query
- **GIVEN** fewer sections pass at `Loose` than the search's `limit`
- **WHEN** the same search runs at `Strict`, `Normal` and `Loose`
- **THEN** the hits of `Strict` are among those of `Normal`, and those of `Normal` among those of `Loose`

### Requirement: Off keeps today's results
With "Result cutoff" at `Off`, a search and a related call SHALL return the same hits in the same order as before the cutoff existed: no floor, no drop, and stop words counted.

#### Scenario: An off-topic query at Off
- **GIVEN** "Result cutoff" at `Off` and an index of more than ten sections
- **WHEN** a search for `what is the capital of Australia` runs
- **THEN** it returns 10 hits

### Requirement: Excluded notes take no part in the cutoff
The cutoff SHALL see only notes the index scope and the call's filter let through: an excluded, undecided or filtered-out note SHALL NOT set the best similarity, SHALL NOT be counted in any cutoff count, and every hit that passes SHALL still be checked with the index scope before it is returned.

#### Scenario: A close note that is excluded
- **GIVEN** an excluded note that would be the best match of a query, and other notes above the floor that lie more than the drop below the excluded note but within the drop of each other
- **WHEN** a search for that query runs
- **THEN** the excluded note is no hit, and the other notes are hits, judged against the best of themselves

### Requirement: The cutoff is logged with counts only
The debug lines of each search and each related call (source `retrieval`) SHALL carry the cutoff as counts: the level, the counts below the floor, below the drop and cut, the hits per band and the best similarity to two decimals. The search's line SHALL also count keyword hits under the weighted mark, counted words no section contains and stop words removed. No log line SHALL hold the query, a term, a stop word, a weight, a path, a heading or one hit's score or similarity.

#### Scenario: An off-topic search at level debug
- **GIVEN** the log level is debug and "Result cutoff" at `Normal`
- **WHEN** an off-topic search runs in the default mode and returns no hits
- **THEN** the debug line from `retrieval` has `relevance` `normal`, a `cut` above 0, the cutoff counts, the bands and `topSimilarity` with at most two decimals

#### Scenario: A related call at level debug
- **GIVEN** the log level is debug and "Result cutoff" at `Normal`
- **WHEN** a related call runs for a note
- **THEN** the debug line from `retrieval` has `relevance` `normal`, `belowFloor` 0, `belowDrop`, `cut` and `topSimilarity` with at most two decimals

#### Scenario: A question at level debug
- **GIVEN** the log level is debug
- **WHEN** a search for `Was kostet die Gehaltsverhandlung mit Anneliese?` runs
- **THEN** no log line contains `Gehaltsverhandlung`, `Anneliese` or any path, and no value in a log line is a word of the query

#### Scenario: A word no section contains at level debug
- **GIVEN** the log level is debug, "Result cutoff" at `Normal`, a section that contains `airflow` and no section that contains `xyzzy`
- **WHEN** a search for `airflow xyzzy` runs
- **THEN** the `Search` debug line from `retrieval` has `absentTerms` 1, and no log line contains `xyzzy`, `airflow` or a term's weight

### Requirement: A call can name its own cutoff level
A search or related call SHALL take an optional cutoff level, `all`, `loose`, `normal` or `strict`, that wins over "Result cutoff" for that call only. `all` SHALL behave as the setting's `Off` (no cutoff, stop words counted); the other three as the setting's level of the same name. Without it the setting SHALL apply. Any other value SHALL be refused with `invalid-argument` before anything is read. The level that ran SHALL be the one the `Search` and `Related` debug lines log.

#### Scenario: All over Normal
- **GIVEN** "Result cutoff" at `Normal` and an index of more than ten sections
- **WHEN** a search for `what is the capital of Australia` runs with the level `all`
- **THEN** it returns the same 10 hits as with the setting at `Off`, and the debug line has `relevance` `off`

#### Scenario: Strict over Off
- **GIVEN** "Result cutoff" at `Off`
- **WHEN** a related call for a free text runs with the level `strict`
- **THEN** its hits are those the setting at `Strict` gives, and the debug line has `relevance` `strict`

#### Scenario: A call does not change the setting
- **GIVEN** "Result cutoff" at `Normal`
- **WHEN** a search runs with the level `loose`, and then another without a level
- **THEN** the second search runs at `Normal`

#### Scenario: An unknown level
- **WHEN** a search runs with the level `loud`
- **THEN** it is refused with `invalid-argument`, and no log line holds `loud`

### Requirement: A query word counts toward the weight as the keyword match reaches it
A counted word SHALL count as matched, for a section and in its own weight, when it matches exactly or as the last word's prefix, and, if it has at least 7 letters, also one edit away or with two neighbouring letters swapped; its weight SHALL then come from the sections it reaches that way, and a word counted twice in the query SHALL weigh once. A shorter word matched only by an edit or a swap is still found, SHALL NOT count for the section, and SHALL weigh as a word no section contains.

#### Scenario: A long word with a typo weighs by what it reaches
- **GIVEN** an index of 100 sections, 3 of which contain `Lakehouse` and 40 of which contain `used`
- **WHEN** a keyword search for `Lakehuose used` runs
- **THEN** every section that contains `Lakehouse` is a hit, and no section that contains only `used` is a hit

#### Scenario: A short word with a typo counts for no section
- **GIVEN** an index of 100 sections, a section that contains `Woche` and `risotto`, another that contains `risotto` and not `Woche`, and no other section that contains `risotto`
- **WHEN** a keyword search for `koche risotto` runs
- **THEN** both sections are hits by `risotto`, and a section that contains `Woche` and not `risotto` is not a hit
