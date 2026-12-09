## ADDED Requirements

### Requirement: A note's links come from Obsidian's link graph
A links call for a note SHALL answer the notes it links to (outgoing) and the notes that link to it (backlinks), as Obsidian's link graph holds them. Each hit SHALL carry the note's path, its title (the file name without `.md`), its link text, `mentions` (how often the source links it, or it links the source), `degree` and `hub`. A note that the source links and that links the source SHALL appear once in each direction.

#### Scenario: Outgoing links and backlinks
- **GIVEN** `Notes/Lakehouse.md` links `[[Pipeline]]` twice and `[[Plain]]` once, and `Projects/Plan.md` links `[[Lakehouse]]` once
- **WHEN** a plugin asks for the links of `Notes/Lakehouse.md`
- **THEN** the outgoing hits are `Notes/Pipeline.md` with `mentions` 2 and `Notes/Plain.md` with `mentions` 1, and the backlinks hold `Projects/Plan.md` with `mentions` 1

#### Scenario: A note linked both ways
- **GIVEN** `Notes/Lakehouse.md` links `[[Pipeline]]` and `Notes/Pipeline.md` links `[[Lakehouse]]`
- **WHEN** a plugin asks for the links of `Notes/Lakehouse.md` in both directions
- **THEN** `Notes/Pipeline.md` is one outgoing hit and one backlink

### Requirement: Only notes are neighbours
A neighbour SHALL be a Markdown note. A link that resolves to an attachment, a canvas or any other file that is not a Markdown note SHALL be left out of the hits and the totals, and SHALL NOT count as unresolved; a link to an attachment that does not exist resolves to no file and SHALL count as unresolved. A link from a note to itself SHALL be left out. An embed (`![[…]]`) SHALL count as a link.

#### Scenario: An attachment and a self-link
- **GIVEN** `Notes/Lakehouse.md` embeds `![[diagram.png]]`, links `[[Lakehouse#Operations]]`, embeds `![[Pipeline]]` and embeds `![[gone.png]]`, and no file `gone.png` exists
- **WHEN** a plugin asks for its outgoing links
- **THEN** no hit names `diagram.png`, `gone.png` or `Notes/Lakehouse.md`, `diagram.png` is not in `unresolved`, `gone.png` is in `unresolved`, and `Notes/Pipeline.md` is a hit

### Requirement: A links call answers per direction within its limit
A links call SHALL take a direction, `out`, `in` or `both` (default `both`), and a limit of 1 to 100 (default 20). Each asked direction SHALL return at most `limit` hits, and SHALL report its total: how many neighbours it has after the index scope, the call's filter and its search scope, before the limit. A direction that was not asked SHALL answer an empty list and a total of 0.

#### Scenario: More backlinks than the limit
- **GIVEN** 35 notes in scope link `Notes/Lakehouse.md`
- **WHEN** a plugin asks for its backlinks with `direction` `in` and no limit
- **THEN** it gets 20 backlinks, the backlink total 35, no outgoing hit and the outgoing total 0

#### Scenario: Outgoing only
- **WHEN** a plugin asks for the links of `Notes/Lakehouse.md` with `direction` `out` and `limit` 1
- **THEN** it gets at most one outgoing hit, the outgoing total of all its in-scope outgoing neighbours, and no backlink

### Requirement: Unresolved links are listed from the source note
A links call that asks for outgoing links SHALL list the link texts written in the source note that resolve to no file, each with how often it is written, most first and then by text, at most `limit` of them, with their total. A link text SHALL come only from a source note in scope. A call with `direction` `in` SHALL answer an empty list and a total of 0. Unresolved link texts SHALL NOT be narrowed by the call's filter or search scope, as they name no note.

#### Scenario: A missing page
- **GIVEN** `Notes/Lakehouse.md` links `[[Missing page]]` twice and `[[Other gap]]` once, and no file resolves either
- **WHEN** a plugin asks for its links
- **THEN** `unresolved` is `Missing page` with 2, then `Other gap` with 1, and their total is 2

### Requirement: Links are ordered by mentions and hubs come last
Without a query, the hits of each direction SHALL be ordered by `mentions`, most first, then by path. A hub SHALL come after every neighbour that is not a hub, in the same order among hubs.

#### Scenario: Order without a query
- **GIVEN** `Notes/Lakehouse.md` links `Notes/Pipeline.md` three times, `Notes/Plain.md` once and the hub `Index.md` five times
- **WHEN** a plugin asks for its outgoing links
- **THEN** the hits come in the order `Notes/Pipeline.md`, `Notes/Plain.md`, `Index.md`

### Requirement: A hub is a note with thirty or more neighbours
A neighbour's `degree` SHALL be the number of distinct Markdown notes in the index scope that it links to or that link to it, itself left out. It SHALL count neither excluded nor undecided notes, and SHALL NOT depend on the call's filter or search scope. `hub` SHALL be true exactly when `degree` is 30 or more. The threshold SHALL be fixed; there is no setting for it.

#### Scenario: An index note
- **GIVEN** `Index.md` links 40 notes, 12 of them in the excluded folder `Private`, and no other note links `Index.md`
- **WHEN** a plugin asks for the links of a note that `Index.md` links
- **THEN** `Index.md` is a backlink with `degree` 28 and `hub` false

#### Scenario: A hub
- **GIVEN** `Index.md` links 30 notes in scope, and no other note links `Index.md`
- **WHEN** a plugin asks for the links of one of them
- **THEN** `Index.md` is a backlink with `degree` 30 and `hub` true

### Requirement: A query only orders the links
A links call SHALL take an optional query of 1 to 1,000 characters. With a query, the neighbours of each direction SHALL be ranked as a search at note level ranks notes, restricted to those neighbours: by meaning and keywords where search by meaning can run, else by keywords. Neighbours that the ranking finds SHALL come first, in its order; then the others by `mentions`, then by path. Hubs SHALL still come last. A query SHALL NOT add or drop a neighbour or change a total.

#### Scenario: A query moves a neighbour up
- **GIVEN** the embedding model is not on this device, so the call ranks by keywords
- **AND** `Notes/Lakehouse.md` links `Notes/Plain.md` three times and `Notes/Pipeline.md` once, and only `Notes/Pipeline.md` is about pipelines
- **WHEN** a plugin asks for its outgoing links with the query `pipeline`
- **THEN** `Notes/Pipeline.md` comes first with a score, `Notes/Plain.md` follows without one, and the outgoing total is as without the query

### Requirement: A links answer says which ranking ran
With a query, the answer SHALL say which ranking ran (`hybrid` or `keyword`), and each neighbour the ranking found SHALL carry a score in (0, 1]; the others SHALL carry none. Without a query the answer SHALL carry no ranking and no score.

#### Scenario: Scores only on matches
- **GIVEN** the embedding model is not on this device, so the call ranks by keywords
- **WHEN** a plugin asks for links with a query that one neighbour matches
- **THEN** that neighbour has a score, the others have none, and the answer says `keyword`

#### Scenario: Hybrid ranking scores every neighbour with a vector
- **GIVEN** search by meaning runs on this device and every outgoing neighbour of `Notes/Lakehouse.md` but `Notes/Draft.md` has stored vectors
- **AND** the query `pipeline` matches no term of `Notes/Draft.md`
- **WHEN** a plugin asks for its outgoing links with that query
- **THEN** the answer says `hybrid`, every neighbour with stored vectors is ranked first with a score, and `Notes/Draft.md` follows by `mentions` without one

#### Scenario: A query on a device without the model
- **GIVEN** the embedding model is not on this device
- **WHEN** a plugin asks for links with a query
- **THEN** the call answers, ranked by keywords, and says `keyword`

### Requirement: Links answer without the index
A links call SHALL answer from Obsidian's link graph on every device, while the index is building, with no index on this device and without the model. A query SHALL load the model only as a default search would, and SHALL fall back to keywords where a default search would. While Obsidian has not yet read the metadata of every note, the answer SHALL be flagged partial. Before Latent has started, a links call SHALL be refused with `not-ready`, reason `starting`.

#### Scenario: While indexing
- **GIVEN** the index is still building and Obsidian has read every note
- **WHEN** a plugin asks for the links of `Notes/Lakehouse.md` without a query
- **THEN** it gets every in-scope neighbour, and the answer is not partial

#### Scenario: Right after Obsidian starts
- **GIVEN** Obsidian has not yet read the metadata of every note
- **WHEN** a plugin asks for links
- **THEN** the answer is flagged partial

### Requirement: Excluded or undecided notes never show in links
A links call for a source note that the index scope excludes or has not decided SHALL be refused with `excluded` before anything of it is read, also when no note exists at that path; any other path that is no Markdown note, or no file, SHALL be refused with `not-found`. An excluded or undecided neighbour SHALL appear in no hit, no total and no degree. Every hit SHALL be checked with the index scope again right before it is returned.

#### Scenario: An excluded source
- **GIVEN** the exclude rule `folder: Private`
- **WHEN** a plugin asks for the links of `Private/Secret.md`
- **THEN** the call rejects with `excluded`

#### Scenario: A missing note under an excluded folder
- **GIVEN** the exclude rule `folder: Private`, and no note `Private/Neu.md`
- **WHEN** a plugin asks for the links of `Private/Neu.md`
- **THEN** the call rejects with `excluded`

#### Scenario: An excluded neighbour
- **GIVEN** the exclude rule `folder: Private`, and `Notes/Lakehouse.md` links `Private/Secret.md` and is linked by it
- **WHEN** a plugin asks for the links of `Notes/Lakehouse.md`
- **THEN** no hit names `Private/Secret.md`, the totals do not count it, and no hit's `degree` counts it

#### Scenario: No such note
- **GIVEN** no tag or property rule is set and no rule covers `Notes/`
- **WHEN** a plugin asks for the links of `Notes/Nowhere.md`, or of `Notes/diagram.png`
- **THEN** the call rejects with `not-found`

### Requirement: Filters and search scopes narrow the links
A links call SHALL take the filter `where` and the search scope `scope` of a search, checked by the same rules and refused with the same `invalid-argument`s. Only neighbours that match the scope's filter and `where` both SHALL be returned and counted in the totals. A neighbour whose filter answer is not known yet SHALL be left out, as in a search. A search scope SHALL only narrow inside the index scope.

#### Scenario: Backlinks from one folder
- **GIVEN** `Notes/Lakehouse.md` has backlinks from `Projects/Plan.md` and `Notes/Pipeline.md`
- **WHEN** a plugin asks for its backlinks with `where` `{ "folder": "Projects" }`
- **THEN** it gets only `Projects/Plan.md`, and the backlink total is 1

#### Scenario: A scope over a folder
- **GIVEN** the usable search scope `Projects` with the filter `{ "folder": "Projects" }`
- **WHEN** a plugin asks for the links of `Notes/Lakehouse.md` with the scope `projects`
- **THEN** every hit lies in `Projects/`

#### Scenario: A filter on a property that is not returnable
- **GIVEN** `status` is not listed in "Returnable properties"
- **WHEN** a plugin asks for links with `where` `{ "property": "status", "op": "exists" }`
- **THEN** the call rejects with `invalid-argument`

### Requirement: An invalid links request is refused
A links call SHALL be refused with `invalid-argument` when the path is not a non-empty string, the direction is not one of `out`, `in` and `both`, the limit is not an integer from 1 to 100, the query is given but is not a string of 1 to 1,000 characters after trimming, or the filter or scope is invalid. No message SHALL hold the path, the query, a link text, a scope name or a filter value.

#### Scenario: Unknown direction
- **WHEN** a plugin asks for the links of `Notes/Lakehouse.md` with `direction` `sideways`
- **THEN** the call rejects with `invalid-argument`

#### Scenario: An empty query
- **WHEN** a plugin asks for links with the query `'  '`
- **THEN** the call rejects with `invalid-argument`

### Requirement: A links call can be stopped and fails with a stable code
A links call whose signal is aborted SHALL be refused with `aborted`. An unexpected failure SHALL answer `internal`, with a fixed message.

#### Scenario: Stopped
- **WHEN** a plugin aborts the signal it passed to a links call before the call answers
- **THEN** the call rejects with `aborted`

### Requirement: Links calls log counts and times
Latent SHALL log each links call at debug with the source `retrieval`: the counts of outgoing hits, backlinks, unresolved link texts and hubs returned, the totals, the direction, whether a query was given, whether a search scope applied, the filter kinds, the ranking that ran, partial, and the duration of each stage. A refusal SHALL be logged at debug with its code, a failure (`internal`, `backend-failed`) at warn with its code.

#### Scenario: An excluded source at level info
- **GIVEN** the log level is info
- **WHEN** a plugin asks for the links of an excluded note
- **THEN** no line is logged for it

### Requirement: Links logs never carry paths or link texts
No log line of a links call SHALL hold a path, a link text, a heading, the query, a scope name or a filter value, at any level.

#### Scenario: A links call at level debug
- **GIVEN** the log level is debug
- **AND** `Notes/Lakehouse.md` links the excluded note `Privat/Gehalt.md` and `[[Missing page]]`
- **WHEN** a plugin asks for the links of `Notes/Lakehouse.md` with the query `Gehaltsverhandlung`
- **THEN** the log has one debug line from `retrieval` with the counts, `queried` true and the durations, and no line contains `Gehalt`, `Lakehouse`, `Missing page`, `Privat` or any path
