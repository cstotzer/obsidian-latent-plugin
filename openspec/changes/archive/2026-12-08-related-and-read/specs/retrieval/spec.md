## ADDED Requirements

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
A section read SHALL ask the index scope about the note before it reads it and again after; a note that is out of scope, or whose scope is not decided yet, SHALL end the read with `excluded`, never with `not-found` or a text, whether or not the heading path is in the note, and also when no note exists at that path.

#### Scenario: Probing an excluded note
- **GIVEN** the exclude rule `folder: Privat` and a note `Privat/a.md` with the heading `## Gehalt`
- **WHEN** the sections `## Gehalt` and `## Does not exist` of `Privat/a.md` are read
- **THEN** both end with the code `excluded`, and the note is not read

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
A related call or section read SHALL be refused with `invalid-argument` when its target or locator, `limit`, `level`, filter or `maxChars` is not one the requirements allow, including a target with more or less than one kind, and free text that is empty or longer than 10,000 characters.

#### Scenario: Two kinds of target
- **WHEN** a related call runs with the target `{ "path": "a.md", "text": "x" }`
- **THEN** it is refused with the code `invalid-argument`

### Requirement: A related call can be stopped
A caller SHALL be able to stop a related call with an abort signal; it SHALL then end with `aborted` and return no hits.

#### Scenario: Aborted while the text is embedded
- **WHEN** the caller aborts a related call for free text while the text is being embedded
- **THEN** it ends with the code `aborted`

### Requirement: The related list opens related notes
The command "Show related notes" SHALL be offered while a Markdown note is the active file, on desktop and on mobile. It SHALL open a list of the notes related to the active note, each with its title, heading path when it has one and snippet, and SHALL say when the answer is partial, when the index is not ready (with its reason), and when the note is excluded. Choosing a hit with Enter or a click SHALL open its note at the section.

#### Scenario: Show and open
- **GIVEN** an index of the dev vault and an English note open
- **WHEN** the user runs "Show related notes" and presses Enter on the first hit
- **THEN** that note opens, and the active note was not in the list

#### Scenario: No vectors on the device
- **GIVEN** a phone with "Index on this device" off and no stored vectors
- **WHEN** the user runs "Show related notes"
- **THEN** the list says that the index holds no vectors on this device

### Requirement: Related calls log counts and times
Latent SHALL log each related call at debug with the source `retrieval`: the target kind (`path`, `section` or `text`), level, filter kinds, limit, candidates, hits returned and dropped, partial, whether the call loaded the model, whether free text was cut at the model's limit, and the duration of each stage.

#### Scenario: A related call at level debug
- **GIVEN** the log level is debug
- **WHEN** a related call runs for a note
- **THEN** the log has one debug line from `retrieval` with the target kind `path`, the counts and the durations

### Requirement: Section reads log counts and times
Latent SHALL log each section read at debug with the source `retrieval`: stale, truncated, the length in characters and the duration.

#### Scenario: A read at level debug
- **GIVEN** the log level is debug
- **WHEN** a section is read
- **THEN** the log has one debug line from `retrieval` with stale, truncated, the length and the duration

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

## MODIFIED Requirements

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
