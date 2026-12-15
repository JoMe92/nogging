## MODIFIED Requirements

### Requirement: The `/discovery-review` command triages discoveries without the planning lock

The project SHALL provide a `/discovery-review` command that lists every pending
discovery with blocking discoveries first and offers, per discovery, to carry it
into a planning session, acknowledge it so it stops being surfaced, or leave it
pending. The list SHALL be an index with one line per pending discovery, and
the command SHALL show the human-readable note of each discovery it walks the
operator through before offering the outcomes. The command SHALL NOT acquire
the planning lock and SHALL NOT write any file under `openspec/`.

#### Scenario: Pending discoveries are shown blocking-first

- **WHEN** `/discovery-review` is invoked and one or more discoveries are pending
- **THEN** the discoveries are listed as an index, one line each
- **AND** discoveries whose Bead status is `blocked` appear before the others

#### Scenario: A discovery's note is shown before its outcome is offered

- **WHEN** `/discovery-review` walks the operator through a pending discovery
- **THEN** it shows that discovery's human-readable note with `nogg discoveries --show <id>`
- **AND** only then offers to carry it, acknowledge it or leave it pending

#### Scenario: Review does not enter planning mode

- **WHEN** `/discovery-review` is invoked
- **THEN** no planning lock is acquired
- **AND** no file under `openspec/` is created or modified

#### Scenario: A discovery is acknowledged

- **WHEN** the operator chooses to acknowledge a discovery during `/discovery-review`
- **THEN** the discovery is recorded as acknowledged through the acknowledgement mechanism
- **AND** a subsequent `/discovery-review` no longer lists that discovery

## ADDED Requirements

### Requirement: Planning validation names its change

`nogg validate <change>` SHALL report what decides whether the named live
change can be materialized and worked: its task-format and lite-spec findings,
its task-sizing and task-ID NOTEs, and every mapping defect that
`materialize <change>` would refuse. It SHALL exit 0 when nothing about the
change fails, whatever other changes hold, and SHALL state how many mapping
defects of other changes it left out.

#### Scenario: Another change's defect does not fail this change

- **WHEN** a change is valid and a Bead of another change has incomplete OpenSpec labels
- **THEN** `nogg validate <change>` exits 0 and prints one line saying it left out one defect of another change
- **AND** a bare `nogg validate` still fails and names that Bead

#### Scenario: A defect of this change fails it

- **WHEN** an open task of the named change has no Bead yet and its `Check:` demands the full suite
- **THEN** `nogg validate <change>` fails and names that task

#### Scenario: validate and materialize agree on mapping defects

- **WHEN** a mapping defect is repository-wide or scoped to the named change
- **THEN** `nogg validate <change>` fails on it and `materialize <change>` refuses it
- **AND** when the defect is scoped only to another change, `nogg validate <change>` passes and `materialize <change>` is not refused for it

### Requirement: Change validation stays local to the change

`nogg validate <change>` SHALL run no host check and write no file. A name
that is not a live change SHALL be refused with exit code 2. A bare
`nogg validate` SHALL behave as before. The `/plan` prompts SHALL validate the
planned change with `nogg validate <change>` beside
`openspec validate <change> --strict --no-interactive`.

#### Scenario: No host check and no write

- **WHEN** `nogg validate <change>` runs in a repository with no tmux, herdr, systemd or Pi and no OpenSpec sentinel
- **THEN** it reports only the change's findings and leaves every file as it was

#### Scenario: An unknown or archived change is refused

- **WHEN** `nogg validate <name>` names no live change
- **THEN** it exits 2 with a message naming `<name>`

#### Scenario: The planning prompts name the change

- **WHEN** a runtime's `/plan` prompt reaches its validation step
- **THEN** it runs `nogg validate <change>` and `openspec validate <change> --strict --no-interactive` for the planned change
