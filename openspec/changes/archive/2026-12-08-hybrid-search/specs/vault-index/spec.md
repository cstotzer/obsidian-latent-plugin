## MODIFIED Requirements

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

## ADDED Requirements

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
