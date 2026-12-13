## ADDED Requirements

### Requirement: Pi can be selected as the orchestrator runtime

`scripts/nogg orchestrator start --agent pi` SHALL select Pi with native
control and run it as the one Orchestration Agent under the same canonical
lock, unit and fixed tmux session as Claude and Codex, on tmux only. `--control
happier` with Pi SHALL be refused before any change. A repeated matching start
SHALL be idempotent, and another selection while an orchestrator may be live
SHALL be refused.

#### Scenario: Pi can be selected as the orchestrator

- **WHEN** no orchestrator is live and `orchestrator start --agent pi` runs on a trusted checkout
- **THEN** one Pi session starts under the fixed orchestrator name and its record names agent `pi` and role `orchestrator`

#### Scenario: A second start is refused

- **WHEN** a Pi orchestrator is live and `orchestrator start --agent claude` runs
- **THEN** the start is refused before the selection changes and the Pi session keeps running

### Requirement: A Pi orchestrator is adopted only on verified identity

The supervisor SHALL adopt a live Pi orchestrator only when its record names
the role `orchestrator`, the agent `pi`, the main checkout, the recorded Pi
session ID and the process identity, and its readiness marker names the same
Pi session ID. A recordless or mismatched singleton SHALL be reported as
unknown and SHALL be neither adopted nor terminated.

#### Scenario: An unverified singleton is not adopted

- **WHEN** the fixed tmux session exists but its readiness marker names another Pi session ID
- **THEN** the supervisor reports unknown ownership and neither adopts nor kills the session

### Requirement: A Pi orchestrator starts only on operator-given trust

Start, cold run, full restart and cold service recovery of a Pi orchestrator
SHALL check, before any lock, selection change or spawn, that Pi's trust store
records the main checkout as trusted, and SHALL refuse otherwise with the
operator step. The launcher SHALL NOT pass `--approve`, answer a dialog or
write Pi's trust store.

#### Scenario: An untrusted checkout is refused before anything starts

- **WHEN** Pi's trust store has no decision for the main checkout and `orchestrator start --agent pi` runs
- **THEN** the start is refused naming `/trust` in the main checkout
- **AND** no lock is taken, the selection is unchanged and no Pi process starts

### Requirement: A Pi orchestrator start never changes Pi's configuration

The hashes of Pi's personal settings, its trust store and the project's Pi
settings SHALL be taken before a Pi orchestrator starts and compared once it
reports ready. A difference SHALL stop only the owned runtime, record the
difference and keep the orchestrator from being reported healthy, without
restoring any file. Pi's credential store SHALL be outside this check.

#### Scenario: A configuration change made by the start is caught

- **WHEN** the Pi process writes its personal settings file during start
- **THEN** the owned runtime is stopped, the difference is recorded and status does not report the orchestrator healthy

### Requirement: A Pi orchestrator is reachable from a phone through the Console

When the orchestrator runs on Pi, the Product Owner SHALL be able to read its
recent conversation and send it a confirmed message from the Console on a
phone, after the Console's one-time login. Claude and Codex orchestrators SHALL
keep their native remote control.

#### Scenario: A message from the phone reaches the Pi orchestrator

- **WHEN** the Product Owner, logged in to the Console on a phone, sends a benign message to a ready Pi orchestrator
- **THEN** the Console reports `delivered (started)` or `delivered (queued)` and the reply appears in the conversation view

### Requirement: A Pi orchestrator resumes exactly its own conversation

A full restart, service recovery and the start after a reboot SHALL resume a
Pi orchestrator with its recorded Pi session ID under the identity checks of
exact Pi resume, never by recency. A recorded launch that never received a
message SHALL cold-start again with the same ID. An established conversation
that cannot be verified SHALL fail with a recovery instruction and keep its
checkpoint.

#### Scenario: The Pi orchestrator returns to its own conversation

- **WHEN** the Pi orchestrator process dies and the service restarts it
- **THEN** Pi starts with the recorded session ID and the conversation continues

#### Scenario: A lost conversation is not replaced

- **WHEN** the recorded session file of an established Pi orchestrator conversation is missing
- **THEN** the start fails with a recovery instruction, the checkpoint is kept and no new conversation starts

### Requirement: A Pi orchestrator receives digests and loop sends unchanged

Wake digests, keep-warm messages and loop sends SHALL reach a Pi orchestrator
through the existing `session send` path, which for Pi is the acknowledged
inbox. No behaviour of dispatch, loops or session wake SHALL change for it.

#### Scenario: A wake digest reaches the Pi orchestrator

- **WHEN** `session dispatch` holds a digest for the orchestrator and the orchestrator runs on Pi
- **THEN** the digest is delivered through the inbox and acknowledged, with no change to the dispatcher
