## MODIFIED Requirements

### Requirement: Property allowlists say which properties may be embedded and returned
The settings "Indexed properties" (properties embedded with a note's sections) and "Returnable properties" (properties that may be returned in results) SHALL each be a list of property names, empty by default, independent of each other. A property not in a list SHALL NOT be used for that purpose; the lists SHALL NOT change which notes are in scope. Aliases are names, not properties: a name lookup SHALL match and return them whatever "Returnable properties" says (ADR 0012).

#### Scenario: Default lists
- **WHEN** the plugin loads with no saved data
- **THEN** "Indexed properties" and "Returnable properties" are empty, and no property is embedded or returnable

#### Scenario: Independent lists
- **GIVEN** "Indexed properties" holds `status` and "Returnable properties" holds `owner`
- **THEN** `status` may be embedded but not returned, and `owner` may be returned but not embedded

#### Scenario: Aliases in a name lookup
- **GIVEN** "Returnable properties" is empty and an in-scope note has the alias `Q3 roadmap`
- **WHEN** a find-note call with the query `Q3 roadmap` is made, and a search that finds the same note
- **THEN** the find-note hit carries `matchedOn: 'alias'` and the alias `Q3 roadmap`, and the search hit carries no `aliases` property, and a search filter on the property `aliases` is refused with `invalid-argument`, as for any property not on the list
