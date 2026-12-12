## ADDED Requirements

### Requirement: Edit a versioned plan alongside the chat

An owner SHALL be able to inspect, edit, compare, restore and comment on plan revisions without losing chat context or allowing a stale suggestion to overwrite later work.

#### Scenario: A model suggestion arrives after a concurrent owner edit

- **WHEN** a model suggestion arrives after a concurrent owner edit
- **THEN** both versions are recoverable and the stale patch never overwrites the owner's text

### Requirement: Review architecture diagrams and interface alternatives

A plan SHALL support safe local diagrams and alternative interface layouts with equivalent text. The chosen design and rationale SHALL be bound to the reviewed revision.

#### Scenario: The owner compares two mobile designs and chooses one

- **WHEN** the owner compares two mobile designs and chooses one
- **THEN** the active revision shows the selected option and its rationale with an accessible text equivalent

### Requirement: Review a scoped brief before any formal planning

The transfer preview SHALL show exactly which requirements, sources, decisions, dependencies, open risks and acceptance criteria will be shared. Missing prerequisites and material unanswered questions SHALL prevent transfer.

#### Scenario: A required decision is unanswered or a suggested slice omits a prerequisite

- **WHEN** a required decision is unanswered or a suggested slice omits a prerequisite
- **THEN** Prepare identifies the issue and cannot transfer that scope until resolved

### Requirement: Hand one approved revision to the formal planner exactly once

A confirmed revision SHALL enter formal planning through one recoverable ticket and an isolated planning session. Neither retry nor contention SHALL create duplicate work or grant an execution role permission to edit OpenSpec.

#### Scenario: A double submission meets another planner holding the lock

- **WHEN** a double submission meets another planner holding the lock
- **THEN** at most one ticket exists, no competing write occurs and a retry uses the same receipt

### Requirement: Follow the formal plan through reviewable integration and recovery

The owner SHALL see progress through validation, commit, task creation and integration. The actual implementation base SHALL contain the approved task mapping and required commits before any worker starts.

#### Scenario: A planning commit exists only in the canonical local checkout while workers start from origin/develop

- **WHEN** a planning commit exists only in the canonical local checkout while workers start from origin/develop
- **THEN** the owner sees the missing base and no implementation can launch until the mapped revision is reachable

### Requirement: Release only an explicitly reviewed implementation scope

Implementation SHALL require separate explicit consent tied to the exact plan version and execution scope. Backlog, review, release and future automatic starts SHALL be distinct choices with visible consequences.

#### Scenario: The plan changes after confirmation was opened

- **WHEN** the plan changes after confirmation was opened
- **THEN** the release fails with an inspectable diff and no worker starts on the stale approval
