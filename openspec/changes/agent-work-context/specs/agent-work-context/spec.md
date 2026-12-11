## ADDED Requirements

### Requirement: Any runtime can read a sourced task brief

`nogg bead context <id>` SHALL print, read-only, the Bead, its task line, the
requirements and design Decisions the task line cites, the change's
non-goals, the explicit dependencies and their state, discoveries, the rules
that apply, the newest progress and hand-off, the check summary and the next
step. Each section SHALL name its source. The text SHALL be capped at 16 KiB
and a cut section SHALL say how to reload it with `--section`.

#### Scenario: A brief names its sources

- **WHEN** `nogg bead context <id>` runs for a mapped Bead
- **THEN** every section names the Bead, file and line range, or command it came from

#### Scenario: The brief never writes

- **WHEN** `nogg bead context <id>` runs
- **THEN** no Beads field, label, note or status and no Git state changes, and nothing is claimed

### Requirement: The brief says what it cannot know

The brief SHALL state "no task mapping" when the Bead's task label maps to no
line, SHALL state that the plan changed after the Bead was created when a
commit after the Bead's creation touched the change's tasks, design or specs,
and SHALL state "Beads unreachable" when `bd` fails, still printing the
OpenSpec and Git sections and exiting with status 3.

#### Scenario: A missing task mapping is said

- **WHEN** the Bead carries an `openspec:task` label that matches no task line
- **THEN** the brief says "no task mapping" and names the label

#### Scenario: Unreachable Beads still gives the plan side

- **WHEN** `bd` cannot reach its database
- **THEN** the brief says "Beads unreachable", prints the task and requirement sections from OpenSpec, and exits 3

### Requirement: Progress and discovery writes are validated

`nogg bead progress` and `nogg bead discovery` SHALL write only to the
caller's own Bead inside a supervised session, SHALL refuse planning, loop and
specialist sessions, SHALL refuse JSON and mostly key-value text, text over
4 KiB and a discovery under 40 characters, SHALL refuse a working directory
outside the Bead's worktree and the main checkout, and SHALL call `bd` without
a shell. `--blocking` SHALL also set the Bead `blocked`.

#### Scenario: Serialized data is refused

- **WHEN** `nogg bead discovery <id> '{"found": "x"}'` runs
- **THEN** it is refused naming the prose rule, and `bd` is not called

#### Scenario: Another Bead is refused inside a session

- **WHEN** a Lead session whose record holds Bead A runs `nogg bead progress B "..."`
- **THEN** it is refused, naming Bead A as the session's own

### Requirement: Pi offers the brief and the writes as role-limited tools

In a supervised Pi session the Beads extension SHALL register `bead_context`
for the session's Bead, and `bead_progress` and `bead_discovery` only for a
Lead. A planner SHALL get `bead_context` for any Bead, read-only. A
specialist child, a read-only and a loop session SHALL get `bead_context` for
the parent's Bead only. Each tool SHALL call the matching `nogg bead` command
with an argument list.

#### Scenario: Tools follow the role

- **WHEN** a Pi planning session starts
- **THEN** it has `bead_context` and has neither `bead_progress` nor `bead_discovery`

### Requirement: The brief arrives at start, resume and compaction

A session with a Bead SHALL receive the brief at start, at resume and after
compaction: Pi through its context extension as one replaceable message,
Claude through its `SessionStart` hook, Codex through its `SessionStart` and
`PostCompact` hooks, all from the one generator. A Pi specialist child SHALL
receive the parent Bead's task and requirements. A failure SHALL print one
line and never block the session. Nothing SHALL run on a timer.

#### Scenario: All three runtimes see the same facts

- **WHEN** a Pi, a Claude and a Codex session start for the same fixture Bead
- **THEN** each receives the same brief text

#### Scenario: Compaction brings the brief back once

- **WHEN** a Pi session with a Bead compacts twice
- **THEN** exactly one brief message is in its context afterwards

### Requirement: Check evidence separates proof, hand-off and decision

`nogg bead checks <id>` SHALL report per required `nogg test` stage the newest
run for the Bead as `proven` (passed on the current state, or one that differs
only in docs or Markdown), `stale` (naming the relevant changed files),
`failed` or `missing`; a hand-off block; and the human decision, read only. A
note's text SHALL never prove a criterion. `nogg api` and the Console ticket
SHALL show the same block with the same reasons.

#### Scenario: An edit makes a pass stale

- **WHEN** `nogg test commit` passed for the Bead and a source file changed afterwards
- **THEN** the stage reads `stale` and names that file

#### Scenario: A note never proves

- **WHEN** the Bead's notes claim the tests pass and no run record exists
- **THEN** the stage reads `missing`

#### Scenario: A restricted hand-off is complete when committed

- **WHEN** a restricted session's branch is committed and not pushed
- **THEN** the hand-off block reads complete, "committed, not pushed"

### Requirement: Repeated identical failures are flagged

`nogg bead checks` SHALL show the time since the claim and the Bead's tokens
from the token store, and SHALL flag "repeated failure" when the last three
runs of a stage failed with the same failing test names, or with the same
exit code when none are recorded.

#### Scenario: Repeated failure is flagged

- **WHEN** the last three `nogg test changed` runs for the Bead failed on the same test
- **THEN** the view flags "repeated failure" for that stage and names the test

### Requirement: A hand-off note lets another runtime continue

`nogg bead handoff <id>`, run by the holding session or the operator, SHALL
append a prose note headed `handoff:` naming the owner, the Git reference,
the open criteria, the evidence, the failed attempts and the next step. The
brief SHALL show the newest hand-off. No transcript SHALL move between
runtimes.

#### Scenario: The next brief carries the hand-off

- **WHEN** a Pi Lead runs `nogg bead handoff <id> --next "finish the parser"` and stops, and a Codex Lead launches on the Bead
- **THEN** the Codex session's brief shows that hand-off and the next step "finish the parser"

### Requirement: A Bead has one live writer per host

`session launch --role lead --bead <id>` SHALL refuse before side effects
while another active session record holds the Bead and its backend session is
live, naming it and `session stop`. A stopped or failed record SHALL NOT
block. With `multi_machine` on, a Bead assigned to a session name without a
record on this host SHALL be refused, naming the assignee. A token-carrying
commit after the newest hand-off on another branch SHALL be flagged.

#### Scenario: A second Lead is refused while the first lives

- **WHEN** a Lead session for Bead A is live and `session launch --role lead --bead A` runs
- **THEN** the launch is refused naming the live session and `session stop`, and no record or backend session is created

#### Scenario: A late commit is flagged

- **WHEN** a commit with Bead A's token lands on the earlier holder's branch after the newest hand-off
- **THEN** `nogg bead checks A` flags it as a late commit from an earlier holder
