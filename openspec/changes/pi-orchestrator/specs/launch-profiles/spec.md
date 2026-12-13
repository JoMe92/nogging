## ADDED Requirements

### Requirement: The Pi orchestrator profile keeps the command floor

`orchestrator.pi.toml` SHALL give the orchestrator role trusted authority with
the guard active, the command floor kept, no MCP and Nogging's extension
snapshot. The session SHALL be recorded with `floor_lifted: false` and listed
as `HOST-ACCESS (command floor retained)`, never `FULL-ACCESS`. A Lead,
planning or specialist launch that selects this profile SHALL keep its own
role's authority.

#### Scenario: The Pi orchestrator is labelled honestly

- **WHEN** a Pi orchestrator runs and `session list` is read
- **THEN** it shows `HOST-ACCESS (command floor retained)` and the guard still refuses `sudo`

#### Scenario: An ordinary role keeps its authority

- **WHEN** a Lead launch selects the Pi orchestrator profile
- **THEN** the Lead runs with its own role's authority and its `openspec/` fence

### Requirement: The Pi orchestrator writes openspec only under its own planning lock

The guard SHALL let a Pi session with the `orchestrator` role write under
`openspec/` only while that session holds the fresh canonical planning lock and
the read-only sentinel is absent, as for a planning session.

#### Scenario: Planning writes need a takeover

- **WHEN** a Pi orchestrator without a held planning lock edits a file under `openspec/`
- **THEN** the guard refuses the edit and names the takeover and `plan-begin` as the way forward
