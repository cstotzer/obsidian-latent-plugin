## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: Changes are synced two seconds after the last change of a note
A note SHALL be synced 2 s after the last event for that note, unless a caller settles it (then at once). Each note SHALL have its own wait: an event for one note SHALL NOT delay the sync of another. Notes whose wait ends together SHALL be synced in one run. An event that arrives while a run is running SHALL be synced after it.

#### Scenario: A burst of typing
- **WHEN** the user types in one note for 10 s, with a save every second
- **THEN** the note is not read while the user types, and it is synced once, about 2 s after the last save

#### Scenario: Two notes
- **WHEN** the user edits note A, then 1.5 s later note B
- **THEN** A is synced about 2 s after its edit, without waiting for B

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
