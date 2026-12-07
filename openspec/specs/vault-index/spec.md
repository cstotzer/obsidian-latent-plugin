# vault-index Specification

## Purpose

Builds Latent's semantic index of the vault: the in-scope Markdown notes split into sections at headings, each section's text composed with the note's metadata and embedded on the device, held in memory with its identity and a status. Built on the user's action; persistence, sync and search come in later changes.

## Requirements

### Requirement: Notes are split into sections at headings
Latent SHALL split each indexed note into sections at its headings: every heading of level 1 to 6 SHALL start a section that runs to the next heading of any level. Text before the first heading SHALL be a section with no heading path. The heading line itself SHALL NOT be part of the section's body. Small sections SHALL NOT be merged.

#### Scenario: Preamble and headings
- **GIVEN** a note with a paragraph, then `# Intro` with a paragraph and `## Details` with a paragraph
- **WHEN** the note is indexed
- **THEN** it has three sections: one with no heading path holding the first paragraph, one with the heading path `Intro`, and one with `Intro > Details`

#### Scenario: A note with no headings
- **GIVEN** a note with two paragraphs and no heading
- **WHEN** the note is indexed
- **THEN** it has one section with no heading path

#### Scenario: Setext and indented headings
- **GIVEN** a note with `Titel` underlined with `===`, a paragraph, then `  ## Details` indented by two spaces and a paragraph
- **WHEN** the note is indexed
- **THEN** it has two sections with the heading paths `Titel` and `Titel > Details`, and the underline is in no section's body

### Requirement: Frontmatter and empty headings make no section
The note's frontmatter SHALL NOT be part of any section. A heading whose body is empty after the cleanup of hidden content and embeds SHALL have no section of its own, but SHALL stay in the heading path of the sections under it. A note that has no section at all SHALL still be indexed, with no sections.

#### Scenario: Frontmatter
- **GIVEN** a note with frontmatter followed by a paragraph
- **WHEN** the note is indexed
- **THEN** no section holds any frontmatter text

#### Scenario: A heading with no body
- **GIVEN** a note with `# Projekte` directly followed by `## Alpha` with a paragraph
- **WHEN** the note is indexed
- **THEN** there is no section for `Projekte` alone, and the section under `## Alpha` has the heading path `Projekte > Alpha`

#### Scenario: A note with only frontmatter
- **GIVEN** a note in scope with frontmatter and no body
- **WHEN** the user builds the index
- **THEN** it has no section and the status does not count it as not indexed

### Requirement: Each section has one identity
Each section SHALL be identified by the note's vault path and its heading path. When sibling headings under the same parent have the same text, each SHALL carry its ordinal among them (first, second, …) in document order, so no two sections of a note share an identity. A part of a long section SHALL carry the section's identity and its part number. The section's line range SHALL be recorded as a hint, not as part of the identity.

#### Scenario: Two sibling headings with the same text
- **GIVEN** a note with `# Woche 1` and `# Woche 2`, each with a `## Notizen` heading and a paragraph, and later a second `## Notizen` under `# Woche 2`
- **WHEN** the note is indexed
- **THEN** the sections are `Woche 1 > Notizen`, `Woche 2 > Notizen` (first) and `Woche 2 > Notizen` (second), each with a distinct identity

#### Scenario: Lines move, identity stays
- **GIVEN** an indexed note whose section `Intro > Details` starts at line 12
- **WHEN** a line is added above it and the note is indexed again
- **THEN** the section has the same identity and a line range starting at line 13

### Requirement: Long sections are split into parts
A section whose embedded text would exceed Latent's character budget SHALL be split at block boundaries (paragraphs, lists, code blocks, tables, quotes) into parts that each stay within the budget, header included. Each part SHALL carry the same heading path and its own line range. A single block that exceeds the budget on its own SHALL NOT be split inside the block. Text beyond the model's token limit SHALL be cut by the embedding model, and Latent SHALL count each embedded text that was cut.

#### Scenario: A long section
- **GIVEN** a section of six paragraphs whose text is about three times the budget
- **WHEN** the note is indexed
- **THEN** the section is stored as several parts, each with the same heading path, consecutive line ranges, and an embedded text within the budget

#### Scenario: One long code block
- **GIVEN** a section holding one code block longer than the budget
- **WHEN** the note is indexed
- **THEN** the code block is one part, embedded up to the model's token limit, and the build's result counts one cut text

### Requirement: Each section's embedded text carries the note's metadata
The text embedded for each section or part SHALL start with a short header holding the note's title (its file name without extension), its aliases, its tags, the section's heading path and the allowed properties (next requirement), followed by the section's body. A field with no value SHALL be left out of the header. Ordinals of duplicate headings SHALL NOT appear in the embedded text.

#### Scenario: A note tagged and aliased
- **GIVEN** a note `Notes/Lakehouse.md` with the alias `Datenplattform` and the tag `#architecture`, and a section under `## Vorteile`
- **WHEN** the note is indexed
- **THEN** the section's embedded text holds `Lakehouse`, `Datenplattform`, `architecture` and `Vorteile` before the body

#### Scenario: A preamble section
- **WHEN** a note's text before the first heading is indexed
- **THEN** its embedded text has no heading path line

### Requirement: Only allowed properties are embedded
A property of a note SHALL be part of the embedded text only when its name is listed in "Indexed properties" (case-insensitive). Every other property SHALL be left out, whatever its value. A property with an empty value SHALL be left out.

#### Scenario: One allowed property
- **GIVEN** "Indexed properties" is `summary` and a note has the properties `summary: Ein Überblick` and `owner: Anna`
- **WHEN** the note is indexed
- **THEN** each of its embedded texts holds `Ein Überblick` and none holds `Anna`

#### Scenario: No allowed properties
- **GIVEN** "Indexed properties" is empty
- **WHEN** a note with properties is indexed
- **THEN** no embedded text holds a property name or value

### Requirement: Hidden content and embeds are left out of the embedded text
Before embedding, Latent SHALL remove Obsidian comments (a comment block as Obsidian's metadata gives it, and an inline `%%…%%` that closes in the same block; an `%%` not closed in its block stays) and HTML comments from a section's body, SHALL leave code and math blocks as written, SHALL replace each wiki link with its display text (the alias after `|`, else the link target), and SHALL remove image and file embeds. Code SHALL be kept.

#### Scenario: Comments, links and embeds
- **GIVEN** a section body `Siehe [[Data Mesh|das Mesh]] und [[Lakehouse]]. %%intern%% ![[diagram.png]]` followed by a code block
- **WHEN** the note is indexed
- **THEN** the embedded body reads `Siehe das Mesh und Lakehouse.` followed by the code block, without `intern` or `diagram.png`

#### Scenario: An unclosed comment
- **GIVEN** a note with `## Eins` whose body is `Sichtbar. %%intern`, followed by `## Zwei` whose body is `Auch intern.`
- **WHEN** the note is indexed
- **THEN** the embedded body of `Eins` reads `Sichtbar. %%intern`, and the embedded body of `Zwei` reads `Auch intern.`

#### Scenario: A comment block
- **GIVEN** a note with `## Eins` whose body is `Sichtbar.`, then a blank line and `%%intern`, then `## Zwei` with the body `Auch intern.`, and no closing `%%`, so Obsidian's metadata gives one comment block to the end of the note and no heading `Zwei`
- **WHEN** the note is indexed
- **THEN** the embedded body of `Eins` reads `Sichtbar.`, and there is no section for `Zwei`

#### Scenario: Percent signs in math
- **GIVEN** a note with a math block `$$` / `a %% b` / `$$`, followed by `## Danach` whose body is `Text.`
- **WHEN** the note is indexed
- **THEN** the math block is embedded as written, and the embedded body of `Danach` reads `Text.`

### Requirement: Excluded notes are never read
A build SHALL ask the index scope for each note before reading it. A note that is out of scope SHALL NOT be read, embedded or stored. A note whose scope cannot be decided yet (its metadata not read by Obsidian) SHALL NOT be read and SHALL be counted as skipped. A note SHALL be stored only when it is still in scope at the moment its sections are stored.

#### Scenario: An excluded folder
- **GIVEN** "Exclude rules" holds `folder: Privat` and the vault has notes in `Privat/`
- **WHEN** the user builds the index
- **THEN** no note under `Privat/` is read, and the index holds none of them

#### Scenario: A note not decided yet
- **GIVEN** an exclude rule `tag: #hr` and a note whose metadata Obsidian has not read
- **WHEN** the user builds the index
- **THEN** that note is not read, and the build's result counts it as skipped because its scope is not decided

#### Scenario: A scope change while a batch is embedded
- **GIVEN** a build whose batch in flight holds the last part of `Projekte/a.md`
- **WHEN** the user saves the exclude rule `folder: Projekte` before the batch ends
- **THEN** the build is cancelled and `Projekte/a.md` is not in the index after the batch ends

### Requirement: The index is built on the user's action
The index SHALL be built only when the user selects "Build index" in the "Index" settings group or runs the command "Build the index", on desktop and on mobile. Nothing SHALL start a build on its own in this version. A build SHALL wait for Obsidian to read the vault's metadata before it reads notes, for a bounded time; a note whose metadata is still not read after the wait SHALL NOT be read and SHALL be counted as skipped. While a build runs, starting another SHALL NOT start a second build.

#### Scenario: Nothing at load
- **WHEN** Latent loads
- **THEN** no note is read and nothing is embedded until the user starts a build

#### Scenario: Build from the command on a phone
- **GIVEN** the model is downloaded on a phone
- **WHEN** the user runs "Build the index"
- **THEN** the index is built as on desktop

#### Scenario: Build twice
- **GIVEN** a build is running
- **WHEN** the user runs "Build the index" again
- **THEN** no second build starts, and a notice says a build is running

### Requirement: A build needs the downloaded model
When the embedding model is not completely stored on the device, a build SHALL NOT start. Latent SHALL say that the model must first be downloaded or imported in the "Embedding model" group, and SHALL NOT download anything.

#### Scenario: Model missing
- **GIVEN** the embedding model is not downloaded
- **WHEN** the user selects "Build index"
- **THEN** no note is read, nothing is downloaded, and Latent says to download or import the model in the "Embedding model" group first

### Requirement: A build can be cancelled
The user SHALL be able to cancel a running build with "Cancel" in the "Index" group. A cancelled build SHALL stop after the batch in flight. Notes whose sections were all embedded SHALL stay in the index; a note with only some sections embedded SHALL NOT be stored.

#### Scenario: Cancel
- **GIVEN** a build is running
- **WHEN** the user selects "Cancel"
- **THEN** the build stops after the batch in flight, the status says it was cancelled, and the index holds the notes completed before the cancel

### Requirement: A note that cannot be indexed is skipped
When a note cannot be read or split, or its batch cannot be embedded, the build SHALL skip that note, count it as failed, and go on with the next notes. When several batches in a row cannot be embedded, the build SHALL stop with an error that the status shows.

#### Scenario: One unreadable note
- **GIVEN** one note in scope cannot be read
- **WHEN** the user builds the index
- **THEN** the build finishes, the index holds every other note, and the result counts one failed note

### Requirement: A scope change removes notes that left scope
When the index scope announces a change, Latent SHALL remove from the index at once every note that is no longer in scope, and SHALL cancel a running build. Notes that entered scope SHALL NOT be indexed until the next build; the status SHALL show how many notes in scope are not indexed.

#### Scenario: An exclude rule after a build
- **GIVEN** the index holds notes in `Projekte/`
- **WHEN** the user adds the exclude rule `folder: Projekte` and leaves the box
- **THEN** the index no longer holds any note under `Projekte/`, and the status shows the lower note count

#### Scenario: The rule is removed again
- **GIVEN** the exclude rule `folder: Projekte` removed the folder's notes from the index
- **WHEN** the user removes the rule and leaves the box
- **THEN** the index still lacks them, and the status shows how many notes in scope are not indexed

#### Scenario: A scope change during a build
- **GIVEN** a build is running
- **WHEN** the user saves a change of "Exclude rules"
- **THEN** the build is cancelled and the notes that left scope are removed

### Requirement: The status shows the state, progress and counts
Latent SHALL keep a status of the index: its state (not built, building, ready, failed), the progress of a running build (notes done of notes to index), the number of notes and sections in the index, the number of notes in scope that are not indexed, when the index last changed, and, for a failed build, an error with a code and a message. Each change of the status SHALL be announced to the parts of the plugin that show it.

#### Scenario: A build from start to end
- **WHEN** the user builds the index of a vault with 40 notes in scope
- **THEN** the status goes from not built to building, with progress rising from 0 of 40 to 40 of 40, then to ready with 40 notes, the number of sections and 0 notes not indexed

### Requirement: The Index group holds the status and the build buttons
The settings tab SHALL have a group "Index" with a status line, "Build index" and "Cancel", the same on desktop and mobile. "Build index" SHALL be shown while no build runs and SHALL use the call-to-action style; "Cancel" SHALL be shown only while a build runs and SHALL use the default style. The status line SHALL follow the status while the tab is open. The group SHALL hold no setting.

#### Scenario: Open the group on a phone
- **WHEN** the user opens Latent's settings on a phone
- **THEN** the "Index" group shows the status line and "Build index", as on desktop

#### Scenario: During a build
- **GIVEN** the settings tab is open
- **WHEN** the user selects "Build index"
- **THEN** "Build index" is hidden, "Cancel" is shown, and the status line shows the progress as it rises

### Requirement: A build shows its progress in a notice
While a build runs, Latent SHALL show one notice with the progress (notes done of notes to index), whoever started the build, and SHALL end it with the outcome: finished with the counts, cancelled, or failed with the message.

#### Scenario: Build from the command
- **WHEN** the user runs "Build the index"
- **THEN** a notice shows the progress and, at the end, the number of notes and sections indexed

### Requirement: The index logs counts and failures
Latent SHALL log with the source `vault-index`: at info, the start of a build (notes in scope, model), its end (notes and sections indexed, skipped notes by reason, cut texts, duration, sections per second), a cancel, and each removal after a scope change (notes removed); at warn, a note that cannot be indexed and a batch that cannot be embedded (counts and the kind of failure); at error, a failed build. The path of a failed note SHALL be logged at debug only.

#### Scenario: A finished build at level info
- **GIVEN** the log level is info
- **WHEN** a build finishes
- **THEN** the log has one info line from `vault-index` with the notes, sections, skipped notes by reason, cut texts, duration and sections per second, and no note path

### Requirement: Index logs never carry note content or out-of-scope paths
No log line of the index SHALL hold a note's text, a section's body or an embedded text, at any level. The path of a note that is out of scope or not decided yet SHALL NOT be logged at any level; such notes SHALL only be counted.

#### Scenario: An excluded note at level debug
- **GIVEN** the log level is debug and "Exclude rules" holds `folder: Privat`
- **WHEN** the user builds the index
- **THEN** no log line contains `Privat` or the text of any note
