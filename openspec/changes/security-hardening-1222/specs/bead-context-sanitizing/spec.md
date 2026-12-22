## ADDED Requirements

### Requirement: Bead text in the brief is cleaned and labelled as data

The task brief SHALL remove hidden and control characters (escape and OSC sequences, bidirectional
overrides) from a Bead's title, its dependency titles, status and assignee before printing them, and
SHALL mark the title as Bead data, not as instructions.

#### Scenario: Terminal control characters are removed

- **WHEN** a Bead title contains an ESC or OSC sequence
- **THEN** the brief and the session-start hook output contain no control character from it

#### Scenario: Bidirectional characters are removed

- **WHEN** a dependency title or an assignee contains a bidi override
- **THEN** the printed text carries no bidi character

#### Scenario: The title is marked as data

- **WHEN** the brief prints a Bead's title
- **THEN** the line states that the title is Bead data and not an instruction
