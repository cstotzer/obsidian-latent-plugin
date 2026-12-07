## RENAMED Requirements

- FROM: `### Requirement: The index is built on the user's action`
- TO: `### Requirement: A build runs on the user's action or on its own`

## MODIFIED Requirements

### Requirement: A build runs on the user's action or on its own
The index SHALL be built when the user selects "Build index" in the "Index" settings group or runs the command "Build the index", on desktop and on mobile. Other runs SHALL start only as the sync requirements say. A build SHALL wait for Obsidian to read the vault's metadata before it reads notes, for a bounded time; a note whose metadata is still not read after the wait SHALL NOT be read and SHALL be counted as skipped. While a build runs, starting another SHALL NOT start a second build.

#### Scenario: Nothing at load
- **GIVEN** "Index on this device" is off
- **WHEN** Latent loads
- **THEN** no note is read and nothing is embedded until the user starts a build

#### Scenario: Build from the command on a phone
- **GIVEN** the model is downloaded on a phone and "Index on this device" is off
- **WHEN** the user runs "Build the index"
- **THEN** every note in scope is indexed as on desktop, and afterwards nothing is indexed on its own

#### Scenario: Build twice
- **GIVEN** a build by hand is running
- **WHEN** the user runs "Build the index" again
- **THEN** no second build starts, and a notice says a build is running

#### Scenario: Build while an automatic reconcile runs
- **GIVEN** an automatic reconcile is running
- **WHEN** the user selects "Build index"
- **THEN** no second run starts, and the running one shows its progress in a notice from then on

### Requirement: A build needs the downloaded model
When the embedding model is not completely stored on the device, a build SHALL NOT start. Latent SHALL say that the model must first be downloaded or imported in the "Embedding model" group, and SHALL NOT download anything. The saved index SHALL be kept unchanged. A run that would start on its own SHALL NOT start either, and SHALL say nothing beyond the status line's "model missing" sentence.

#### Scenario: Model missing
- **GIVEN** the embedding model is not downloaded
- **WHEN** the user selects "Build index"
- **THEN** no note is read, nothing is downloaded, the saved index is unchanged, and Latent says to download or import the model in the "Embedding model" group first

#### Scenario: Model missing at start
- **GIVEN** "Index on this device" is on, an index is saved and the model is not on the device
- **WHEN** Latent loads
- **THEN** the index is loaded, no run starts, no notice opens, and the status line says semantic search is not available until the model is downloaded or imported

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

### Requirement: The index logs counts and failures
Latent SHALL log with the source `vault-index`: at info, the start of a build by hand or a reconcile on its own (with reason), its end when by hand or when it changed something (notes, sections, skipped notes by reason, cut texts, duration, sections per second), a cancel, each removal after a scope change; at warn, a failing note or batch (counts, kind); at error, a failed build. A reconcile on its own that changed nothing SHALL end at debug. A failed note's path SHALL be logged at debug only.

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

## ADDED Requirements

### Requirement: The index follows vault changes
When "Index on this device" is on, indexing is not paused and the model is ready, Latent SHALL sync a Markdown note after it is created, edited, renamed or its metadata changes: decide its scope first, then read and embed it only when its file changed, embedding only sections whose text is new. Events from before Obsidian's layout is ready SHALL be ignored.

#### Scenario: An edited paragraph
- **GIVEN** an indexed note with five sections
- **WHEN** the user edits a paragraph in one section and stops typing
- **THEN** exactly that section is embedded, the other four keep their vectors, and no other note is read

#### Scenario: A new note
- **WHEN** the user creates a note in scope and writes a paragraph
- **THEN** the note is in the index a few seconds later

#### Scenario: A note skipped for late metadata
- **GIVEN** a sync skipped a note because Obsidian's metadata for it was not current
- **WHEN** Obsidian finishes the note's metadata
- **THEN** the note is read and indexed

### Requirement: Changes are synced two seconds after the last change of a note
A note SHALL be synced 2 s after the last event for that note. Each note SHALL have its own wait: an event for one note SHALL NOT delay the sync of another. Notes whose wait ends together SHALL be synced in one run. An event that arrives while a run is running SHALL be synced after it.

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
When "Index on this device" is on, indexing is not paused and the model is completely stored on the device, a reconcile SHALL start on its own: after the saved index is loaded at start, when the model becomes ready (download or import finished), when "Index on this device" is switched on, on Resume, and after a scope change. Nothing SHALL start on its own while the model is missing, "Index on this device" is off or indexing is paused.

#### Scenario: Start with an index
- **GIVEN** "Index on this device" is on and an index of 219 notes is saved
- **WHEN** Obsidian starts and no note changed since the index was saved
- **THEN** a reconcile runs on its own, reads no note, embeds nothing and does not load the model

#### Scenario: The model is downloaded
- **GIVEN** "Index on this device" is on and the model is missing
- **WHEN** the user downloads the model in the "Embedding model" group
- **THEN** a reconcile starts on its own when the download is complete

#### Scenario: Switched on
- **GIVEN** "Index on this device" is off on a phone with the model
- **WHEN** the user switches it on
- **THEN** a reconcile starts on its own

### Requirement: A reconcile catches what events missed
While "Index on this device" is on and indexing is not paused, Latent SHALL run a reconcile every 30 minutes: it SHALL decide the scope of every note, read only notes whose modification time or size changed since they were stored, add new notes, and remove notes that are gone or out of scope. The timer SHALL stop when the plugin unloads.

#### Scenario: A change made while Obsidian was closed
- **GIVEN** "Index on this device" is on, and a sync tool changed one note while Obsidian was closed
- **WHEN** Obsidian starts
- **THEN** the start reconcile reads and embeds that note, and no other note is read

#### Scenario: A missed event
- **GIVEN** a note changed without an event reaching Latent
- **WHEN** 30 minutes pass
- **THEN** the reconcile reads and indexes that note

### Requirement: Indexing on this device can be switched off
The "Index" group SHALL have the toggle "Index on this device" (on or off). Its default SHALL be on in the desktop app and off in the mobile app. It SHALL be kept on this device for this vault only, never in the plugin's data file, so syncing the vault does not carry it. Off SHALL stop every run that starts on its own, including a running one after its batch in flight, and SHALL keep the stored index, which still loads at start. Switching it on SHALL start a reconcile.

#### Scenario: A phone by default
- **GIVEN** Latent was never set up on a phone
- **WHEN** Latent loads on the phone
- **THEN** "Index on this device" is off, no run starts on its own, and an edit is not synced

#### Scenario: Not carried by sync
- **GIVEN** "Index on this device" is switched off on a laptop
- **WHEN** the vault syncs to a desktop where it is on
- **THEN** it stays on on the desktop, and the plugin's data file holds no value for it

#### Scenario: Off on desktop
- **GIVEN** "Index on this device" is on and an index is built
- **WHEN** the user switches it off and edits a note
- **THEN** the edit is not synced, the index keeps its notes, "Build index" still updates it, and the setting is still off after a restart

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
A run that started on its own SHALL open no notice; the status line SHALL show its progress. The one exception SHALL be a run that starts on its own into an empty index while notes are in scope: it SHALL show the build notice, at most once until Obsidian restarts, so the user sees why the device is busy.

#### Scenario: An edit synced on its own
- **WHEN** the user edits a note and its sync runs
- **THEN** no notice opens, and the status line shows the progress while the sync runs

#### Scenario: The first automatic build after a Delete
- **GIVEN** "Index on this device" is on and the user deleted the index on this device
- **WHEN** Obsidian is restarted and the start reconcile builds the index
- **THEN** one notice shows its progress and outcome, and later automatic runs open none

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
The status SHALL also give whether indexing is paused, whether "Index on this device" is off, and, while a run is running, whether it was started by hand or on its own. The status line SHALL say that indexing is paused until Obsidian restarts while paused, that the index is not kept up to date on this device while "Index on this device" is off, and that the index is being updated rather than built during a run that started on its own.

#### Scenario: Off on this device
- **GIVEN** "Index on this device" is off and the index holds 219 notes
- **WHEN** the user opens the "Index" group
- **THEN** the status line says the index holds 219 notes and is not kept up to date on this device

#### Scenario: An automatic run in the status line
- **GIVEN** the settings tab is open
- **WHEN** a reconcile starts on its own
- **THEN** the status line says the index is being updated, not built, with the notes done of the notes to index

### Requirement: The index logs its automatic runs
Latent SHALL log with the source `vault-index` at info: each run that starts on its own with its reason (load, model ready, device on, resume, scope change, interval), the end of a reconcile that changed something (notes read, sections embedded, removed, moved, duration), pause, resume and each switch of "Index on this device"; and at error a failed automatic run with its reason. No info or error line SHALL hold a note path.

#### Scenario: A start reconcile that finds nothing
- **GIVEN** the log level is info and no note changed since the index was saved
- **WHEN** Obsidian starts
- **THEN** the log has one info line from `vault-index` that a run started with the reason load, no info line for its end, and no note path

#### Scenario: Pause at level info
- **GIVEN** the log level is info
- **WHEN** the user pauses and resumes indexing
- **THEN** the log has one info line for the pause and one for the resume, from `vault-index`

### Requirement: The index logs its syncs at debug
Latent SHALL log with the source `vault-index` at debug: each sync of event changes (notes synced, removed, moved, read, sections embedded, duration), a reconcile that changed nothing, and when the reconcile timer is set and cleared. A path SHALL appear only at debug and only for an in-scope note that could not be indexed.

#### Scenario: An edit at level debug
- **GIVEN** the log level is debug
- **WHEN** the user edits one note and its sync runs
- **THEN** the log has one debug line from `vault-index` with the counts of the sync and its duration, and no note path or text
