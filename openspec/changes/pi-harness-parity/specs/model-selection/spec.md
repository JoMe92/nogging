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

### Requirement: Pi rows cover several providers, with Z.ai GLM as the default

Each Pi tier entry of the shipped table SHALL keep its default row on the
provider `zai` and SHALL carry further rows keyed by Pi provider ID, at least
`anthropic` (Claude models) and `openai-codex` (OpenAI GPT models). Without a
provider order, a Pi launch SHALL use the default row and SHALL NOT check any
credential.

#### Scenario: Without an order nothing changes

- **WHEN** no `tier_overrides` entry orders the Pi providers and `session launch --agent pi --tier routine` runs
- **THEN** Pi receives the `zai` row and no credential check runs

### Requirement: A project orders the Pi providers and adds rows

A project SHALL be able to order the providers of a tier with
`tier_overrides.<tier>.pi.providers` and to add or replace a row for any
provider ID Pi knows with `tier_overrides.<tier>.pi.rows.<provider>`. A listed
provider without a row SHALL be refused by `models check`, `validate` and a
launch before any side effect.

#### Scenario: A listed provider without a row is refused

- **WHEN** `tier_overrides.standard.pi.providers` lists `openrouter` and no row for it exists
- **THEN** `models check` and a `--tier standard` Pi launch refuse naming the provider and the missing row
- **AND** no worktree, record or backend session is created

#### Scenario: Any provider can be added by a row

- **WHEN** `tier_overrides.routine.pi.rows.openai` names a model and `providers` lists `openai`
- **THEN** a `--tier routine` Pi launch whose `openai` credential is ready receives that provider and model

### Requirement: A Pi launch takes the first provider whose credential is ready

When a Pi tier lists two or more providers, a `--tier` launch, a routed Pi
entry and the Pi orchestrator's model selection SHALL check each provider in
order with `pi auth check`, bounded to 10 seconds and never asking for the
credential, and SHALL use the first one Pi reports `ready`. The launch line and
the record SHALL name the provider in effect, its source, and every skipped
provider with its state. An explicit `--model <provider>/<model>` SHALL set
both and skip the check.

#### Scenario: Without credentials GLM stays the default

- **WHEN** the `complex` order is `anthropic`, then `zai`, and Pi reports `anthropic` as `not_ready`
- **THEN** a `--tier complex` Pi launch runs on the `zai` row
- **AND** the launch line and the record name `zai` in effect and `anthropic` skipped as `not_ready`

#### Scenario: A registered provider takes over by itself

- **WHEN** the same order is set and Pi now reports `anthropic` as `ready`
- **THEN** the next `--tier complex` Pi launch runs on the `anthropic` row with no configuration change

### Requirement: A Pi launch with no ready provider is refused

When no provider listed for a tier is ready, a Pi launch SHALL refuse before
any side effect, naming each provider, its state and how to register it, and
SHALL NOT print any credential.

#### Scenario: No ready provider refuses before side effects

- **WHEN** every listed provider of a tier is `not_ready`, `invalid` or unanswered within 10 seconds
- **THEN** the launch is refused naming each provider, its state and the fix
- **AND** no worktree, record or backend session is created and no credential is printed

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
