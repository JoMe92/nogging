## ADDED Requirements

### Requirement: The orchestrator retires completed one-shot children

The orchestrator SHALL explicitly classify short delegated checks, reviews and lookups at launch,
record the result on the Bead, and retire only a direct successful child without outstanding work,
owner intervention or a retention request. It SHALL use the host's supported operation and record
the outcome. The common policy SHALL keep a child on missing evidence.

#### Scenario: An accepted T3 check returns
- **WHEN** a single short check has returned successfully and the parent has recorded and resolved it
- **THEN** the parent archives only that child with T3 and records the outcome without deleting history

#### Scenario: The parent still needs the child
- **WHEN** a child is long-lived, pinned, busy, failed, unresolved, owner-directed or of uncertain identity
- **THEN** the orchestrator keeps the child and reports the reason

#### Scenario: Another backend hosts the work
- **WHEN** a short named session has finished and passed the same handoff checks
- **THEN** the orchestrator uses only that host's safe named cleanup and preserves the Bead evidence
