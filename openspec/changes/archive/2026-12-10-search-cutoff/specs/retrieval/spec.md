## ADDED Requirements

### Requirement: A search answers with nothing when nothing is close enough
A search SHALL return only hits that pass the relevance cutoff set by "Result cutoff". When no candidate passes, it SHALL return no hits as a complete answer: not partial because of the cutoff, and not an error. The cutoff SHALL apply in every mode and at both levels, on desktop and mobile.

#### Scenario: An off-topic query
- **GIVEN** an index of the dev vault (data engineering notes), the model on the device and "Result cutoff" at `Normal`
- **WHEN** a search for `what is the capital of Australia` runs in the default mode
- **THEN** it returns no hits, the response is not partial, and its mode is `hybrid`

#### Scenario: An answerable query keeps its first hit
- **GIVEN** the same index and setting, and the note `Concepts/Data Ingestion/Change Data Capture.md` that is the first hit of `what is change data capture` with "Result cutoff" at `Off`
- **WHEN** the same search runs at `Normal`
- **THEN** a section of `Concepts/Data Ingestion/Change Data Capture.md` is still the first hit

### Requirement: A hit by meaning must reach the model's floor
A section ranked by meaning SHALL pass the cutoff only when its similarity to the query is at least the floor of the model in use (as shifted by "Result cutoff"). A section below the floor SHALL NOT be returned because of its meaning ranking.

#### Scenario: Below the floor
- **GIVEN** a `semantic` search whose best section lies below the floor
- **WHEN** the search runs
- **THEN** it returns no hits

#### Scenario: At the floor
- **GIVEN** a `semantic` search whose best section lies exactly at the floor, and every other section below it
- **WHEN** the search runs
- **THEN** it returns that one section

### Requirement: A hit just below the floor needs a keyword match
A section whose similarity lies in the model's narrow band just below the floor SHALL pass the cutoff only when the keyword ranking of the same search also passed it. Below that band, a keyword match SHALL NOT bring a section back by meaning; it can still pass as a keyword hit. A `semantic` search SHALL pass no section from that band.

#### Scenario: Weak by meaning, confirmed by keywords
- **GIVEN** a default search where a section lies just below the floor and also matches enough of the query's words
- **WHEN** the search runs
- **THEN** that section is a hit

#### Scenario: Weak by meaning, no keyword match
- **GIVEN** a default search where a section lies just below the floor and matches none of the query's words
- **WHEN** the search runs
- **THEN** that section is not a hit

### Requirement: Hits far below the best one are dropped
A section ranked by meaning SHALL pass the cutoff only when its similarity is within the model's drop of the best similarity among the sections the search may return, so a query with one clear answer is not padded with distant ones.

#### Scenario: One clear answer
- **GIVEN** a `semantic` search whose best section scores well above the floor and whose other sections above the floor all lie more than the drop below it
- **WHEN** the search runs
- **THEN** it returns only the best section

### Requirement: Stop words do not count as keyword matches
The keyword ranking of a search SHALL ignore the query's English, German, French, Italian and Spanish stop words, folded like every keyword (`für` is `fur`). The stored keyword index SHALL be unchanged. When every word of the query is a stop word, all its words SHALL count. The meaning ranking SHALL always see the whole query.

#### Scenario: A question in English
- **GIVEN** no section contains `capital` or `australia`, and many contain `what`, `is`, `the` and `of`
- **WHEN** a keyword search for `what is the capital of Australia` runs
- **THEN** it returns no hits

#### Scenario: A question in German
- **GIVEN** a section that contains `Lakehouse` and many that contain `was`, `ist` and `ein`
- **WHEN** a keyword search for `Was ist ein Lakehouse?` runs
- **THEN** the section that contains `Lakehouse` is a hit and no section is a hit only for `was`, `ist` or `ein`

#### Scenario: Only stop words
- **GIVEN** a note titled `The Who`
- **WHEN** a keyword search for `the who` runs
- **THEN** that note is a hit

### Requirement: A keyword hit matches at least half of the query's words
A section ranked by keywords SHALL pass the cutoff only when it matches at least half of the query's counted words, rounded up: one of one or two, two of three or four, and so on. A word SHALL count as matched when it matches exactly or as the last word's prefix, and, if it has at least 7 letters, also one edit away or with two neighbouring letters swapped; a shorter word matched only that way is still found but SHALL NOT count.

#### Scenario: Three words, one matched
- **GIVEN** a section that contains `kafka` and neither `partition` nor `rebalancing`
- **WHEN** a keyword search for `kafka partition rebalancing` runs
- **THEN** that section is not a hit

#### Scenario: Two words, one matched with a typo
- **GIVEN** a section that contains `Lakehouse` and not `architecture`
- **WHEN** a keyword search for `Lakehuose architecture` runs
- **THEN** that section is a hit

#### Scenario: A short word matched only with a typo
- **GIVEN** a section that contains `Woche` and neither `koche` nor `risotto`
- **WHEN** a keyword search for `koche risotto` runs
- **THEN** that section is not a hit

### Requirement: The cutoff runs before fusion and the limit
The cutoff SHALL be decided on each ranking before the rankings are fused, and the fused hits SHALL then be cut to `limit`, so `limit` counts only hits that passed and a search may return fewer hits than `limit`. A section that passes in one ranking and not in the other SHALL be ranked by the ranking it passed. Scores SHALL still only order the hits of one response.

#### Scenario: Fewer than the limit
- **GIVEN** three sections pass the cutoff for a query
- **WHEN** a search runs with `limit` 10
- **THEN** it returns those three hits

### Requirement: A search by keywords alone applies only the keyword rule
When a search runs by keywords alone (mode `keyword`, or the default mode without the model, without vectors or while the saved index loads), only the stop word and half-the-words rules SHALL apply, on desktop and on a phone without the model.

#### Scenario: A phone without the model
- **GIVEN** a phone with no embedding model and "Result cutoff" at `Normal`
- **WHEN** a search for `what is the capital of Australia` runs in the default mode
- **THEN** it answers by keywords with no hit for `what`, `is`, `the` or `of` alone, and its mode is `keyword`

### Requirement: Related to a note or section drops only distant neighbours
A related call for a note or a section SHALL pass a neighbour only when its similarity is within the model's related drop of the best neighbour's; no floor SHALL apply. Such a call SHALL return at least one hit whenever it has a candidate.

#### Scenario: A note with a close neighbour and a distant one
- **GIVEN** a note whose best neighbour is close and whose second neighbour lies more than the related drop below it
- **WHEN** a related call runs for that note
- **THEN** it returns only the best neighbour

#### Scenario: Never empty with candidates
- **GIVEN** a note whose neighbours all lie far from it
- **WHEN** a related call runs for that note at `Normal`
- **THEN** it returns at least its best neighbour

### Requirement: Related to a free text needs the floor
A related call for a free text SHALL pass a section only when its similarity reaches the model's floor and lies within the model's drop of the best one, as a `semantic` search does; it SHALL return no hits when none passes.

#### Scenario: An off-topic draft
- **GIVEN** an index of the dev vault and the model on the device
- **WHEN** a related call runs for the text `Wie backe ich Sauerteigbrot?`
- **THEN** it returns no hits and is not partial

### Requirement: The user sets how strict the cutoff is
The settings group "Search" SHALL offer "Result cutoff", a dropdown with `Off`, `Loose`, `Normal` and `Strict`, described in words without numbers. It SHALL be stored as `resultCutoff` (`off`, `loose`, `normal`, `strict`; default `normal`) with the vault's plugin data, the same on desktop and mobile, and SHALL apply to the next search or related call.

#### Scenario: The default
- **WHEN** the saved data holds no `resultCutoff`, or a value that is not one of the four
- **THEN** "Result cutoff" shows `Normal` and searches use it

#### Scenario: A change applies at once
- **GIVEN** "Result cutoff" at `Normal`
- **WHEN** the user chooses `Strict`
- **THEN** the saved data holds `strict`, and the next search uses it without a restart

### Requirement: Strict passes no more than Normal and Loose no fewer
For the same query, index and filters, every section that passes the cutoff at `Strict` SHALL also pass at `Normal`, and every section that passes at `Normal` SHALL also pass at `Loose`. The weak band and the keyword rule SHALL be the same at all three levels.

#### Scenario: Three levels on one query
- **GIVEN** fewer sections pass at `Loose` than the search's `limit`
- **WHEN** the same search runs at `Strict`, `Normal` and `Loose`
- **THEN** the hits of `Strict` are among those of `Normal`, and those of `Normal` among those of `Loose`

### Requirement: Off keeps today's results
With "Result cutoff" at `Off`, a search and a related call SHALL return the same hits in the same order as before the cutoff existed: no floor, no drop, and stop words counted.

#### Scenario: An off-topic query at Off
- **GIVEN** "Result cutoff" at `Off` and an index of more than ten sections
- **WHEN** a search for `what is the capital of Australia` runs
- **THEN** it returns 10 hits

### Requirement: Excluded notes take no part in the cutoff
The cutoff SHALL see only notes the index scope and the call's filter let through: an excluded, undecided or filtered-out note SHALL NOT set the best similarity, SHALL NOT be counted in any cutoff count, and every hit that passes SHALL still be checked with the index scope before it is returned.

#### Scenario: A close note that is excluded
- **GIVEN** an excluded note that would be the best match of a query, and other notes above the floor that lie more than the drop below the excluded note but within the drop of each other
- **WHEN** a search for that query runs
- **THEN** the excluded note is no hit, and the other notes are hits, judged against the best of themselves

### Requirement: The cutoff is logged with counts only
The debug lines of each search and each related call (source `retrieval`) SHALL also carry the cutoff: the level that ran, the counts below the floor, below the drop, of keyword hits matching too few words, of stop words removed and of candidates cut, the hits per band, and the best similarity rounded to two decimals. No log line SHALL hold the query, a term, a stop word, a path, a heading or a single hit's score or similarity.

#### Scenario: An off-topic search at level debug
- **GIVEN** the log level is debug and "Result cutoff" at `Normal`
- **WHEN** an off-topic search runs in the default mode and returns no hits
- **THEN** the debug line from `retrieval` has `relevance` `normal`, a `cut` above 0, the cutoff counts, the bands and `topSimilarity` with at most two decimals

#### Scenario: A related call at level debug
- **GIVEN** the log level is debug and "Result cutoff" at `Normal`
- **WHEN** a related call runs for a note
- **THEN** the debug line from `retrieval` has `relevance` `normal`, `belowFloor` 0, `belowDrop`, `cut` and `topSimilarity` with at most two decimals

#### Scenario: A question at level debug
- **GIVEN** the log level is debug
- **WHEN** a search for `Was kostet die Gehaltsverhandlung mit Anneliese?` runs
- **THEN** no log line contains `Gehaltsverhandlung`, `Anneliese` or any path, and no value in a log line is a word of the query

## MODIFIED Requirements

### Requirement: The search modal finds and opens notes
The command "Search notes" SHALL open a search modal on desktop and on mobile. As the user types, it SHALL show the hits of a default search with their title, heading path and snippet, and SHALL say when only keyword search ran and when the answer is partial. When the cutoff left no hit, it SHALL say that no notes match closely enough. Choosing a hit with Enter or a click SHALL open its note at the section.

#### Scenario: Search and open
- **GIVEN** an index of the dev vault
- **WHEN** the user runs "Search notes", types `datenqualität prüfen` and presses Enter on the first hit
- **THEN** its note opens with the section's heading in view

#### Scenario: Keyword only in the modal
- **GIVEN** the embedding model is not on the device
- **WHEN** the user searches in the modal
- **THEN** the hits are shown, and the modal says that only keyword search ran

#### Scenario: Nothing close enough in the modal
- **GIVEN** an index of the dev vault and "Result cutoff" at `Normal`
- **WHEN** the user types `what is the capital of Australia`
- **THEN** the modal shows no hit and says that no notes match closely enough

### Requirement: The related list opens related notes
The command "Show related notes" SHALL be offered while a Markdown note is the active file, on desktop and on mobile. It SHALL open a list of the notes related to the active note, each with its title, heading path when it has one and snippet, and SHALL say when the answer is partial, when the index is not ready (with its reason), when the note is excluded, and when the cutoff left no hit. Choosing a hit with Enter or a click SHALL open its note at the section.

#### Scenario: Show and open
- **GIVEN** an index of the dev vault and an English note open
- **WHEN** the user runs "Show related notes" and presses Enter on the first hit
- **THEN** that note opens, and the active note was not in the list

#### Scenario: No vectors on the device
- **GIVEN** a phone with "Index on this device" off and no stored vectors
- **WHEN** the user runs "Show related notes"
- **THEN** the list says that the index holds no vectors on this device
