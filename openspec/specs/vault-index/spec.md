# vault-index Specification

## Purpose

Keeps Latent's semantic index of the vault: the in-scope Markdown notes split into sections at headings, each section's text composed with the note's metadata, embedded on the device, saved there and held in memory with its identity and a status. It follows the vault on its own, per device, and the user can build, pause or delete it. Search comes in later changes.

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

### Requirement: A build runs on the user's action or on its own
The index SHALL be built when the user selects "Build index" in the "Index" settings group or runs the command "Build the index", on desktop and on mobile. Other runs SHALL start only as the sync requirements say. A build SHALL wait for Obsidian to read the vault's metadata before it reads notes, for a bounded time; a note whose metadata is still not read after the wait SHALL NOT be read and SHALL be counted as skipped. While a build runs, starting another SHALL NOT start a second build.

#### Scenario: Nothing at load
- **GIVEN** "Index on this device" is off
- **WHEN** Latent loads
- **THEN** the notes in scope are read for the keyword index only, and nothing is embedded until the user starts a build

#### Scenario: Build from the command on a phone
- **GIVEN** the model is downloaded on a phone and "Index on this device" is off
- **WHEN** the user runs "Build the index"
- **THEN** every note in scope is indexed as on desktop, and afterwards nothing is embedded on its own

#### Scenario: Build twice
- **GIVEN** a build by hand is running
- **WHEN** the user runs "Build the index" again
- **THEN** no second build starts, and a notice says a build is running

#### Scenario: Build while an automatic reconcile runs
- **GIVEN** an automatic reconcile is running
- **WHEN** the user selects "Build index"
- **THEN** no second run starts, and the running one shows its progress in a notice from then on

### Requirement: A build needs the downloaded model
When the embedding model is not completely stored on the device, a build SHALL NOT start. Latent SHALL say that the model must first be downloaded or imported in the "Embedding model" group, and SHALL NOT download anything. The saved index SHALL be kept unchanged. A run that starts on its own SHALL embed nothing and SHALL only keep the keyword index current, and SHALL say nothing beyond the status line's "model missing" sentence.

#### Scenario: Model missing
- **GIVEN** the embedding model is not downloaded
- **WHEN** the user selects "Build index"
- **THEN** no note is read, nothing is downloaded, the saved index is unchanged, and Latent says to download or import the model in the "Embedding model" group first

#### Scenario: Model missing at start
- **GIVEN** "Index on this device" is on, an index is saved and the model is not on the device
- **WHEN** Latent loads
- **THEN** the index is loaded, the notes in scope are read for the keyword index only, nothing is embedded, no notice opens, and the status line says semantic search is not available until the model is downloaded or imported

### Requirement: A build can be cancelled
The user SHALL be able to cancel a running build with "Cancel" in the "Index" group; it SHALL stop after the batch in flight. Notes whose sections were all embedded SHALL stay in the index and be saved on the device; a note with only some sections embedded SHALL NOT be stored, and its version saved before, if any, SHALL stay as it was. A run that started on its own SHALL be cancelled the same way; the next event, 30-minute reconcile or user action SHALL start one again.

#### Scenario: Cancel
- **GIVEN** a build is running
- **WHEN** the user selects "Cancel"
- **THEN** the build stops after the batch in flight, the status says it was cancelled, and the index holds the notes completed before the cancel

#### Scenario: Cancel, then restart Obsidian
- **GIVEN** a build was cancelled after 42 notes were completed
- **WHEN** Obsidian is restarted
- **THEN** the loaded index holds those 42 notes

#### Scenario: Cancel a run that started on its own
- **GIVEN** "Index on this device" is on and a reconcile started on its own is running
- **WHEN** the user selects "Cancel"
- **THEN** the run stops after the batch in flight, the notes completed stay in the index, no run starts at once, and the next edit of a note is synced as usual

### Requirement: A note that cannot be indexed is skipped
When a note cannot be read or split, or its batch cannot be embedded, the build SHALL skip that note, count it as failed, and go on with the next notes. When several batches in a row cannot be embedded, the build SHALL stop with an error that the status shows.

#### Scenario: One unreadable note
- **GIVEN** one note in scope cannot be read
- **WHEN** the user builds the index
- **THEN** the build finishes, the index holds every other note, and the result counts one failed note

### Requirement: A scope change removes notes that left scope
When the index scope announces a change, Latent SHALL remove from the index at once every note that is out of scope, SHALL remove them from the index saved on the device, and SHALL cancel a running build. A note whose scope is not decided yet SHALL be kept and SHALL NOT be read. Notes that entered scope SHALL be indexed by the next run; until then the status SHALL show how many notes in scope are not indexed.

#### Scenario: An exclude rule after a build
- **GIVEN** the index holds notes in `Projekte/`
- **WHEN** the user adds the exclude rule `folder: Projekte` and leaves the box
- **THEN** the index no longer holds any note under `Projekte/`, and the status shows the lower note count

#### Scenario: The rule is removed again
- **GIVEN** "Index on this device" is on and the exclude rule `folder: Projekte` removed the folder's notes from the index
- **WHEN** the user removes the rule and leaves the box
- **THEN** a reconcile starts on its own and the index holds the folder's notes again

#### Scenario: The rule is removed with indexing off
- **GIVEN** "Index on this device" is off and the exclude rule `folder: Projekte` removed the folder's notes from the index
- **WHEN** the user removes the rule and leaves the box
- **THEN** the index still lacks them, and the status shows how many notes in scope are not indexed

#### Scenario: A scope change during a build
- **GIVEN** a build is running
- **WHEN** the user saves a change of "Exclude rules"
- **THEN** the build is cancelled and the notes that left scope are removed

#### Scenario: Removed notes stay removed after a restart
- **GIVEN** the exclude rule `folder: Projekte` removed the folder's notes from the index
- **WHEN** Obsidian is restarted
- **THEN** the loaded index holds no note under `Projekte/`, and nothing stored on the device holds them

### Requirement: The status shows the state, progress and counts
Latent SHALL keep a status of the index: its state (not built, loading, building, ready, failed), the progress of a running build (notes done of notes to index), the number of notes and sections in the index, the number of notes in scope that are not indexed, when the index last changed, and, for a failed build or load, an error with a code and a message. Each change of the status SHALL be announced to the parts of the plugin that show it.

#### Scenario: A build from start to end
- **WHEN** the user builds the index of a vault with 40 notes in scope
- **THEN** the status goes from not built to building, with progress rising from 0 of 40 to 40 of 40, then to ready with 40 notes, the number of sections and 0 notes not indexed

### Requirement: The Index group holds the status and the build buttons
The settings tab SHALL have a group "Index" with, in this order, "Index on this device", a status line, "Build index", "Pause" or "Resume", "Cancel" and "Delete index on this device", the same on desktop and mobile. "Build index" (call-to-action style) SHALL be hidden only while a build by hand runs; "Cancel" (default style) SHALL be shown during any run; "Pause" or "Resume" (default style) only while "Index on this device" is on. The status line SHALL follow the status while the tab is open.

#### Scenario: Open the group on a phone
- **WHEN** the user opens Latent's settings on a phone
- **THEN** the "Index" group shows "Index on this device" (off), the status line, "Build index" and "Delete index on this device", and no "Pause"

#### Scenario: During a build
- **GIVEN** the settings tab is open
- **WHEN** the user selects "Build index"
- **THEN** "Build index" is hidden, "Cancel" is shown, and the status line shows the progress as it rises

#### Scenario: Pause and resume from the group
- **GIVEN** "Index on this device" is on
- **WHEN** the user selects "Pause"
- **THEN** "Resume" is shown in its place, and the status line says indexing is paused until Obsidian restarts

#### Scenario: During a run that started on its own
- **GIVEN** the settings tab is open
- **WHEN** a reconcile starts on its own
- **THEN** "Build index" stays shown, "Cancel" is shown, and the status line shows the progress as it rises

### Requirement: A build shows its progress in a notice
While a build by hand runs, Latent SHALL show one notice with the progress (notes done of notes to index), whether it was started from the button or the command, and SHALL end it with the outcome: finished with the notes and sections in the index after the build and, when not zero, the notes left unchanged; cancelled; or failed with the message.

#### Scenario: Build from the command
- **WHEN** the user runs "Build the index"
- **THEN** a notice shows the progress and, at the end, the number of notes and sections indexed

#### Scenario: Build with nothing changed
- **GIVEN** the index holds 226 notes and 879 sections and no note changed since it was built
- **WHEN** the user builds the index again
- **THEN** the notice ends with 226 notes and 879 sections and says that 226 notes were unchanged, not that 0 notes were indexed

### Requirement: The index logs counts and failures
Latent SHALL log as `vault-index`: at info, the start of a build by hand or a reconcile on its own (notes in scope, model, reason), its end when by hand or when it changed something (notes, sections, skipped notes by reason, cut texts, duration, sections per second), a cancel, each removal after a scope change; at warn, a failing note or batch (counts, kind); at error, a failed build. A reconcile on its own that changed nothing SHALL end at debug. A failed note's path SHALL go to debug only.

#### Scenario: A finished build at level info
- **GIVEN** the log level is info
- **WHEN** a build by hand finishes
- **THEN** the log has one info line from `vault-index` with the notes, sections, skipped notes by reason, cut texts, duration and sections per second, and no note path

### Requirement: Index logs never carry note content or out-of-scope paths
No log line of the index, of its storage on the device or of its sync SHALL hold a note's text, a section's body, a heading or an embedded text, at any level. The path of a note that is out of scope or not decided yet SHALL NOT be logged at any level; such notes SHALL only be counted. Log lines about storage on the device (load, saves, failures, Delete) SHALL hold no note path at any level. Property names SHALL NOT be logged.

#### Scenario: An excluded note at level debug
- **GIVEN** the log level is debug and "Exclude rules" holds `folder: Privat`
- **WHEN** the user builds the index
- **THEN** no log line contains `Privat` or the text of any note

#### Scenario: Saves and load at level debug
- **GIVEN** the log level is debug
- **WHEN** the user builds the index and restarts Obsidian
- **THEN** no log line about saving or loading the index contains a note path, a heading or the text of any note

#### Scenario: Edits in an excluded folder at level debug
- **GIVEN** the log level is debug, "Index on this device" is on and "Exclude rules" holds `folder: Privat`
- **WHEN** the user creates, edits, renames and deletes notes under `Privat/` and moves one note into it
- **THEN** no log line contains `Privat` or the text of any note

### Requirement: The index survives a restart
Latent SHALL save the index on the device as it is built and SHALL load it when Obsidian starts, in the background after Obsidian's layout is ready, without delaying the plugin's load. After a load the index SHALL hold the same notes, sections and vectors as when it was last saved, except for notes that are gone from the vault or no longer in scope (requirement "Notes out of scope at load are removed"). The behaviour SHALL be the same on desktop and on mobile.

#### Scenario: Restart after a build
- **GIVEN** the user built the index of 226 notes with 879 sections
- **WHEN** Obsidian is restarted
- **THEN** the status shows 226 notes and 879 sections without a build, and no note was read or embedded

### Requirement: The index stays on this device
The index SHALL be stored only in the device's own browser storage (IndexedDB) of the Obsidian app, separately for each vault. Nothing of the index SHALL be written to the vault, its `.obsidian` folder or the plugin's folder, so no sync tool carries it. Each device SHALL build its own index; two vaults on one device SHALL NOT share or overwrite each other's index, also when they have the same name. The vault's identity on the device SHALL NOT be stored in the plugin's settings file.

#### Scenario: Nothing in the vault
- **WHEN** the user builds the index
- **THEN** no file is created or changed in the vault, including `.obsidian/` and `.obsidian/plugins/latent/`

#### Scenario: Two vaults with the same name
- **GIVEN** two vaults named `Notes` on one device, each with its own index
- **WHEN** the user builds the index in the first
- **THEN** the second vault's index is unchanged

#### Scenario: A phone that never built
- **GIVEN** the user built the index on desktop, and the vault syncs to a phone
- **WHEN** Latent loads on the phone
- **THEN** the phone has no index and its status says not built yet

### Requirement: A changed model or format discards the index
When the saved index was built with another storage layout version or another embedding model (its id, revision, quantization, dimensions, pooling or normalization) than the running plugin uses, Latent SHALL discard the saved index at load: it SHALL delete it from the device, start with an empty index, and the next build SHALL embed every note.

#### Scenario: A new model revision
- **GIVEN** an index saved with one revision of the embedding model
- **WHEN** a plugin version that pins another revision loads
- **THEN** the index is empty, the status says not built yet, and the next build embeds every note in scope

### Requirement: A changed chunker or indexed properties re-split without re-embedding unchanged sections
When the saved index was split with another chunker version (how notes are split into sections and parts, and how the embedded text is composed and cleaned) or with other "Indexed properties" than the running plugin uses, Latent SHALL load the saved index, and the next build SHALL read and split every note in scope again, embedding only sections and parts whose embedded text is not stored for that note and reusing the stored vectors for the others.

#### Scenario: A new allowed property
- **GIVEN** an index built while "Indexed properties" was empty
- **WHEN** the user adds `summary` to "Indexed properties" and builds the index
- **THEN** every note in scope is read again, only the sections of notes that have a `summary` property are embedded again, and the other sections keep their vectors

### Requirement: An unchanged note is not read again
A build SHALL decide the scope of every note first (ADR 0004). A note in scope whose modification time and size are the ones stored with it SHALL NOT be read or embedded again and SHALL be counted as unchanged, unless the chunker version or "Indexed properties" changed since it was stored, or the keyword index lacks the note or holds an older stamp for it (after a start, once).

#### Scenario: A second build
- **GIVEN** the index was just built in this session and no note changed
- **WHEN** the user builds the index again
- **THEN** no note is read, nothing is embedded, and the build's result counts every stored note in scope as unchanged

#### Scenario: Unchanged but excluded
- **GIVEN** a stored note `Privat/a.md` that did not change
- **WHEN** the user adds the exclude rule `folder: Privat` while Obsidian is closed and builds the index after the restart
- **THEN** `Privat/a.md` is not in the index and was not read

### Requirement: A changed note re-embeds only its changed sections
When a stored note in scope has another modification time or size than stored, a build SHALL read and split it again, SHALL embed only its sections and parts whose embedded text is not among the note's stored ones, and SHALL reuse the stored vectors for the others. The note SHALL be replaced in the index only when all its new sections have vectors.

#### Scenario: One paragraph edited
- **GIVEN** an indexed note with five sections
- **WHEN** the user edits a paragraph in one section and builds the index
- **THEN** exactly that section is embedded, the other four keep their vectors, and the build's result counts four reused sections

### Requirement: The index can be deleted on this device
The user SHALL be able to delete the index on the device with "Delete index on this device" in the "Index" group (always shown, in the warning style), after confirming in a dialog, and with the command "Delete the index on this device". Delete SHALL cancel a running build, remove everything of the index from the device and from memory, and set the status to not built. It SHALL NOT touch the model files, the settings, any note or the keyword index. A full rebuild is Delete followed by Build.

#### Scenario: Delete from the group
- **GIVEN** the index holds 226 notes
- **WHEN** the user selects "Delete index on this device" and confirms
- **THEN** the status says not built yet, and after a restart the index is still empty

#### Scenario: Delete is not confirmed
- **WHEN** the user selects "Delete index on this device" and closes the dialog without confirming
- **THEN** the index is unchanged

#### Scenario: Delete during a build
- **GIVEN** a build is running
- **WHEN** the user runs "Delete the index on this device"
- **THEN** the build is cancelled and the index is empty

#### Scenario: Keyword search after a Delete
- **GIVEN** the index holds 226 notes
- **WHEN** the user deletes the index on this device and searches for a word one note contains
- **THEN** that note is found by keyword

### Requirement: Without the model the index is kept and the status says so
When the embedding model is not completely stored on the device, Latent SHALL still load and keep the saved index, and its status line SHALL say that semantic search is not available on this device until the model is downloaded or imported, and that keyword search works. Removing the model SHALL NOT change the saved index.

#### Scenario: Model removed after a build
- **GIVEN** an index was built and saved on the device
- **WHEN** the user removes the model in the "Embedding model" group and restarts Obsidian
- **THEN** the index is loaded with its notes and sections, and the status line says that semantic search is not available until the model is downloaded or imported and that keyword search works

### Requirement: A failed save keeps the index in memory
When the index cannot be saved on the device (for example the device's storage is full), Latent SHALL keep the index in memory, a running build SHALL go on, the status SHALL say that the index is not saved on this device, and the next save SHALL write every change not saved yet.

#### Scenario: Storage full during a build
- **GIVEN** a build is running and the device's storage is full
- **WHEN** the build tries to save its changes
- **THEN** the build goes on, and the status line says the index is not saved on this device

### Requirement: A corrupt saved index is discarded
When the saved index does not match its own description (a part missing, or counts or checksums that differ), Latent SHALL discard it at load: it SHALL delete it from the device, start with an empty index and log a warning. A saved index that cannot be read at all SHALL leave the index empty and the status failed with a message; a build SHALL still be possible.

#### Scenario: A damaged index
- **GIVEN** a saved index whose description counts more sections than it holds
- **WHEN** Latent loads
- **THEN** the index is empty, the status says not built yet, and the log has one warning from `vault-index` that the saved index was corrupt

### Requirement: Notes out of scope at load are removed
After loading the saved index, and after Obsidian has read the vault's metadata (for a bounded time), Latent SHALL ask the index scope about every loaded note and SHALL remove, from memory and from the device, every note that is out of scope or that is gone from the vault. A note whose scope is not decided yet SHALL be kept, SHALL NOT be read, and SHALL be decided as soon as Obsidian has read its metadata: removed when out of scope, kept when in scope.

#### Scenario: Rules changed on another device
- **GIVEN** an index saved on a laptop with notes in `Projekte/`, and the exclude rule `folder: Projekte` added on another device and synced
- **WHEN** Latent loads on the laptop
- **THEN** the index holds no note under `Projekte/`, and nothing saved on the laptop holds them

#### Scenario: Metadata late at load
- **GIVEN** an exclude rule `tag: #hr`, and a stored note `a.md` whose metadata Obsidian has not read 30 s after the layout is ready
- **WHEN** the load ends and Obsidian then reads the note's metadata without the tag
- **THEN** `a.md` stays in the index with its vectors, it was never read, and nothing is embedded for it

#### Scenario: Late metadata that excludes
- **GIVEN** the same rule and a stored note `b.md` kept undecided at load
- **WHEN** Obsidian reads its metadata and it has the tag `#hr`
- **THEN** `b.md` is removed from the index and from the device

### Requirement: A save is all or nothing
A crash or reload while the index is being saved on the device SHALL leave either the index as it was before that save or as it is after it, never a mix of both.

#### Scenario: A reload during a save
- **GIVEN** a build is saving its changes
- **WHEN** Obsidian is reloaded before the save ends
- **THEN** the loaded index is the one saved before, complete, or the new one, complete

### Requirement: Loading the saved index reads no note
Loading the saved index at start SHALL NOT read or embed any note. A build started while the saved index is loading SHALL wait for the load to end.

#### Scenario: Build while loading
- **GIVEN** the saved index is still loading
- **WHEN** the user selects "Build index"
- **THEN** the build starts reading notes only after the load has ended, and skips the notes the load brought back unchanged

### Requirement: The status shows the bytes in memory, a missing model and an unsaved index
The status SHALL also give the bytes the index's vectors take in memory, whether the embedding model is missing on the device, and whether the index's latest changes could not be saved on the device; the status line SHALL show them.

#### Scenario: Loading at start
- **GIVEN** an index of 879 sections was saved on the device
- **WHEN** Latent loads
- **THEN** the status is loading until the saved index is read, then ready with its notes, 879 sections and 1.4 MB in memory (879 × 1,536 bytes of vectors)

### Requirement: The index logs its storage on the device
Latent SHALL log with the source `vault-index`: at info, the load of the saved index (notes, sections, bytes in memory, notes removed, duration), a discarded saved index with its reason (layout, model), a re-split planned at load with its reason (chunker, indexed properties), the saves at the end of a build (saves, buckets written, bytes, duration) and a Delete; at warn, the first of a run of failed saves and a corrupt saved index (the kind of failure); at error, a load that failed.

#### Scenario: Load at level info
- **GIVEN** the log level is info and an index was saved on the device
- **WHEN** Latent loads
- **THEN** the log has one info line from `vault-index` with the notes, sections, bytes in memory and the load's duration, and no note path

#### Scenario: Storage full during a long build
- **GIVEN** the log level is info and the device's storage is full
- **WHEN** a build tries to save several times
- **THEN** the log has one warning from `vault-index` that the index could not be saved, and the further failed saves are logged at debug only

#### Scenario: A save fails again after a successful one
- **GIVEN** a failed save was followed by a successful one
- **WHEN** a later save fails
- **THEN** the log has a new warning that the index could not be saved

### Requirement: The end of a build logs what was reused
The info line from `vault-index` at the end of a build SHALL also give the unchanged notes, the reused sections and the bytes in memory.

#### Scenario: A finished build gives what was reused
- **GIVEN** the log level is info
- **WHEN** a build finishes
- **THEN** its info line from `vault-index` also gives the unchanged notes, the reused sections and the bytes in memory, and no note path

### Requirement: The index follows vault changes
When indexing is not paused, Latent SHALL sync a Markdown note after it is created, edited, renamed or its metadata changes: decide its scope first, then read it only when its file changed, and keep the keyword index current with it. When "Index on this device" is also on and the model is ready, the sync SHALL also embed the note, only the sections whose text is new. Events from before Obsidian's layout is ready SHALL be ignored.

#### Scenario: An edited paragraph
- **GIVEN** "Index on this device" is on and an indexed note has five sections
- **WHEN** the user edits a paragraph in one section and stops typing
- **THEN** exactly that section is embedded, the other four keep their vectors, and no other note is read

#### Scenario: A new note
- **WHEN** the user creates a note in scope and writes a paragraph
- **THEN** the note is in the index a few seconds later

#### Scenario: A note skipped for late metadata
- **GIVEN** a sync skipped a note because Obsidian's metadata for it was not current
- **WHEN** Obsidian finishes the note's metadata
- **THEN** the note is read and indexed

#### Scenario: An edit with indexing off
- **GIVEN** "Index on this device" is off
- **WHEN** the user adds the word `Zebrastreifen` to a note in scope and stops typing
- **THEN** a few seconds later a keyword search for `Zebrastreifen` finds the note, and nothing is embedded

### Requirement: Changes are synced two seconds after the last change of a note
A note SHALL be synced 2 s after the last event for that note, unless a caller settles it (then at once). Each note SHALL have its own wait: an event for one note SHALL NOT delay the sync of another. Notes whose wait ends together SHALL be synced in one run. An event that arrives while a run is running SHALL be synced after it.

#### Scenario: A burst of typing
- **WHEN** the user types in one note for 10 s, with a save every second
- **THEN** the note is not read while the user types, and it is synced once, about 2 s after the last save

#### Scenario: Two notes
- **WHEN** the user edits note A, then 1.5 s later note B
- **THEN** A is synced about 2 s after its edit, without waiting for B

### Requirement: Removals and moves do not wait for a run
When a note's 2 s have passed and it is gone from the vault or out of scope, Latent SHALL remove it from the index and save the removal, without reading anything and without the model, also while indexing is paused or switched off on this device or the model is missing. A rename SHALL be applied the same way. A note whose scope is not decided yet SHALL be kept.

#### Scenario: A note deleted while paused
- **GIVEN** indexing is paused and the index holds `Notes/a.md`
- **WHEN** the user deletes `Notes/a.md`
- **THEN** about 2 s later the index no longer holds it, also after a restart

#### Scenario: A note moved into an excluded folder with indexing off
- **GIVEN** "Index on this device" is off, "Exclude rules" holds `folder: Privat` and the index holds `Notes/a.md`
- **WHEN** the user moves it to `Privat/a.md`
- **THEN** the index holds neither path, and nothing of it is saved on the device

### Requirement: A rename keeps unchanged vectors
When a note is renamed or moved and its new path is in scope, its stored sections SHALL move to the new path and the old path SHALL be gone, in the same save. Sections whose embedded text is unchanged SHALL keep their vectors; a rename that changes the file name changes the title in every section's header, so those sections SHALL be embedded again when indexing runs. A moved folder SHALL behave as a move of each note in it.

#### Scenario: A folder moved
- **GIVEN** the folder `Projekte/` holds 12 indexed notes
- **WHEN** the user moves it into `Archiv/`
- **THEN** the index holds the 12 notes under `Archiv/Projekte/`, none under `Projekte/`, and nothing is read or embedded

#### Scenario: A file renamed
- **GIVEN** an indexed note `Lakehouse.md` with three sections
- **WHEN** the user renames it to `Data Lakehouse.md`
- **THEN** the index holds the note only under its new path, and its three sections are embedded again with the new title

#### Scenario: Renamed out of scope
- **GIVEN** "Exclude rules" holds `folder: Privat`
- **WHEN** the user moves the indexed note `Notes/a.md` to `Privat/a.md`
- **THEN** the index holds neither path

### Requirement: The index starts on its own when it can
When indexing is not paused, a reconcile SHALL start on its own after the saved index is loaded at start, when the model becomes ready (download or import finished), when "Index on this device" is switched on or off, on Resume, and after a scope change. It SHALL embed only when "Index on this device" is on and the model is completely stored on the device; otherwise it SHALL only keep the keyword index current. Nothing SHALL start on its own while indexing is paused.

#### Scenario: Start with an index
- **GIVEN** "Index on this device" is on and an index of 219 notes is saved
- **WHEN** Obsidian starts and no note changed since the index was saved
- **THEN** a reconcile runs on its own, reads each note in scope once for the keyword index, embeds nothing and does not load the model

#### Scenario: The model is downloaded
- **GIVEN** "Index on this device" is on and the model is missing
- **WHEN** the user downloads the model in the "Embedding model" group
- **THEN** a reconcile that embeds starts on its own when the download is complete

#### Scenario: Switched on
- **GIVEN** "Index on this device" is off on a phone with the model
- **WHEN** the user switches it on
- **THEN** a reconcile that embeds starts on its own

### Requirement: A reconcile catches what events missed
While indexing is not paused, Latent SHALL run a reconcile every 30 minutes: it SHALL decide the scope of every note, read only notes whose modification time or size changed since they were stored or that the keyword index lacks, add new notes, and remove notes that are gone or out of scope. It SHALL embed only while "Index on this device" is on and the model is on the device. The timer SHALL stop when the plugin unloads.

#### Scenario: A change made while Obsidian was closed
- **GIVEN** "Index on this device" is on, an index is saved, and a sync tool changed one note while Obsidian was closed
- **WHEN** Obsidian starts
- **THEN** the start reconcile reads every note in scope once for the keyword index, embeds only the changed note, and loads the model only for it

#### Scenario: A missed event
- **GIVEN** a note changed without an event reaching Latent
- **WHEN** 30 minutes pass
- **THEN** the reconcile reads and indexes that note

### Requirement: Indexing on this device can be switched off
The "Index" group SHALL have the toggle "Index on this device" (on or off). Its default SHALL be on in the desktop app and off in the mobile app. It SHALL be kept on this device for this vault only, never in the plugin's data file, so syncing the vault does not carry it. Off SHALL stop embedding on its own, also in a running automatic run after its batch in flight, and SHALL keep the stored index, which still loads at start. Switching it on SHALL start a reconcile.

#### Scenario: A phone by default
- **GIVEN** Latent was never set up on a phone
- **WHEN** Latent loads on the phone
- **THEN** "Index on this device" is off, nothing is embedded on its own, and an edit reaches only the keyword index

#### Scenario: Not carried by sync
- **GIVEN** "Index on this device" is switched off on a laptop
- **WHEN** the vault syncs to a desktop where it is on
- **THEN** it stays on on the desktop, and the plugin's data file holds no value for it

#### Scenario: Off on desktop
- **GIVEN** "Index on this device" is on and an index is built
- **WHEN** the user switches it off and edits a note
- **THEN** the edit is not embedded, the keyword index follows it, the index keeps its notes, "Build index" still updates it, and the setting is still off after a restart

### Requirement: Indexing can be paused until restart
The user SHALL be able to pause indexing with "Pause" in the "Index" group or the command "Pause indexing", and to resume it with "Resume" or "Resume indexing". Each command SHALL be offered only when it applies. Pause SHALL stop a running run after the batch in flight; edits while paused SHALL NOT be read; Resume SHALL start a reconcile. A pause SHALL last until Resume or a restart and SHALL NOT be stored.

#### Scenario: Pause during a run
- **GIVEN** a reconcile is running
- **WHEN** the user runs "Pause indexing"
- **THEN** the run stops after the batch in flight, the notes completed stay in the index, and the status line says indexing is paused until Obsidian restarts

#### Scenario: Edits while paused
- **GIVEN** indexing is paused
- **WHEN** the user edits a note, then runs "Resume indexing"
- **THEN** the note is not read while paused, and the reconcile after Resume indexes it

#### Scenario: Only what applies is offered
- **GIVEN** "Index on this device" is on and indexing is not paused
- **WHEN** the user opens the command palette and the "Index" group
- **THEN** "Pause indexing" and "Pause" are offered, and "Resume indexing" and "Resume" are not; with "Index on this device" off, neither is offered

#### Scenario: Restart while paused
- **GIVEN** indexing is paused
- **WHEN** Obsidian is restarted
- **THEN** indexing is not paused, and the start reconcile runs

#### Scenario: Build by hand while paused
- **GIVEN** indexing is paused
- **WHEN** the user selects "Build index"
- **THEN** one reconcile runs, and indexing is still paused afterwards

### Requirement: Automatic runs open no notice
A run that started on its own SHALL open no notice; the status line SHALL show its progress. The one exception SHALL be a run that starts on its own into an empty index while notes are in scope and that embeds: it SHALL show the build notice, at most once until Obsidian restarts, so the user sees why the device is busy. A run that only keeps the keyword index current SHALL never open a notice.

#### Scenario: An edit synced on its own
- **WHEN** the user edits a note and its sync runs
- **THEN** no notice opens, and the status line shows the progress while the sync runs

#### Scenario: The first automatic build after a Delete
- **GIVEN** "Index on this device" is on and the user deleted the index on this device
- **WHEN** Obsidian is restarted and the start reconcile builds the index
- **THEN** one notice shows its progress and outcome, and later automatic runs open none

#### Scenario: A phone without the model
- **GIVEN** a phone with "Index on this device" off, no model and no saved index
- **WHEN** Latent loads and reads the notes in scope for the keyword index
- **THEN** no notice opens

### Requirement: A failed automatic run is not retried at once
When a run that started on its own fails (the model cannot be loaded, batches cannot be embedded, or an unexpected error), Latent SHALL set the status to failed with the message and log it, SHALL open no notice (the one notice of the first automatic build into an empty index MAY end with the failure), and SHALL NOT start another run because of the failure. The next run SHALL start only on the next event, the next 30-minute reconcile or the user's action.

#### Scenario: A model that cannot load
- **GIVEN** "Index on this device" is on and the stored model cannot be loaded
- **WHEN** an edit is synced
- **THEN** the status line says the model could not be loaded, no notice opens, and no further run starts until the next edit or the next reconcile

#### Scenario: A failing first build into an empty index
- **GIVEN** "Index on this device" is on, the index is empty, notes are in scope and the stored model cannot be loaded
- **WHEN** the start reconcile fails and later an edit is synced
- **THEN** the start reconcile's notice ends with the failure, and no further notice opens until Obsidian restarts

### Requirement: A run with nothing to embed does not load the model
A run SHALL load the embedding model only when it has a text to embed. A run in which every note is unchanged, removed, moved with all its vectors, or has all its vectors stored SHALL NOT load the model.

#### Scenario: A folder moved after a restart
- **GIVEN** the model is not loaded yet in this session
- **WHEN** the user moves a folder of indexed notes
- **THEN** the index follows the move and the model is not loaded

### Requirement: The status shows when the index is paused or not kept up to date
The status SHALL also give whether indexing is paused, whether "Index on this device" is off, and, while a run is running, whether it was started by hand or on its own. The status line SHALL say that indexing is paused until Obsidian restarts while paused, that semantic search is not kept up to date on this device but keyword search is while "Index on this device" is off, and that the index is being updated rather than built during a run that started on its own.

#### Scenario: Off on this device
- **GIVEN** "Index on this device" is off and the index holds 219 notes
- **WHEN** the user opens the "Index" group
- **THEN** the status line says the index holds 219 notes, that semantic search is not kept up to date on this device and that keyword search is

#### Scenario: An automatic run in the status line
- **GIVEN** the settings tab is open
- **WHEN** a reconcile starts on its own
- **THEN** the status line says the index is being updated, not built, with the notes done of the notes to index

### Requirement: The index logs its automatic runs
Latent SHALL log from `vault-index` at info: each run that starts on its own with its reason (load, model ready, device on or off, resume, scope change, interval), the end of a reconcile that changed the saved index (notes read, sections embedded, removed, moved, time), pause, resume and each switch of "Index on this device"; at error a failed automatic run with its reason. A run that only kept the keyword index current SHALL end at debug. No info or error line SHALL hold a note path.

#### Scenario: A start reconcile that finds nothing
- **GIVEN** the log level is info and no note changed since the index was saved
- **WHEN** Obsidian starts and the start reconcile reads every note in scope for the keyword index
- **THEN** the log has one info line from `vault-index` that a run started with the reason load, no info line for its end, and no note path

#### Scenario: Pause at level info
- **GIVEN** the log level is info
- **WHEN** the user pauses and resumes indexing
- **THEN** the log has one info line for the pause and one for the resume, from `vault-index`

### Requirement: The index logs its syncs at debug
Latent SHALL log with the source `vault-index` at debug: each sync of event changes (notes synced, removed, moved, read, sections embedded, duration), a reconcile that changed nothing, when the reconcile timer is set and cleared, and when notes a caller settles are moved past their wait (the count of notes). A path SHALL appear only at debug and only for an in-scope note that could not be indexed.

#### Scenario: An edit at level debug
- **GIVEN** the log level is debug
- **WHEN** the user edits one note and its sync runs
- **THEN** the log has one debug line from `vault-index` with the counts of the sync and its duration, and no note path or text

#### Scenario: A settle at level debug
- **GIVEN** the log level is debug
- **WHEN** a caller settles two changed notes
- **THEN** the log has one debug line from `vault-index` with the count 2 for the notes moved forward, and no note path

### Requirement: A keyword index follows the vault on every device
Latent SHALL keep a keyword index of the sections of every note in scope, on desktop and on mobile, with or without the model and whatever "Index on this device" says. After a start it SHALL read each note in scope once for it, without embedding. A run that embeds SHALL first put the notes the keyword index lacks into it, before it embeds. Edits, renames, moves, removals and scope changes SHALL reach it as they reach the stored index; while indexing is paused, no note SHALL be read for it.

#### Scenario: A note leaves scope
- **GIVEN** a note `Notes/a.md` in the keyword index
- **WHEN** the user moves it to `Privat/a.md` while "Exclude rules" holds `folder: Privat`
- **THEN** a keyword search finds it under neither path

#### Scenario: A folder moved
- **GIVEN** the folder `Projekte/` holds 12 notes in the keyword index
- **WHEN** the user moves it into `Archiv/`
- **THEN** keyword hits for those notes carry paths under `Archiv/Projekte/`, and nothing is read for the move

#### Scenario: Paused
- **GIVEN** indexing is paused
- **WHEN** the user adds a new word to a note
- **THEN** a keyword search does not find the note by it until indexing is resumed

#### Scenario: Keyword search during the first build
- **GIVEN** an empty saved index, the model on the device and "Index on this device" on
- **WHEN** Obsidian starts and the start reconcile embeds
- **THEN** a keyword search finds every note in scope before the embedding ends, and the response is no longer `partial`

### Requirement: The keyword index is never stored on the device
The keyword index SHALL be held in memory only: nothing of it and no note text SHALL be written to the device's storage, the vault or the plugin's folder. It SHALL be built again after each start.

#### Scenario: Nothing stored
- **WHEN** the keyword index has read every note in scope
- **THEN** no keyword data and no note text is written to the vault, `.obsidian/`, the plugin folder or the device's storage, and the index saved in the device's storage holds no keyword data or note text

### Requirement: A cancel lets keyword search read the vault first
When the user cancels a reconcile while the keyword index has not read the vault since Obsidian started, the run SHALL stop embedding after the batch in flight, SHALL then read the notes in scope that the keyword index lacks or holds older, for keywords only (nothing embedded or stored), and SHALL end as cancelled. Pause, turning off "Index on this device", a scope change, unloading and a cancel once the keyword index has read the vault SHALL stop at once.

#### Scenario: Cancel the first run after a start
- **GIVEN** Obsidian started, the keyword index has not read the vault, and the run after the load is reading notes for keywords
- **WHEN** the user selects "Cancel"
- **THEN** nothing more is embedded, the keyword index reads the remaining notes in scope, the run ends cancelled, no run starts at once, and keyword search finds notes

#### Scenario: Pause during the first run after a start
- **GIVEN** Obsidian started, the keyword index has not read the vault, and the run after the load is running
- **WHEN** the user selects "Pause"
- **THEN** the run stops after the batch in flight, and the keyword index reads the remaining notes only after "Resume"

### Requirement: A note a caller settles skips the two-second wait
When a caller settles notes and indexing is not paused, Latent SHALL sync each named in-scope note that is behind at once, through the same runs as any sync: a note still in its 2 s wait SHALL be synced without finishing the wait, and a note with no event yet SHALL be queued. A later event for such a note SHALL NOT push its sync back until it is synced. A pending rename SHALL be applied as a rename.

#### Scenario: Settled right after a write
- **GIVEN** a caller wrote `Wiki/Lakehouse.md` and its 2 s wait has started
- **WHEN** the caller settles it
- **THEN** the note is synced without waiting for the rest of the 2 s, and other notes still wait their 2 s

#### Scenario: No event has arrived yet
- **GIVEN** `Notes/a.md` changed on disk and no vault event for it has reached Latent
- **WHEN** a caller settles it
- **THEN** the note is synced at once

#### Scenario: Paused
- **GIVEN** indexing is paused
- **WHEN** a caller settles a changed note
- **THEN** nothing is read and no run starts

#### Scenario: A renamed note
- **GIVEN** `Notes/a.md` was renamed to `Notes/b.md` and the rename waits its 2 s
- **WHEN** a caller settles `Notes/b.md`
- **THEN** the rename is applied at once and unchanged vectors stay as for any rename
