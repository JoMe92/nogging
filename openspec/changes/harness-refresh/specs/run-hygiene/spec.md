## ADDED Requirements

### Requirement: doctor names host state that no command owns

`doctor` SHALL print one NOTE, never a failure, that lists the top-level
entries under the canonical checkout's `.nogging/state/` whose names no
Nogging command owns, each with its age in days. It SHALL point to the manual
cleanup in `docs/failure-recovery.md`. It SHALL NOT delete, move or rewrite
any entry. Owned entries SHALL NOT be listed, whatever their age.

#### Scenario: A leftover file is listed

- **WHEN** `.nogging/state/` holds `branches-before-cleanup-20261026.txt` beside the owned `sessions` and `worktrees` directories
- **THEN** doctor prints a NOTE listing that file with its age and not listing `sessions` or `worktrees`
- **AND** every entry is still present afterwards

#### Scenario: A clean state directory is quiet

- **WHEN** every top-level entry is owned
- **THEN** doctor prints no unowned-state NOTE
