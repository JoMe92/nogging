## REMOVED Requirements

### Requirement: Protect Bead notes before sync writes tracked evidence

**Reason**: `sync` writes no tracked evidence any more. Replaced by "Protect Bead notes before
the archive record writes tracked evidence", which keeps the same filter.

**Migration**: None. Evidence an older `sync` wrote stays as committed.

### Requirement: Check planning and sync authority for protected commits

**Reason**: `sync` makes no commit and the mechanical completion path no longer exists.
Replaced by "Check planning authority for protected commits".

**Migration**: None. A planning commit works as before.

## ADDED Requirements

### Requirement: Protect Bead notes before the archive record writes tracked evidence

The archive record SHALL apply the supported privacy filters before it writes a Bead note into
tracked evidence. A failed check SHALL withhold the unsafe note whole, without changing the
note in Beads or committed history.

#### Scenario: A note contains synthetic sensitive assignments, private addresses and an ordinary commit reference

- **WHEN** the archive record writes the entry of a Bead whose note contains synthetic sensitive assignments, private addresses and an ordinary commit reference
- **THEN** the entry keeps reviewable safe references, omits the sensitive values and never logs the unfiltered text

#### Scenario: The scanner is unavailable or the same entry is written again

- **WHEN** the scanner is unavailable, or the archive record runs again for an entry the log already holds
- **THEN** no raw fallback and no duplicate entry is written, and the note in Beads is unchanged

### Requirement: Check planning authority for protected commits

The shipped pre-commit guard SHALL verify current writer authority and checkout scope before
it accepts a staged `openspec/` change. Environment strings alone SHALL confer no authority.
It SHALL admit a planning commit by the planning lock's owner and the narrow install writer,
and nothing else: neither a task tick nor a `sync` writer claim.

#### Scenario: The asserted planning writer has no live matching planning authority or is in a different checkout

- **WHEN** the asserted planning writer has no live matching planning authority or is in a different checkout
- **THEN** the staged plan change is refused without modifying user work

#### Scenario: A staged task tick is refused with guidance

- **WHEN** an execution commit stages only a `- [ ]` to `- [x]` flip of its own task row
- **THEN** the commit is refused, the message says that status lives in Beads and names `git restore --staged`, and the staged file is unchanged

#### Scenario: The tick check refuses everything

- **WHEN** a hook copy from before this change runs `nogg task-tick-check` with a staged tick
- **THEN** it refuses with the same message

#### Scenario: A sync writer claim is refused

- **WHEN** a commit asserts the `sync` writer and stages an `openspec/` change
- **THEN** the commit is refused

#### Scenario: A planning commit still works

- **WHEN** the planning lock's owner commits a staged change under `openspec/` as the `planning` writer
- **THEN** the commit proceeds
