## ADDED Requirements

### Requirement: A cancel lets keyword search read the vault first
When the user cancels a reconcile while the keyword index has not read the vault since Obsidian started, the run SHALL stop embedding after the batch in flight, SHALL then read the notes in scope that the keyword index lacks or holds older, for keywords only (nothing embedded or stored), and SHALL end as cancelled. Pause, turning off "Index on this device", a scope change, unloading and a later cancel SHALL stop at once.

#### Scenario: Cancel the first run after a start
- **GIVEN** Obsidian started, the keyword index has not read the vault, and the run after the load is reading notes for keywords
- **WHEN** the user selects "Cancel"
- **THEN** nothing more is embedded, the keyword index reads the remaining notes in scope, the run ends cancelled, no run starts at once, and keyword search finds notes

#### Scenario: Pause during the first run after a start
- **GIVEN** Obsidian started, the keyword index has not read the vault, and the run after the load is running
- **WHEN** the user selects "Pause"
- **THEN** the run stops after the batch in flight, and the keyword index reads the remaining notes only after "Resume"

## MODIFIED Requirements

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
- **THEN** the run stops after the batch in flight, the notes completed stay in the index, the keyword index holds every note in scope, no run starts at once, and the next edit of a note is synced as usual
