## ADDED Requirements

### Requirement: The orchestrator's model is chosen from an allow-list

`nogg orchestrator model` SHALL list the current choice and the allowed choices: `default` (the
runtime's own default) and each of `routine`, `standard` and `complex`, as `nogg models` resolves it
for the selected orchestrator agent. No other model SHALL be accepted. `--set <tier|default>` SHALL
record the choice in the orchestrator's canonical state, and `orchestrator run` SHALL then launch with
that tier.

#### Scenario: The operator lists the choices

- **WHEN** the operator runs `nogg orchestrator model` for a Claude orchestrator
- **THEN** it prints `default` and the resolved Claude rows, with the current choice marked

#### Scenario: A model outside the allow-list

- **WHEN** a choice names a model or tier that is not offered
- **THEN** the command refuses and the canonical state is unchanged

### Requirement: A model switch keeps the orchestrator's conversation or changes nothing

When the orchestrator is live, `--set` SHALL apply the choice by restarting it into its exact
conversation. It SHALL refuse, and change nothing, for Happier control, an unverified exact resume,
an unreconciled stop, or an orchestrator in the middle of a turn. Every switch SHALL write a
`model_choice` event to the session log.

#### Scenario: A switch keeps the conversation

- **WHEN** the operator runs `nogg orchestrator model --set complex` while the idle Claude
  orchestrator is live with a verified conversation
- **THEN** the orchestrator restarts with `--resume` of that conversation and `--tier complex`
- **AND** the session log records the old and the new model choice

#### Scenario: Happier control

- **WHEN** the selection is Codex with Happier control
- **THEN** `--set` refuses and names the reason: the established conversation could not be kept

### Requirement: A model switch writes only the orchestrator's own state

A model switch SHALL write only the orchestrator's canonical state and its session log. It SHALL NOT
write `.nogging/model-selection.json`, `.nogging/config.json` or the routing file, and SHALL put no
credential on any command line. `nogg ticket orchestrator-model --grant <id>` SHALL be the Console's
form of `--set`.

#### Scenario: Project files stay unchanged

- **WHEN** a switch from `default` to `complex` completes
- **THEN** `.nogging/model-selection.json`, `.nogging/config.json` and the routing file are
  byte-identical to before
