## ADDED Requirements

### Requirement: Closing a valid non-task Bead needs no checkbox

For closed standalone or valid follow-up Beads, `nogg task-done` SHALL use the
canonical mapping classification, explain why no tick applies and succeed
idempotently without changing files or labels. Open Beads and invalid or unreadable
mappings SHALL fail closed. Existing fast-lane eligibility and size checks SHALL
take precedence. Mapped tasks SHALL retain tick, duplicate and mismatch checks.

#### Scenario: An operator-assigned standalone fix is complete

- **WHEN** a closed Bead carries only the discovery label and task-done runs twice
- **THEN** both runs succeed without a tick or a spurious blocked signal

#### Scenario: A legitimate follow-up completes through the broker

- **WHEN** a closed Bead has openspec:followup and exactly one valid change label
- **THEN** direct and brokered calls agree and the change checklist stays unchanged

#### Scenario: An incomplete mapping stays visible

- **WHEN** a closed Bead carries a change label without a task or follow-up marker
- **THEN** the command fails and names the missing task mapping

#### Scenario: A fast-lane violation cannot bypass review

- **WHEN** a fast-lane Bead exceeds the configured limit
- **THEN** the existing refusal still applies even though no task is mapped
