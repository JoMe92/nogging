## ADDED Requirements

### Requirement: Pi effort sets its thinking level

`session launch --agent pi` SHALL accept `--effort` with one of Pi's thinking
levels. A `.pi.toml` SHALL accept a `thinking` key with the same values.
`--effort` SHALL win over the profile value.

The level SHALL reach Pi as `--thinking`, and SHALL be recorded with its
source like Claude and Codex. These SHALL refuse before any side effect:

- an unknown level;
- an `effort` key in a `.pi.toml`;
- a `thinking` key in another agent's profile.

#### Scenario: A Pi effort becomes a thinking level

- **WHEN** `session launch --agent pi --effort high` runs
- **THEN** Pi receives `--thinking high`
- **AND** the record stores reasoning_effort high with source launch

#### Scenario: A profile thinking level is used when no effort is given

- **WHEN** the resolved `.pi.toml` has `thinking = "low"` and the launch passes no `--effort`
- **THEN** Pi receives `--thinking low` and the record's effort source is profile

#### Scenario: An unknown Pi level is refused

- **WHEN** `session launch --agent pi --effort extreme` runs
- **THEN** the launch is refused naming Pi's allowed levels and nothing is created

#### Scenario: Antigravity still refuses an effort

- **WHEN** `--effort` targets Antigravity or the `agy` alias
- **THEN** the launch is refused as before; this requirement supersedes only the Pi part of "Pi and Antigravity still refuse"
