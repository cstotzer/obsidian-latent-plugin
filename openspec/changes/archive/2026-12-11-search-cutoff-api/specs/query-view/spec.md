## ADDED Requirements

### Requirement: An answer the cutoff emptied offers weaker matches
When a search answers no hits and `cut` above 0, the panel SHALL show "No notes match closely enough." and a button "Show weaker matches". The button SHALL repeat the same search (query, chips, scope) once with `relevance: 'all'` and show its answer in place of the empty one. Any other empty answer SHALL show "No matching notes." without the button. The next search for any reason SHALL go back to the user's "Result cutoff"; the panel SHALL NOT keep the weaker search in its view state.

#### Scenario: An off-topic query
- **GIVEN** "Result cutoff" at `Normal`
- **WHEN** the user types `what is the capital of Australia` and the search answers no hits with `cut` 12
- **THEN** the panel shows "No notes match closely enough." and the button "Show weaker matches"

#### Scenario: The user asks for weaker matches
- **GIVEN** the panel shows "No notes match closely enough." for a query
- **WHEN** the user presses "Show weaker matches"
- **THEN** the panel searches once more for the same query, chips and scope with `relevance: 'all'`, and shows those hits

#### Scenario: A new query goes back to the setting
- **GIVEN** the panel shows the weaker matches of a query
- **WHEN** the user changes the query or a chip
- **THEN** the next search names no `relevance`

#### Scenario: Nothing was cut
- **WHEN** a search answers no hits and `cut` 0, or no `cut`
- **THEN** the panel shows "No matching notes." and no button

#### Scenario: The button by keyboard
- **GIVEN** the panel shows the button "Show weaker matches"
- **WHEN** the user moves the focus to it with Tab and presses Enter
- **THEN** the weaker search runs, and a screen reader names the button "Show weaker matches"

### Requirement: A weak hit has a muted score bar
A search hit whose `match` is `weak` SHALL show its score bar muted, with the same length rule as any hit and no added text or number. A hit with any other `match`, or without one, SHALL look as before.

#### Scenario: A weak and a strong hit
- **GIVEN** a search answers two hits, the second with `match` `weak`
- **THEN** the second hit's bar is muted and the first's is not, and neither shows a number or the word "weak"

## MODIFIED Requirements

### Requirement: Search hits show where they are
Each search hit SHALL show the note's title, the heading path (the hit's headings in order, joined by a separator), the snippet as the API returns it, and a score bar whose length is the hit's score divided by the best hit's score of the same answer. The score SHALL NOT be shown as a number. An answer with no hits SHALL show a text that no note matches, or, when the cutoff dropped candidates, that no note matches closely enough.

#### Scenario: Hits with score bars
- **GIVEN** a search answers three hits with the scores 0.8, 0.4 and 0.2
- **THEN** their bars are full, half and a quarter long, and no score is shown as a number

#### Scenario: No hits
- **WHEN** a search answers no hits and no `cut` above 0
- **THEN** the panel shows a text that no note matches
