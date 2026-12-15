## ADDED Requirements

### Requirement: Planning-writer checks run when Beads configures Git hooks

When Git's `core.hooksPath` resolves to the repository's `.beads/hooks`, the
installed active `pre-commit` hook SHALL run Beads' existing pre-commit behavior
and Nogging's planning-writer authorization check. The Nogging check SHALL
refuse a staged OpenSpec change unless the current checkout and session hold
valid planning authority. An unsupported custom hook path SHALL be left
unchanged and reported by the installer.

#### Scenario: Execution commit cannot use the Beads hook path to edit OpenSpec

- **WHEN** an execution session stages an OpenSpec edit and attempts a commit
- **AND** Git uses `.beads/hooks`
- **THEN** the active pre-commit hook refuses the commit
- **AND** the Beads pre-commit hook has run once

#### Scenario: Authorized planning commit remains allowed

- **WHEN** the planning session stages an approved OpenSpec change under its
  valid planning lock
- **AND** Git uses `.beads/hooks`
- **THEN** the active pre-commit hook allows the planning-writer check to pass
