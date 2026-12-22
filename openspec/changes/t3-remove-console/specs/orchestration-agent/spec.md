## MODIFIED Requirements

### Requirement: A model switch writes only the orchestrator's own state

A model switch SHALL write only the orchestrator's canonical state and its session log. It SHALL NOT
write `.nogging/model-selection.json`, `.nogging/config.json` or the routing file, and SHALL put no
credential on any command line.

#### Scenario: Project files stay unchanged

- **WHEN** a switch from `default` to `complex` completes
- **THEN** `.nogging/model-selection.json`, `.nogging/config.json` and the routing file are
  byte-identical to before
