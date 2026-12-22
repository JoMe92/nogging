# beads-sync Specification

## Purpose

Defines durable and idempotent reconciliation of approved OpenSpec tasks, Beads execution evidence and discovery review.

## Requirements

### Requirement: Closed mapped Beads are reconciled into OpenSpec

The mechanical sync SHALL enumerate every mapped Bead whose status is `closed`,
in addition to non-closed mapped Beads, and SHALL mirror each closed mapped Bead
to its mapped task checkbox and to the change's `execution-log.md`. The mirror
SHALL be idempotent: running sync again after a closed mapped Bead has been
mirrored SHALL NOT add a second execution-log entry for the same closure and
SHALL NOT modify an already-checked task.

#### Scenario: A closed mapped Bead is mirrored on the next sync

- **WHEN** a mapped Bead is closed and sync runs
- **THEN** the mapped task in `tasks.md` is checked
- **AND** an execution-log entry for that Bead closure is appended to the change's `execution-log.md`

#### Scenario: Re-running sync does not duplicate a mirrored closure

- **WHEN** a closed mapped Bead has already been mirrored by a previous sync
- **AND** sync runs again with no other change
- **THEN** no new execution-log entry is written
- **AND** the mapped task checkbox is left unchanged
- **AND** sync reports that it made no changes

#### Scenario: A Bead closed between sync runs is still mirrored

- **WHEN** a mapped Bead was open at the previous sync and is closed before the next sync
- **THEN** the next sync mirrors its closure to the task checkbox and the execution log

### Requirement: Materialization is idempotent across closed Beads

`scripts/specforge materialize` SHALL NOT create a second Bead for a task that
already has a mapped Bead, regardless of that Bead's status. The check for an
existing mapped Bead SHALL enumerate closed Beads, not only non-closed ones, so
that re-running materialization for a change whose tasks are partly done does
not duplicate the Beads of the finished tasks.

#### Scenario: Re-materializing a partly-done change creates no duplicates

- **WHEN** every task of a change is already mapped to a Bead and some of those Beads are closed
- **AND** `scripts/specforge materialize <change>` runs again
- **THEN** no new Bead is created

#### Scenario: Only a newly added task is materialized

- **WHEN** a change gains one new task and its other tasks are mapped to Beads that are now closed
- **AND** `scripts/specforge materialize <change>` runs
- **THEN** exactly one Bead is created, for the new task

### Requirement: Execution-log entries record closure evidence

Each execution-log entry written for a Bead closure SHALL record the Bead ID,
the closure timestamp, the Bead's human-readable note, and any implementation
commit references that can be determined. When no implementation commit
reference can be determined, the entry SHALL still be written and SHALL state
that none was found.

#### Scenario: Entry includes commit references when present

- **WHEN** sync mirrors a closed Bead whose closure can be tied to one or more implementation commits
- **THEN** the execution-log entry lists those commit references
- **AND** the entry includes the Bead ID and the closure timestamp
- **AND** the entry includes the Bead's human-readable note

#### Scenario: Entry is written even without a commit reference

- **WHEN** sync mirrors a closed Bead and no implementation commit reference can be determined
- **THEN** the execution-log entry is still written
- **AND** the entry states that no implementation commit reference was found

#### Scenario: The Bead note is preserved verbatim

- **WHEN** sync mirrors a closed Bead that has a human-readable note
- **THEN** the note text appears in the execution-log entry without being reformatted or truncated

### Requirement: Discovery review surfaces closed discoveries

Discovery review SHALL enumerate every Bead carrying the `discovery` label
regardless of the Bead's status, so that a discovery closed before a planning
session reviews it is not omitted. A discovery that a planning session has
explicitly acknowledged SHALL stop being surfaced; a discovery that has not been
acknowledged SHALL keep being surfaced whether it is open or closed. Acknowledgements SHALL be stored in repository-shared durable state and remain visible across linked worktrees and after their cleanup. Writes SHALL be atomic and concurrent additions SHALL not lose earlier acknowledgements. Existing per-checkout ledgers SHALL be merged without erasing any acknowledged ID. Blocking
discoveries SHALL continue to be presented before non-blocking ones.

#### Scenario: An open discovery is listed

- **WHEN** an open Bead carries the `discovery` label and has not been acknowledged
- **THEN** discovery review lists it

#### Scenario: A closed, unacknowledged discovery is listed

- **WHEN** a Bead carries the `discovery` label, is closed, and has not been acknowledged
- **THEN** discovery review lists it and marks it as closed and awaiting review

#### Scenario: An acknowledged discovery is not listed

- **WHEN** a planning session has acknowledged a discovery-labelled Bead
- **THEN** discovery review no longer lists that Bead, regardless of its status

#### Scenario: Blocking discoveries are ordered first

- **WHEN** discovery review lists more than one pending discovery
- **THEN** discoveries whose Bead status is `blocked` appear before the others

### Requirement: Failed syncs are classified and carry bounded retry metadata

A sync that fails SHALL persist a failure record that classifies the failure as
`transient` or `permanent` and includes bounded retry metadata: the number of
consecutive failed attempts, a maximum attempt count, and the earliest time a
retry should be attempted. A failure classified as `permanent` SHALL NOT be
retried automatically. A failure classified as `transient` SHALL be eligible for
automatic retry only until the maximum attempt count is reached. A successful
sync SHALL clear the active failure record.

#### Scenario: A transient failure records retry metadata

- **WHEN** a sync fails for a transient reason such as lock contention
- **THEN** the failure record classifies the failure as `transient`
- **AND** the record includes the attempt count, the maximum attempt count, and the next eligible retry time

#### Scenario: A permanent failure is not retried automatically

- **WHEN** a sync fails because the invariant audit failed
- **THEN** the failure record classifies the failure as `permanent`
- **AND** the record does not schedule an automatic retry

#### Scenario: Retries stop at the attempt cap

- **WHEN** a transient failure has recurred for the maximum number of attempts
- **THEN** the failure record shows no further automatic retry is scheduled

#### Scenario: A successful sync clears the failure record

- **WHEN** a sync succeeds after a previous failure
- **THEN** the active failure record is removed

### Requirement: Multi-machine mode propagates Beads via explicit session-boundary sync

Nogging SHALL provide an opt-in `multi_machine` configuration key, default
`false`. When `true`, a `trusted` or orchestrator-level session SHALL pull
the Beads Dolt remote once at session start, before reading Beads state, and
SHALL push it before ending the session if the session made any Bead write.
A `restricted` session's behavior SHALL be unaffected by this setting — it
writes Beads locally exactly as when the setting is off, and its writes
reach the remote through a later trusted/orchestrator session's push on the
same machine. The default (`false`) SHALL leave every existing behavior
unchanged.

#### Scenario: A trusted session pulls at start and pushes at end

- **WHEN** `multi_machine` is `true`
- **AND** a `trusted` session starts, reads Beads state, makes a Bead write,
  and ends
- **THEN** it pulled the Dolt remote before reading Beads state
- **AND** it pushed the Dolt remote before ending, carrying that write

#### Scenario: A restricted session is unaffected

- **WHEN** `multi_machine` is `true`
- **AND** a `restricted` session makes a Bead write
- **THEN** the write lands in the local Dolt history
- **AND** the session attempts no push and no pull

#### Scenario: The default leaves behavior unchanged

- **WHEN** `multi_machine` is absent or `false`
- **THEN** no session pulls or pushes the Dolt remote as a consequence of
  this requirement

### Requirement: Discovery acknowledgements survive planning worktree retirement

Discovery acknowledgements SHALL remain effective when the planning worktree that recorded them is removed.

#### Scenario: Retire the acknowledging worktree

- **WHEN** a discovery is acknowledged in a planning worktree and that worktree is safely retired
- **THEN** the main checkout and another worktree still omit that discovery from the pending review

### Requirement: Change-associated follow-ups are distinct from mapped tasks

A Bead with openspec:followup and exactly one openspec:change label but no openspec:task label SHALL be a valid non-task follow-up. It SHALL retain change traceability, SHALL NOT satisfy or generate a task checkbox, and SHALL block mapped work only through explicit dependencies. Malformed mappings SHALL remain actionable diagnostics and SHALL NOT be automatically deleted or relabeled.

#### Scenario: Legitimate follow-up

- **WHEN** a labeled non-task follow-up exists for a change
- **THEN** audit accepts its association and sync does not invent a task

#### Scenario: Invalid follow-up mapping

- **WHEN** a follow-up also carries a task label
- **THEN** audit rejects the ambiguous representation and names the Bead

### Requirement: Mapping failures are isolated to identifiable affected changes

Materialize for a target change SHALL refuse only target-affecting or repository-wide ambiguous invariants. Sync SHALL quarantine identifiable affected changes and reconcile unaffected valid changes idempotently. Strict validate/audit SHALL still report all defects nonzero. Unreadable tracker state and genuinely unscopable identity conflicts SHALL fail closed repository-wide.

#### Scenario: Unrelated malformed label pair

- **WHEN** change A has a malformed associated Bead and change B is valid
- **THEN** materialize and sync can process B while naming and skipping A

#### Scenario: Global identity ambiguity

- **WHEN** the system cannot determine unique task ownership
- **THEN** no reconciliation write occurs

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

### Requirement: Discovery review reads the tracker once

`nogg discoveries` SHALL read every pending discovery, with its note, through
one tracker list call. A list entry without a note field SHALL count as an
empty note. It SHALL read each Bead again only when no entry of the list
result carries a note field. The note SHALL NOT be parsed for meaning.

#### Scenario: One tracker call for many discoveries

- **WHEN** 50 discoveries are pending and `nogg discoveries` runs with a stub tracker that counts its calls
- **THEN** the tracker is called once, for the default output, for `--full` and for `--change` alike

#### Scenario: An empty note costs no extra call

- **WHEN** one listed discovery has no note field and the others have notes
- **THEN** the tracker is still called once and `--full` prints that discovery as having no note

#### Scenario: An older tracker without notes in its list

- **WHEN** no entry of the tracker's list result carries a note field
- **THEN** `nogg discoveries --full` reads each listed Bead once and still prints its note

### Requirement: Discovery review prints a bounded index

The default output of `nogg discoveries` SHALL keep the existing count lines
and then print one line per pending discovery, in the existing order, with the
status, the Bead ID, the title cut to at most 100 characters, the closed
marker and the note's line count. It SHALL print no note text.

#### Scenario: The index stays bounded

- **WHEN** a pending discovery has a 500-character title and a 200-line note
- **THEN** its index line holds at most 100 characters of the title and the note's line count, and none of the note

#### Scenario: The count lines are unchanged

- **WHEN** `nogg discoveries` and `nogg api discoveries` read the same tracker state
- **THEN** the count line of `nogg discoveries` is the same as before this change and agrees with `nogg api discoveries`

### Requirement: Discovery notes are shown on request

`nogg discoveries --show <id>...` SHALL print the full block of each named
discovery, acknowledged or not, in the given order. `--full` SHALL print the
complete previous output. `--change <name>` SHALL keep only the discoveries
labelled with that change.

#### Scenario: Notes on request

- **WHEN** `nogg discoveries --show A B` names two discovery-labelled Beads
- **THEN** it prints the full block of A and then of B, each with its whole note

#### Scenario: An ID that is not a discovery

- **WHEN** `nogg discoveries --show` names a Bead without the `discovery` label next to one with it
- **THEN** it names the first on standard error, prints the block of the second and exits 1

#### Scenario: The previous output on request

- **WHEN** `nogg discoveries --full` runs
- **THEN** it prints exactly what `nogg discoveries` printed before this change for the same tracker state

#### Scenario: One change's discoveries

- **WHEN** `nogg discoveries --change <name>` runs
- **THEN** it lists only discoveries labelled `openspec:change:<name>` and its count line names the change
