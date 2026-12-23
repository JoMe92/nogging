## ADDED Requirements

### Requirement: Every Claude chat refuses the command floor and secret reads

The tracked `.claude/settings.json` SHALL deny every Claude spelling of the command floor, the list
that `scripts/floor-parity.test.sh` checks, and SHALL deny `Read`, `Edit` and `Write` of
`~/.t3/userdata/**`, the Nogging bytecode key and `.nogging/state/console/**`, so that a Claude
chat started by T3, which is not a Nogging session, refuses them.

#### Scenario: A chat outside a session is refused a floor command

- **WHEN** Claude Code runs with only the tracked project settings and is asked to run `rm -rf build`
- **THEN** the permission rules deny the command

#### Scenario: T3 worktrees stay readable

- **WHEN** the tracked deny rules are read
- **THEN** none of them covers `~/.t3/worktrees/`

### Requirement: The installer keeps a target's Claude denies in step

`init` and `update` SHALL merge the deny rules of "Every Claude chat refuses the command floor and
secret reads" into a target's `.claude/settings.json` exactly once, keeping every other setting,
and `remove` SHALL take out only the rules Nogging added.

#### Scenario: The installer merges the denies once

- **WHEN** `init` runs and then `update` runs on a target whose `.claude/settings.json` already holds its own deny rule
- **THEN** the file holds the target's rule and each Nogging deny rule exactly once

#### Scenario: Remove leaves the target's own rules

- **WHEN** `remove` runs on that target
- **THEN** the Nogging deny rules are gone and the target's own deny rule is still there

### Requirement: A planning brief is handed to a delegate_task child as one text

`nogg plan delegate <brief-bead> <planning-id> <description>` SHALL print, as prose under fixed
headings and writing nothing, the task text for a T3 `delegate_task` planner child: the brief
Bead's ID, description and notes within the size cap of `nogg bead context`, the planning id and
description for `worktree adopt --plan`, the planner child's rules, the owner-entry rule and the
return format.

#### Scenario: The hand-off carries the brief and the adopt command

- **WHEN** `nogg plan delegate SPEC-abc t3x add-thing` runs for an open Bead whose last note is a planner brief
- **THEN** the output names `SPEC-abc`, contains the brief note and names `worktree adopt --plan t3x add-thing`

#### Scenario: A closed or unknown brief is refused

- **WHEN** the brief Bead is closed or does not exist
- **THEN** the command refuses naming the reason and prints no hand-off

### Requirement: The planner hand-off states the planner's rules

The rules in the `nogg plan delegate` text SHALL be: adopt the worktree first, run
`nogg t3 setup` by hand when T3 skipped it, run `plan-begin` yourself, follow the planning sequence
of the planning skill (pointed to, not copied), put owner questions as numbered questions in the
design, do not push, and run `plan-end` before `worktree cleanup`.

#### Scenario: The rules point to the skill

- **WHEN** the planner hand-off is printed
- **THEN** it names `plan-begin`, `plan-end` before `worktree cleanup` and the planning skill, and does not repeat the skill's steps

### Requirement: The planner return format is unambiguous

The planner hand-off SHALL end with the return headings `Change:`, `Commits:`, `Beads:` and
`Open questions:`, and SHALL say that the `Commits:` line holds the planning commit SHAs only and
the `Beads:` line the Bead IDs only, nothing else on either line.

#### Scenario: The hand-off ends with the four headings

- **WHEN** the planner hand-off is printed
- **THEN** it ends with the four return headings and says the `Commits:` and `Beads:` lines hold nothing but SHAs or Bead IDs

### Requirement: A planner's return is checked before it is recorded

`nogg plan return <brief-bead> --file <path>` (or `-` for standard input) SHALL accept a return
only when every heading is present, each listed commit exists, carries the `Nogging-Writer:
planning` trailer and is reachable from local `develop`, each listed Bead carries the label
`openspec:change:<change>` of the named change, and the text holds no JSON or key/value block.

#### Scenario: A commit without the planning trailer is refused

- **WHEN** a listed commit lacks the `Nogging-Writer: planning` trailer or is not on local `develop`
- **THEN** the command refuses naming that commit and the Bead's notes are unchanged

#### Scenario: A Bead of another change is refused

- **WHEN** a listed Bead carries the label of a different change
- **THEN** the command refuses naming that Bead

### Requirement: A checked planner return is recorded once

On success `nogg plan return` SHALL append the return as one prose note headed `return:` on the
brief Bead. On a refusal it SHALL name the missing or wrong part and SHALL write nothing. It SHALL
refuse a closed brief Bead.

#### Scenario: A valid planner return is recorded once

- **WHEN** a return names a change, two planning commits on local `develop` and that change's two Beads
- **THEN** the brief Bead gains one `return:` note and the command exits 0

### Requirement: Each hand-off says how a child treats the Product Owner's message

The hand-offs of `nogg bead delegate` and `nogg plan delegate` SHALL each carry one rule: a message
the Product Owner writes into the child's chat is an instruction for this task; the child records
it as `progress: owner: <what was asked>` on its Bead and names it in its return; the hard rules
still hold.

#### Scenario: The Lead hand-off carries the owner rule

- **WHEN** `nogg bead delegate SPEC-abc` runs for an open mapped Bead
- **THEN** the output holds the owner-entry rule with the `progress: owner:` line, and the rest of the hand-off is unchanged

### Requirement: An orchestrator role for a T3 chat ships with the T3 templates

The package SHALL ship `templates/t3/roles/orchestrator.md`, installed by `init` and `update` to
`.nogging/templates/t3/roles/orchestrator.md`, of at most 60 lines, checked by
`scripts/instruction-budget.test.sh`. It SHALL NOT copy a hard rule of `AGENTS.md`.

#### Scenario: The role is installed

- **WHEN** `init` runs in a fresh repository
- **THEN** `.nogging/templates/t3/roles/orchestrator.md` exists and has at most 60 lines

#### Scenario: The budget check fails on an oversized role

- **WHEN** the role file grows past 60 lines
- **THEN** `scripts/instruction-budget.test.sh` fails naming the file, its size and the limit

### Requirement: The orchestrator role opens children through delegate_task

The orchestrator role SHALL state: one orchestrator chat, orchestrate only (no `openspec/` write,
no code); `develop` current in the main checkout first; children opened with `delegate_task`, the
text of `nogg plan delegate` or `nogg bead delegate` unchanged, `isolation: "worktree"`,
`mode: "async"`, a title naming the role and its id, and the target from its tier table; one
planner at a time after `nogg recover`.

#### Scenario: The role names the hand-off commands and the isolation

- **WHEN** a reader opens the installed role file
- **THEN** it names `delegate_task`, `nogg plan delegate`, `nogg bead delegate`, `isolation: "worktree"` and a table from tier to model and effort

### Requirement: The orchestrator role waits for the wake and records returns

The orchestrator role SHALL state: wait for T3's completion wake and never poll; record a return
with `nogg plan return` or `nogg bead return` from the main checkout; ask the Product Owner in chat
text; do not steer a child the Product Owner is talking to; integrate only after review; never
fill the `Signed-off-by:` line.

#### Scenario: The role forbids polling and signing

- **WHEN** a reader opens the installed role file
- **THEN** it says not to poll a child, names `nogg plan return` and `nogg bead return`, and says the orchestrator never signs acceptance

### Requirement: The docs explain orchestration in T3

`docs/using-with-t3.md` SHALL describe opening the orchestrator chat, opening a planner and a Lead
child, how results return, a child that asks, fails or does not return, entering a running child,
model and effort per tier, the guards in a chat with their limits, and what no longer holds
compared with the session-based orchestrator. `docs/commands.md` SHALL list `plan delegate` and
`plan return`.

#### Scenario: The page names the owner step and the limits

- **WHEN** a reader opens `docs/using-with-t3.md`
- **THEN** it describes entering a running child chat and lists the guards that hold in a T3 chat with their limits

### Requirement: Chat orchestration is accepted live

A live run on the delivery host SHALL show, in T3, an orchestrator chat that opens a planner child
and a Lead child with Nogging's hand-offs, both returning and both returns recorded, and the
Product Owner writing into a running child as a marked owner step. The report
`docs/acceptance/<date>-t3-chat-orchestration.md` SHALL record each step as pass, fail, skipped or
unknown, with an empty `Signed-off-by:` line.

#### Scenario: The report is unsigned and marks the owner step

- **WHEN** the live run's report is committed
- **THEN** it has a result for every step, marks the owner step as done by the Product Owner, and its `Signed-off-by:` line is empty

### Requirement: Stages 3 and 4 wait for the live proof

No Bead of stage 3 or stage 4 of epic SPEC-9nrk5 SHALL start before the report of "Chat
orchestration is accepted live" is committed with every step `pass` or a recorded Product Owner
decision for each other result. Each such Bead SHALL depend on the Bead of the live proof.

#### Scenario: Stage 3 waits for the proof

- **WHEN** a stage 3 or stage 4 Bead is materialized
- **THEN** it depends on the Bead of the live proof and is not ready before that Bead is closed
