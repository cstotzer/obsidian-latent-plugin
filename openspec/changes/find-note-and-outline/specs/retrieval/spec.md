## ADDED Requirements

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

## MODIFIED Requirements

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

### Requirement: An invalid related or read request is refused
A related call or section read SHALL be refused with `invalid-argument` when its target or locator, `limit`, `level`, filter, `maxChars` or `outline` is not one the requirements allow, including a target with more or less than one kind, free text that is empty or longer than 10,000 characters, and an `outline` that is not `true` or `false`.

#### Scenario: Two kinds of target
- **WHEN** a related call runs with the target `{ "path": "a.md", "text": "x" }`
- **THEN** it is refused with the code `invalid-argument`

#### Scenario: An outline that is not a boolean
- **WHEN** a section is read with `outline: 'yes'`
- **THEN** it is refused with the code `invalid-argument`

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
