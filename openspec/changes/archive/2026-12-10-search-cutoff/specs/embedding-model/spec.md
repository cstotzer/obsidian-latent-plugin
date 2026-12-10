## ADDED Requirements

### Requirement: Each model carries its relevance thresholds
Every model Latent knows SHALL carry, with its pinned files, the thresholds that decide which hits are close enough for it: a floor for similarity to a query, a narrow band below the floor, a drop from the best hit for a query, and a drop from the best neighbour of a note or section. The thresholds SHALL be measured on that model; a model without them SHALL NOT be offered.

#### Scenario: The default model's thresholds
- **WHEN** Latent's tests check the catalog
- **THEN** every model entry has all four thresholds, each between 0 and 1, with the band and both drops smaller than the floor, and a test fails for an entry without them

#### Scenario: A new model brings its own thresholds
- **GIVEN** a later Latent pins a different embedding model
- **WHEN** a search runs with that model
- **THEN** the cutoff uses that model's thresholds, and "Result cutoff" keeps its four steps without any number shown to the user
