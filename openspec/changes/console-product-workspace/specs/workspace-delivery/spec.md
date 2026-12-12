## ADDED Requirements

### Requirement: Triage decisions in one actionable Inbox

Inbox SHALL show evidence, urgency, impacted work and available responses for decisions, separately from watch items. An unanswered report SHALL remain traceable across a new turn or deferred reminder.

#### Scenario: A session becomes active after a blocker and a CI read becomes stale

- **WHEN** a session becomes active after a blocker and a CI read becomes stale
- **THEN** the report is still inspectable, stale data is marked and deferring it changes no worker state

### Requirement: Answer one current worker question with a verified receipt

An answer SHALL target only one current, eligible Lead question. The owner SHALL see transport acknowledgement and problem resolution as distinct states. Unknown delivery SHALL never trigger blind retransmission.

#### Scenario: The original session ends and a replacement claims the same Bead

- **WHEN** the original session ends and a replacement claims the same Bead
- **THEN** delivery is refused as stale and the replacement receives no inherited text

### Requirement: Intervene in a running task or return a scope decision to planning

Owners SHALL be able to confirm bounded steering for the current task, request replanning or explicitly stop an eligible Lead while retaining its work. A new task scope SHALL require fresh approval.

#### Scenario: A user chooses stop while a Lead has uncommitted changes

- **WHEN** a user chooses stop while a Lead has uncommitted changes
- **THEN** the preview names the work at risk and a confirmed stop preserves it without cleanup or automatic restart

### Requirement: Explain the real execution queue and let owners order eligible work

The queue SHALL explain eligibility, adopted order, owner priority, blocking edges and launch constraints. Reordering SHALL be versioned and SHALL never bypass dependencies, permissions or conflicts.

#### Scenario: A high priority item depends on unfinished work

- **WHEN** a high priority item depends on unfinished work
- **THEN** the next permitted peer is shown and the reason names the dependency instead of advertising an impossible start

### Requirement: Control which releases are eligible for automatic work

Automatic admission SHALL be opt-in per approved revision. The owner SHALL be able to constrain eligible starts by capacity, budget, routing and time and suspend future starts independently of active work.

#### Scenario: An owner pauses admissions during a run

- **WHEN** an owner pauses admissions during a run
- **THEN** already running Leads continue, the next automatic admission is refused and the control states exactly what paused

### Requirement: Process authorised work through the existing orchestrator and launch path

The existing orchestrator SHALL start only explicitly enrolled and currently eligible work via a bounded admission check. Concurrent or interrupted starts SHALL be reconciled against actual sessions. Without approved setup or reliable required facts automatic admission SHALL remain inactive.

#### Scenario: A manual release races two authorised runs for the final slot

- **WHEN** a manual release races two authorised runs for the final slot
- **THEN** at most one worker starts and a later run reconciles uncertain launches before spending another slot

### Requirement: Review a feature with evidence and request specific rework

Reviews SHALL distinguish CI, evidence, technical completion and the human verdict. Acceptance SHALL neither merge a PR nor sign a report. A rejection SHALL preserve its reason, selected return path and earlier rounds.

#### Scenario: The owner rejects an outcome that passed CI

- **WHEN** the owner rejects an outcome that passed CI
- **THEN** one review round records the reason and chosen route without auto-merging, signing or duplicating rework
