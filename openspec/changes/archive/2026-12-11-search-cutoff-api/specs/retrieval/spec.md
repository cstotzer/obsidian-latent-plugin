## ADDED Requirements

### Requirement: A call can name its own cutoff level
A search or related call SHALL take an optional cutoff level, `all`, `loose`, `normal` or `strict`, that wins over "Result cutoff" for that call only. `all` SHALL behave as the setting's `Off` (no cutoff, stop words counted); the other three as the setting's level of the same name. Without it the setting SHALL apply. Any other value SHALL be refused with `invalid-argument` before anything is read. The level that ran SHALL be the one the `Search` and `Related` debug lines log.

#### Scenario: All over Normal
- **GIVEN** "Result cutoff" at `Normal` and an index of more than ten sections
- **WHEN** a search for `what is the capital of Australia` runs with the level `all`
- **THEN** it returns the same 10 hits as with the setting at `Off`, and the debug line has `relevance` `off`

#### Scenario: Strict over Off
- **GIVEN** "Result cutoff" at `Off`
- **WHEN** a related call for a free text runs with the level `strict`
- **THEN** its hits are those the setting at `Strict` gives, and the debug line has `relevance` `strict`

#### Scenario: A call does not change the setting
- **GIVEN** "Result cutoff" at `Normal`
- **WHEN** a search runs with the level `loose`, and then another without a level
- **THEN** the second search runs at `Normal`

#### Scenario: An unknown level
- **WHEN** a search runs with the level `loud`
- **THEN** it is refused with `invalid-argument`, and no log line holds `loud`
