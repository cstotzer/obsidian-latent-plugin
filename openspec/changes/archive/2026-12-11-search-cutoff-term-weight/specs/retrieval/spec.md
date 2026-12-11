## RENAMED Requirements

- FROM: `### Requirement: A keyword hit matches at least half of the query's words`
- TO: `### Requirement: A keyword hit matches at least half of the query's weight`

## MODIFIED Requirements

### Requirement: A keyword hit matches at least half of the query's weight
A section ranked by keywords SHALL pass the cutoff only when the counted query words it matches carry more than zero and at least close to half of the query's total weight, so that two words of nearly equal rarity are treated alike. A word SHALL weigh more the fewer of the sections the search may return contain it (as BM25 weighs a word); a word none of them contains SHALL weigh as a word one of them contains. The rule SHALL be the same at every level and on every device.

#### Scenario: A rare word alone passes
- **GIVEN** an index of 100 sections, 3 of which contain `airflow` and 40 of which contain `used`, and a section that contains `airflow` and not `used`
- **WHEN** a keyword search for `what is airflow used for` runs
- **THEN** that section is a hit

#### Scenario: A common word alone does not pass
- **GIVEN** the same index, and a section that contains `used` and not `airflow`
- **WHEN** a keyword search for `what is airflow used for` runs
- **THEN** that section is not a hit

#### Scenario: A rare and a common word need the rare one
- **GIVEN** the same index
- **WHEN** a keyword search for `airflow used` runs
- **THEN** every section that contains `airflow` is a hit, and no section that contains only `used` is a hit

#### Scenario: Two words of equal rarity need either
- **GIVEN** an index where `kafka` and `debezium` are each contained in the same number of sections, a section that contains `kafka` and not `debezium`, and one that contains `debezium` and not `kafka`
- **WHEN** a keyword search for `kafka debezium` runs
- **THEN** both sections are hits

#### Scenario: Two words of nearly equal rarity need either
- **GIVEN** an index of 100 sections, 5 of which contain `spark` and 6 of which contain `streaming`, a section that contains `spark` and not `streaming`, and one that contains `streaming` and not `spark`
- **WHEN** a keyword search for `spark streaming` runs
- **THEN** both sections are hits

#### Scenario: One word
- **GIVEN** a section that contains `used`
- **WHEN** a keyword search for `used` runs
- **THEN** that section is a hit

#### Scenario: Three words, one matched
- **GIVEN** an index where `kafka`, `partition` and `rebalancing` are each contained in the same number of sections, and a section that contains `kafka` and neither `partition` nor `rebalancing`
- **WHEN** a keyword search for `kafka partition rebalancing` runs
- **THEN** that section is not a hit

#### Scenario: A word no section contains still weighs
- **GIVEN** an index of 100 sections, 10 of which contain `airflow`, and no section that contains `xyzzy`
- **WHEN** a keyword search for `airflow xyzzy` runs by keywords alone
- **THEN** no section that contains `airflow` is a hit

#### Scenario: Two words, one matched with a typo
- **GIVEN** an index where `Lakehouse` and `architecture` are each contained in the same number of sections, and a section that contains `Lakehouse` and not `architecture`
- **WHEN** a keyword search for `Lakehuose architecture` runs
- **THEN** that section is a hit

#### Scenario: A short word matched only with a typo
- **GIVEN** a section that contains `Woche` and neither `koche` nor `risotto`
- **WHEN** a keyword search for `koche risotto` runs
- **THEN** that section is not a hit

#### Scenario: Weak by meaning, confirmed only by the common word
- **GIVEN** a default search for `what is airflow used for` on the index of the first scenario, and a section that lies just below the meaning floor and contains `used` and not `airflow`
- **WHEN** the search runs
- **THEN** that section is not a hit

### Requirement: A search by keywords alone applies only the keyword rule
When a search runs by keywords alone (mode `keyword`, or the default mode without the model, without vectors or while the saved index loads), only the stop word and weight rules SHALL apply, on desktop and on a phone without the model.

#### Scenario: A phone without the model
- **GIVEN** a phone with no embedding model and "Result cutoff" at `Normal`
- **WHEN** a search for `what is the capital of Australia` runs in the default mode
- **THEN** it answers by keywords with no hit for `what`, `is`, `the` or `of` alone, and its mode is `keyword`

#### Scenario: A question on a phone without the model
- **GIVEN** a phone with no embedding model, "Result cutoff" at `Normal`, and an index where far fewer sections contain `airflow` than `used`
- **WHEN** a search for `what is airflow used for` runs in the default mode
- **THEN** it answers by keywords, and no hit is a section that contains `used` and not `airflow`

#### Scenario: A filter leaves no section with one of the words
- **GIVEN** a filter that leaves only sections that contain `platform` and none that contains `pipeline`
- **WHEN** a search for `platform pipeline` runs by keywords alone with that filter
- **THEN** it returns no hit and reports that the cutoff dropped candidates
- **AND WHEN** the same search runs with no cutoff (`relevance` `all`)
- **THEN** it returns the sections that contain `platform`

### Requirement: The cutoff is logged with counts only
The debug lines of each search and each related call (source `retrieval`) SHALL carry the cutoff as counts: the level, the counts below the floor, below the drop and cut, the hits per band and the best similarity to two decimals. The search's line SHALL also count keyword hits under the weighted mark, counted words no section contains and stop words removed. No log line SHALL hold the query, a term, a stop word, a weight, a path, a heading or one hit's score or similarity.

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

#### Scenario: A word no section contains at level debug
- **GIVEN** the log level is debug, "Result cutoff" at `Normal`, a section that contains `airflow` and no section that contains `xyzzy`
- **WHEN** a search for `airflow xyzzy` runs
- **THEN** the `Search` debug line from `retrieval` has `absentTerms` 1, and no log line contains `xyzzy`, `airflow` or a term's weight

## ADDED Requirements

### Requirement: A query word counts toward the weight as the keyword match reaches it
A counted word SHALL count as matched, for a section and in its own weight, when it matches exactly or as the last word's prefix, and, if it has at least 7 letters, also one edit away or with two neighbouring letters swapped; its weight SHALL then come from the sections it reaches that way, and a word counted twice in the query SHALL weigh once. A shorter word matched only by an edit or a swap is still found, SHALL NOT count for the section, and SHALL weigh as a word no section contains.

#### Scenario: A long word with a typo weighs by what it reaches
- **GIVEN** an index of 100 sections, 3 of which contain `Lakehouse` and 40 of which contain `used`
- **WHEN** a keyword search for `Lakehuose used` runs
- **THEN** every section that contains `Lakehouse` is a hit, and no section that contains only `used` is a hit

#### Scenario: A short word with a typo counts for no section
- **GIVEN** an index of 100 sections, a section that contains `Woche` and `risotto`, another that contains `risotto` and not `Woche`, and no other section that contains `risotto`
- **WHEN** a keyword search for `koche risotto` runs
- **THEN** both sections are hits by `risotto`, and a section that contains `Woche` and not `risotto` is not a hit
