## ADDED Requirements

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
