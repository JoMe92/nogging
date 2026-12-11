## MODIFIED Requirements

### Requirement: Live status merges backend status and lifecycle events

Each session SHALL carry a `status` (`working`, `idle`, `limit`, `blocked`, `needs_input`, `done`,
`stopped`, `failed` or `unknown`) and a `status_source` (`event`, `rollout`, `herdr`, `pane` or
`record`), decided by Nogging's existing one-shot session classification plus the latest `done` or
`blocked` signal. The signal SHALL decide the status only when it is not older than the live
classification's evidence; an older signal SHALL leave the live status and source in place. A session
whose lifecycle state is `running` or `idle` SHALL NOT be `done` without a `done` signal that is not
older than its live evidence. A `limit` SHALL carry its reset time when known. A herdr failure SHALL
fall back to the next source and SHALL NOT fail the listing. `nogg api session` SHALL add
`signal_is_current`, true when the latest signal decided the status.

#### Scenario: A herdr session shows herdr's status

- **WHEN** a live herdr session's matching agent reports `working`
- **THEN** its entry shows `status` `working` and `status_source` `herdr`, unless a fresher structured
  event says otherwise

#### Scenario: A tmux session shows its lifecycle state

- **WHEN** a tmux session's latest structured event classifies as idle
- **THEN** its entry shows `status` `idle` and `status_source` `event`

#### Scenario: A usage limit is shown with its reset

- **WHEN** a Codex session's latest turn ended with a usage-limit error naming a reset time
- **THEN** its entry shows `status` `limit` and that reset time

#### Scenario: herdr down does not break the list

- **WHEN** the herdr server does not answer
- **THEN** the listing still succeeds, and herdr sessions fall back to another source

#### Scenario: A resumed Lead is not blocked

- **WHEN** a Lead signalled `blocked` at 10:00 and its latest structured event at 10:20 classifies as
  working
- **THEN** its entry shows `status` `working` with source `event`, and `nogg api session` reports the
  `blocked` signal with `signal_is_current` false

#### Scenario: A fresh signal still decides

- **WHEN** a Lead signalled `done` after its latest structured event
- **THEN** its entry shows `status` `done` with source `record`

#### Scenario: A running Lead without a done signal is not done

- **WHEN** a running Lead's events hold only turn starts and no signal
- **THEN** its entry does not show `status` `done`

### Requirement: `nogg api routing` shows how agents are chosen

`nogg api routing` SHALL return, per role, the ordered routing entries of the agent routing file
(agent, backend, eligible tiers, model per tier) or the statement that no routing file exists; the
default harness and backend; per harness and tier, the model and effort with their source (`table` or
`project`) and, for an overridden value, the table's value; and `pending_settings`, the open settings
request Beads with id, tier, agent, requested model and effort, status and the live Lead's session
name. An invalid routing file SHALL be reported as data with its validation error, not as a failure of
the verb.

#### Scenario: No routing file

- **WHEN** the repository has no routing file
- **THEN** `nogg api routing` reports `routing_file` as absent and the default harness

#### Scenario: An invalid routing file is shown, not fatal

- **WHEN** the routing file has a duplicate key
- **THEN** `nogg api routing` exits 0 and its data names the file and the validation error

#### Scenario: A model override is reported with its source

- **WHEN** `tier_overrides` sets the Codex model of tier `complex`
- **THEN** that cell carries `model_source` `project` and the table's model as `table_model`

#### Scenario: Pending settings requests are listed

- **WHEN** one open Bead labelled `nogg:settings` requests a Claude effort for tier `routine`
- **THEN** `pending_settings` lists it with its id, tier, agent and effort
