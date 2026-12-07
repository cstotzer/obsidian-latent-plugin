# Spec Delta: vault-index

## MODIFIED Requirements

### Requirement: A build needs the downloaded model
When the embedding model is not completely stored on the device, a build SHALL NOT start. Latent SHALL say that the model must first be downloaded or imported in the "Embedding model" group, and SHALL NOT download anything. The saved index SHALL be kept unchanged.

#### Scenario: Model missing
- **GIVEN** the embedding model is not downloaded
- **WHEN** the user selects "Build index"
- **THEN** no note is read, nothing is downloaded, the saved index is unchanged, and Latent says to download or import the model in the "Embedding model" group first

### Requirement: A build can be cancelled
The user SHALL be able to cancel a running build with "Cancel" in the "Index" group. A cancelled build SHALL stop after the batch in flight. Notes whose sections were all embedded SHALL stay in the index and SHALL be saved on the device; a note with only some sections embedded SHALL NOT be stored, and the version of it saved before the build, if any, SHALL stay as it was.

#### Scenario: Cancel
- **GIVEN** a build is running
- **WHEN** the user selects "Cancel"
- **THEN** the build stops after the batch in flight, the status says it was cancelled, and the index holds the notes completed before the cancel

#### Scenario: Cancel, then restart Obsidian
- **GIVEN** a build was cancelled after 42 notes were completed
- **WHEN** Obsidian is restarted
- **THEN** the loaded index holds those 42 notes

### Requirement: A scope change removes notes that left scope
When the index scope announces a change, Latent SHALL remove from the index at once every note that is no longer in scope, SHALL remove them from the index saved on the device, and SHALL cancel a running build. Notes that entered scope SHALL NOT be indexed until the next build; the status SHALL show how many notes in scope are not indexed.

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
The settings tab SHALL have a group "Index" with a status line, "Build index", "Cancel" and "Delete index on this device", the same on desktop and mobile. "Build index" SHALL be shown while no build runs and SHALL use the call-to-action style; "Cancel" SHALL be shown only while a build runs and SHALL use the default style. The status line SHALL follow the status while the tab is open. The group SHALL hold no setting.

#### Scenario: Open the group on a phone
- **WHEN** the user opens Latent's settings on a phone
- **THEN** the "Index" group shows the status line, "Build index" and "Delete index on this device", as on desktop

#### Scenario: During a build
- **GIVEN** the settings tab is open
- **WHEN** the user selects "Build index"
- **THEN** "Build index" is hidden, "Cancel" is shown, and the status line shows the progress as it rises

### Requirement: A build shows its progress in a notice
While a build runs, Latent SHALL show one notice with the progress (notes done of notes to index), whoever started the build, and SHALL end it with the outcome: finished with the notes and sections in the index after the build and, when not zero, the notes left unchanged; cancelled; or failed with the message.

#### Scenario: Build from the command
- **WHEN** the user runs "Build the index"
- **THEN** a notice shows the progress and, at the end, the number of notes and sections indexed

#### Scenario: Build with nothing changed
- **GIVEN** the index holds 226 notes and 879 sections and no note changed since it was built
- **WHEN** the user builds the index again
- **THEN** the notice ends with 226 notes and 879 sections and says that 226 notes were unchanged, not that 0 notes were indexed

### Requirement: Index logs never carry note content or out-of-scope paths
No log line of the index or of its storage on the device SHALL hold a note's text, a section's body, a heading or an embedded text, at any level. The path of a note that is out of scope or not decided yet SHALL NOT be logged at any level; such notes SHALL only be counted. Log lines about storage on the device (load, saves, failures, Delete) SHALL hold no note path at any level.

#### Scenario: An excluded note at level debug
- **GIVEN** the log level is debug and "Exclude rules" holds `folder: Privat`
- **WHEN** the user builds the index
- **THEN** no log line contains `Privat` or the text of any note

#### Scenario: Saves and load at level debug
- **GIVEN** the log level is debug
- **WHEN** the user builds the index and restarts Obsidian
- **THEN** no log line about saving or loading the index contains a note path, a heading or the text of any note

## ADDED Requirements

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
A build SHALL decide the scope of every note first (ADR 0004). A note in scope whose modification time and size are the ones stored with it SHALL NOT be read or embedded again and SHALL be counted as unchanged, unless the chunker version or "Indexed properties" changed since it was stored.

#### Scenario: A second build
- **GIVEN** the index was just built and no note changed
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
The user SHALL be able to delete the index on the device with "Delete index on this device" in the "Index" group (always shown, in the warning style), after confirming in a dialog, and with the command "Delete the index on this device". Delete SHALL cancel a running build, remove everything of the index from the device and from memory, and set the status to not built. It SHALL NOT touch the model files, the settings or any note. A full rebuild is Delete followed by Build.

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

### Requirement: Without the model the index is kept and the status says so
When the embedding model is not completely stored on the device, Latent SHALL still load and keep the saved index, and its status line SHALL say that semantic search is not available on this device until the model is downloaded or imported. Removing the model SHALL NOT change the saved index.

#### Scenario: Model removed after a build
- **GIVEN** an index was built and saved on the device
- **WHEN** the user removes the model in the "Embedding model" group and restarts Obsidian
- **THEN** the index is loaded with its notes and sections, and the status line says that semantic search is not available until the model is downloaded or imported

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
After loading the saved index, and after Obsidian has read the vault's metadata (for a bounded time), Latent SHALL ask the index scope about every loaded note and SHALL remove, from memory and from the device, every note that is not in scope (a note whose scope is not decided yet included) or that is gone from the vault.

#### Scenario: Rules changed on another device
- **GIVEN** an index saved on a laptop with notes in `Projekte/`, and the exclude rule `folder: Projekte` added on another device and synced
- **WHEN** Latent loads on the laptop
- **THEN** the index holds no note under `Projekte/`, and nothing saved on the laptop holds them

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
