## ADDED Requirements

### Requirement: The orchestrator can sweep integrated work

Nogging SHALL preview merged work in the main checkout, with a reason for each retained item.
Applying the sweep SHALL require explicit scope and revalidation. It SHALL only remove clean,
idle, integrated worktrees it owns and exact integrated branch tips. It SHALL require a separate
opt-in and a matching tip for origin deletion.

#### Scenario: An integrated task and its checkout
- **WHEN** a closed task's clean recorded checkout and matching branch have reached origin/develop
- **THEN** preview changes no refs or files and applying the selected cleanup retires its checkout, record and local ref

#### Scenario: An old branch survives the checkout
- **WHEN** the operator explicitly includes unrecorded branches and requests origin cleanup
- **THEN** an eligible old branch can be retired locally and on origin, and a repeat does no harm

#### Scenario: Unfinished or host-owned work
- **WHEN** evidence is missing, work is dirty, protected, active, locked, unmerged, changed since inspection or managed by T3
- **THEN** the affected resource stays intact and the explanation identifies the blocker
