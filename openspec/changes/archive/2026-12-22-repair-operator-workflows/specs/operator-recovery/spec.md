# Operator recovery and inspection

## Purpose

Restore recoverable state and explain what a waiting operator can verify.

## ADDED Requirements

### Requirement: Retire an abandoned implementation reservation without touching work

Failed implementation allocation SHALL allow safe retry when the same reservation has no worktree, branch, session or filesystem content. Recovery SHALL distinguish an abandoned record from a partial allocation and require affirmative evidence before retirement.

#### Scenario: Worktree creation fails before Git creates any checkout or ref

- **WHEN** worktree creation fails before Git creates any checkout or ref
- **THEN** the failed attempt leaves no orphan reservation and the same Bead can retry at a writable path

#### Scenario: A surviving branch, active owner, unknown Git state or nonempty path is detected

- **WHEN** a surviving branch, active owner, unknown Git state or nonempty path is detected
- **THEN** cleanup refuses, preserves all evidence and names the safe next inspection

### Requirement: Reject a hostless multi-machine loop before any write

The existing loop host requirement SHALL be checked against the complete proposed configuration before creating a prompt, approval or definition. Removing only the offending entry SHALL be possible when the result is valid and ownership permits removal.

#### Scenario: An enabled loop is added without a host under multi-machine mode

- **WHEN** an enabled loop is added without a host under multi-machine mode
- **THEN** the command refuses before writing and reports the missing host, with existing files unchanged

#### Scenario: The previously stored hostless entry is removed

- **WHEN** the previously stored hostless entry is removed
- **THEN** only its definition, owned prompt and approval are removed and all other valid loops retain their approvals

### Requirement: Expose the active phase of slow startup checks

Human startup checks SHALL identify their start and current long phase before blocking. Machine-readable output, command exit status and the read-only character of diagnostics SHALL be preserved.

#### Scenario: Recover waits on a slow tracker

- **WHEN** recover waits on a slow tracker
- **THEN** a flushed diagnostic identifies the waiting phase before the tracker responds

#### Scenario: An operator consumes structured output or a healthy fast run

- **WHEN** an operator consumes structured output or a healthy fast run
- **THEN** stdout remains compatible and no false blocked state is created

### Requirement: Explain delayed Bead writes during multi-machine sync

Nogging-managed waits for a Bead claim or write SHALL distinguish elapsed waiting, observed sync activity and an unknown cause. Guidance SHALL avoid duplicate writes and describe how to reconcile the outcome of an interrupted command.

#### Scenario: A claim waits while a managed Dolt push is observed

- **WHEN** a claim waits while a managed Dolt push is observed
- **THEN** the reader sees an elapsed wait and observed activity without an invented lock holder or second claim

#### Scenario: A timed-out claim later succeeds

- **WHEN** a timed-out claim later succeeds
- **THEN** the operator is directed to verify state before another attempt and the original outcome remains inspectable

### Requirement: Make routine session inspection compact and filterable

An operator SHALL be able to filter session lists by live state, Bead and role and read a short last-signal summary or bounded log tail. Explicit complete output SHALL remain available. No summary SHALL expose unredacted input.

#### Scenario: Ten live sessions appear among hundreds of historical records

- **WHEN** ten live sessions appear among hundreds of historical records
- **THEN** the brief running view lists those ten in under 2 KiB for the documented fixture and preserves role and status

#### Scenario: A session has an old signal or no readable event stream

- **WHEN** a session has an old signal or no readable event stream
- **THEN** the summary labels the last known event and age or says unknown without manufacturing completion

### Requirement: Explain a zero-check observation without asserting success

Existing operator check summaries SHALL distinguish a successful empty check observation from running checks and a failed lookup. An empty rollup SHALL never certify passing CI or change automated admission.

#### Scenario: GitHub returns a valid empty rollup for a PR

- **WHEN** GitHub returns a valid empty rollup for a PR
- **THEN** inspection states that no checks were reported and that the presence of required CI is unverified

#### Scenario: A pending check arrives later or the provider becomes unavailable

- **WHEN** a pending check arrives later or the provider becomes unavailable
- **THEN** the current state reflects pending or unknown evidence, without retaining a false green result
