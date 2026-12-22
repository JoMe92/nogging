# Consumer evidence and checkout integrity

## Purpose

Protect newly mirrored evidence and check that trusted writers only change their assigned scope.

## ADDED Requirements

### Requirement: Protect Bead notes before sync writes tracked evidence

Sync SHALL apply the supported privacy filters before persisting a newly mirrored Bead note. A failed check SHALL withhold unsafe text without modifying the source note or previously committed history.

#### Scenario: A note contains synthetic sensitive assignments, private addresses and an ordinary commit reference

- **WHEN** a note contains synthetic sensitive assignments, private addresses and an ordinary commit reference
- **THEN** generated evidence retains reviewable safe references, omits sensitive values and never logs the unfiltered text

#### Scenario: The scanner is unavailable or the same entry is synced again

- **WHEN** the scanner is unavailable or the same entry is synced again
- **THEN** no raw fallback or duplicate evidence is emitted and the original note remains unchanged

### Requirement: Check planning and sync authority for protected commits

The shipped pre-commit guard SHALL verify current writer authority and checkout scope before accepting protected changes. Environment strings alone SHALL confer no authority. The verified mechanical completion path and legitimate planning and sync commits SHALL continue to work.

#### Scenario: The asserted planning writer has no live matching planning authority or is in a different checkout

- **WHEN** the asserted planning writer has no live matching planning authority or is in a different checkout
- **THEN** the staged plan change is refused without modifying user work

#### Scenario: An authorised sync or mechanical completion operation supplies only its permitted changes

- **WHEN** an authorised sync or mechanical completion operation supplies only its permitted changes
- **THEN** the commit can proceed within its scope and extra plan edits are refused

### Requirement: Allow a branch that names exactly one mapped task

A task-specific branch SHALL resolve to exactly one valid live or archived task. Worktree allocation SHALL additionally verify that the supplied Bead is mapped to that task. Other valid branch conventions SHALL continue to work.

#### Scenario: The task identified by a branch exists once and its Bead agrees

- **WHEN** the task identified by a branch exists once and its Bead agrees
- **THEN** allocation, pre-push and CI accept the branch using the same convention

#### Scenario: An identifier is absent, duplicated, a prefix collision or mapped to another Bead

- **WHEN** an identifier is absent, duplicated, a prefix collision or mapped to another Bead
- **THEN** the applicable check refuses with a correction and creates no allocation
