## ADDED Requirements

### Requirement: Pi has model-selection table entries

The shipped table SHALL hold a `pi` entry for `routine`, `standard` and
`complex`. Each entry SHALL give:

- a provider;
- a model;
- an effort that is one of Pi's thinking levels: `off`, `minimal`, `low`,
  `medium`, `high`, `xhigh`, `max`.

These are validated offline. `nogg models --agent pi` SHALL print the entries.
`tier_overrides` and the routing file SHALL accept `pi`. The `nogg api` models
answer SHALL include Pi.

#### Scenario: An invalid Pi level is refused before side effects

- **WHEN** `tier_overrides.routine.pi.effort` is `ultra`
- **THEN** `models check` and a `--tier routine` launch refuse naming the key and Pi's allowed levels
- **AND** no worktree, record or backend session is created

#### Scenario: The Console lists Pi

- **WHEN** `nogg api` reports the models
- **THEN** the answer includes the Pi entries for every tier

### Requirement: A Pi tier launch resolves like Claude and Codex

`session launch --agent pi --tier <tier>` SHALL use the same precedence as
Claude and Codex: explicit `--model` and `--effort`, then the project
override, then the table, then the profile, then the runtime default.

The launch SHALL forward:

- the provider as `--provider`;
- the model as `--model`;
- the effort as `--thinking`.

It SHALL record the tier selection with its sources. This supersedes the Pi
refusal in "Session launch resolves a tier mechanically from the table".

#### Scenario: A Pi tier launch forwards provider, model and thinking

- **WHEN** `session launch --agent pi --tier complex` runs
- **THEN** Pi receives the table's complex provider, model and thinking level as separate arguments
- **AND** the record stores `selection_tier` complex with its effort and source

#### Scenario: A project override changes the Pi thinking level

- **WHEN** `tier_overrides.standard.pi.effort` is `high` and a Pi session launches with `--tier standard`
- **THEN** Pi receives `--thinking high`
- **AND** the record stores selection_tier_effort high with source project

#### Scenario: The orchestrator classifies Pi like any agent

- **WHEN** the Orchestration Agent prepares a Pi launch
- **THEN** its launch prompt tells it to pass `--tier` for Pi as for Claude and Codex
