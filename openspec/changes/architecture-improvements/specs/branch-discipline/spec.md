## MODIFIED Requirements

### Requirement: Local pre-push check mirrors the branch convention

Nogging SHALL install its `pre-push` branch check in the active Git hook
directory. When that directory is `.beads/hooks`, installation SHALL preserve
and run any existing Beads `pre-push` behavior before the Nogging check. A
refusal from either hook SHALL block the push. A custom configured hook path
remains untouched and is reported as unsupported by the installer.

#### Scenario: Bad branch name blocks push

- **WHEN** `core.hooksPath` resolves to `.beads/hooks`
- **AND** a push starts from a branch that violates the naming convention
- **THEN** Nogging's pre-push check blocks the push
- **AND** an existing Beads pre-push hook has run once

#### Scenario: Conforming branch pushes

- **WHEN** a push starts from a branch that satisfies the naming convention
- **AND** `core.hooksPath` resolves to `.beads/hooks`
- **THEN** Nogging's pre-push check allows the push

#### Scenario: Hook is installed by install-hooks

- **WHEN** `scripts/install-hooks` runs with `.beads/hooks` as the active
  directory
- **THEN** Nogging's pre-push check is present in the active hook chain

#### Scenario: Existing Beads pre-push refusal is preserved

- **WHEN** an existing Beads pre-push hook returns nonzero
- **THEN** the push is blocked before Nogging's check runs
