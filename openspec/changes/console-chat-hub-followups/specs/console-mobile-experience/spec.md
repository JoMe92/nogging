## ADDED Requirements

### Requirement: A chosen option in a sheet or toggle looks chosen

Every Console sheet, picker and toggle that marks one option as the current or chosen one SHALL show
it with a fill and a border, not only a bold weight or a tint close to its surface, so a phone reader
can tell which option is chosen.

#### Scenario: The conversation switcher

- **WHEN** the switcher sheet opens on a phone
- **THEN** the current conversation's entry is visibly filled and bordered

#### Scenario: The map and list toggle

- **WHEN** the phone graph view shows the map
- **THEN** the map button is visibly filled and the list button is not
