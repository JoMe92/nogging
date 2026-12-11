## ADDED Requirements

### Requirement: Pi can be preferred with one reversible command

`nogg route preset pi-first` SHALL print a routing file that puts Pi first,
then Codex, then Claude, for the Lead and specialist roles, leaving planning
and the orchestrator unrouted, and SHALL show the decision per role and tier.
With `--write` it SHALL write the host-local routing path only when no routing
file exists there, validate it, and mark it as the preset. It SHALL refuse an
existing file and show the difference.

#### Scenario: An existing routing file is not overwritten

- **WHEN** a host-local routing file exists and `nogg route preset pi-first --write` runs
- **THEN** the file is unchanged, the command is refused, and the difference is shown

### Requirement: The way back takes only what the preset wrote

`nogg route preset remove` SHALL delete the routing file only when it still
matches the preset exactly, and SHALL otherwise keep it and name it.

#### Scenario: Removal takes back only the preset

- **WHEN** the operator edited the preset file and runs `nogg route preset remove`
- **THEN** the file is kept and the command names it as edited

### Requirement: An install without Pi is unchanged

`init`, `update` and the preset SHALL write no routing file unasked and no file
under `~/.pi`, `~/.codex` or `~/.claude`. With Pi absent, a routed launch SHALL
skip Pi with the recorded missing-CLI reason and launch the next runtime, and
`doctor` SHALL pass.

#### Scenario: Without Pi the next runtime launches

- **WHEN** the Pi-first preset is written and `pi` is not on PATH
- **THEN** a Lead launch records Pi as skipped for a missing CLI and launches Codex

#### Scenario: Personal configuration is untouched

- **WHEN** `init`, `update` and `route preset pi-first --write` run
- **THEN** every file under the user's Pi, Codex and Claude configuration directories is unchanged

### Requirement: The runtimes are compared by measurement

`scripts/runtime-compare` SHALL read only Nogging's records, ledgers, check
evidence, token store, session logs and the process tree's load, never a
transcript, and SHALL report per session the runtime, model, hand-off result,
lost or duplicate deliveries, resume time, operator interventions, tokens
including specialist children and cache, wall time, and peak CPU and memory.

#### Scenario: Measures come only from Nogging's outputs

- **WHEN** the collector runs over a fixture run
- **THEN** it opens no transcript or session file of a runtime and reports every field, or `unknown`

### Requirement: The comparison covers planning and the same model where possible

The live comparison SHALL run one small planning session per runtime beside
the Lead tasks, and SHALL run Pi on the same model as Claude or Codex wherever
the Product Owner has registered that provider in Pi, recording the model
difference elsewhere. The Pi-first preset SHALL leave planning unrouted until
a planning revision has read the report.

#### Scenario: A registered provider gives a same-model run

- **WHEN** the Anthropic credential is ready in Pi at the time of the comparison
- **THEN** the Pi runs beside Claude use the same Claude model, and the report says so

#### Scenario: The preset keeps planning where it is

- **WHEN** `nogg route preset pi-first` prints its file
- **THEN** the file routes Lead and specialist work and has no planning entry
