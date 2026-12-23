## ADDED Requirements

### Requirement: AGENTS.md defines delegation and the Lead Agent retains Bead ownership

`AGENTS.md` *Roles and sessions* SHALL state that the Lead Agent, after claiming
a Bead and reading its task slice, implements the work itself and may hand the
diff to the code reviewer with the Bead ID and the task and spec excerpts. On
Claude Code that is the Task tool with `.claude/agents/code-reviewer.md`.
Claiming, closing, committing, the evidence note and reading OpenSpec SHALL stay
with the Lead Agent, for which OpenSpec stays read-only.

#### Scenario: Delegation is defined in AGENTS.md

- **WHEN** `AGENTS.md` is read at session start
- **THEN** its *Roles and sessions* section says that the Lead implements the Bead itself and may ask the code reviewer for a review
- **AND** it states that claiming, closing, committing, and OpenSpec reads stay with the Lead Agent

#### Scenario: Claude Code names the Task tool

- **WHEN** the Claude Code subsection of `AGENTS.md` *Tool notes* is read
- **THEN** it says that the code reviewer from `.claude/agents/` runs in process through the Task tool

### Requirement: The code reviewer is the one specialist subagent

The repository SHALL define one specialist subagent, `.claude/agents/code-reviewer.md`, and no
other file under `.claude/agents/`. It SHALL review the diff of one claimed Bead and return
findings ranked by severity, with only Read, Grep, Glob and Bash, the five boundary rules and the
test-value checklist of `test-policy`. A Lead SHALL do implementation, UI, design and test work
itself. The independent review before a merge SHALL stay as the hard rules define it.

#### Scenario: Only the code reviewer is defined

- **WHEN** the repository and the packed package are inspected
- **THEN** `.claude/agents/` holds `code-reviewer.md` and no other file
- **AND** no `architect`, `ui-ux-designer`, `backend-engineer`, `frontend-engineer` or `test-runner` definition remains

#### Scenario: The code reviewer cannot modify source

- **WHEN** the `code-reviewer` definition is inspected
- **THEN** its tools are Read, Grep, Glob and Bash, it grants no source-editing capability, and it states that its output is findings returned to the caller

#### Scenario: No instruction names a removed specialist

- **WHEN** the instruction files, the shipped skills, the commands and the shipped docs are searched
- **THEN** none tells an agent to delegate to `architect`, `ui-ux-designer`, `backend-engineer`, `frontend-engineer` or `test-runner`

## MODIFIED Requirements

### Requirement: A Pi Lead runs the roster in process

`.pi/extensions/nogging-specialists.ts` SHALL give every trusted Pi session a
`specialist` tool that takes a roster type and a task. The roster SHALL come
from `.claude/agents/<type>.md`, and its one stock type SHALL be
`code-reviewer`, with each roster tool mapped to its Pi tool. Any other file in
that directory SHALL never be read, so an edited copy of a removed definition
that `update` kept is not offered. An entry that names an unmapped tool SHALL be
unavailable. `session capabilities --agent pi` SHALL report how many entries are
available.

#### Scenario: Roster tools map to Pi tools

- **WHEN** a roster entry lists Read, Grep, Glob, Bash, Edit and Write
- **THEN** its child gets `read`, `grep`, `find` and `ls`, `bash`, `edit` and `write`
- **AND** an entry listing any other tool is reported unavailable with the tool named

#### Scenario: A Pi Lead asks the code reviewer

- **WHEN** a Pi Lead calls `specialist` with type `code-reviewer` and a task
- **THEN** a child Pi runs with the code reviewer's instructions and mapped tools, and its final text is returned with its usage

#### Scenario: A removed type is not offered

- **WHEN** a checkout still holds an edited `.claude/agents/backend-engineer.md` beside `code-reviewer.md` and a Pi Lead calls `specialist` with type `backend-engineer`
- **THEN** no child starts and the refusal names `code-reviewer` as the one available type

#### Scenario: Capabilities report Pi specialists

- **WHEN** `session capabilities --agent pi` runs in a checkout with the extension and `code-reviewer.md`
- **THEN** in-process specialists read `yes` with one available

### Requirement: An out-of-process Pi specialist receives its roster text

`session launch --agent pi --role specialist:<type>` SHALL append the body of
`.claude/agents/<type>.md` and the fixed specialist boundary rules to the
launch prompt. A type other than `code-reviewer`, a removed one included, SHALL
refuse before any side effect and name `code-reviewer`.

#### Scenario: A Pi specialist session knows its role

- **WHEN** `session launch --agent pi --role specialist:code-reviewer --bead <id>` runs
- **THEN** the Pi argv's appended system prompt contains the code reviewer's roster body and the boundary rules

#### Scenario: A removed specialist cannot be launched on Pi

- **WHEN** `session launch --agent pi --role specialist:architect --bead <id>` runs
- **THEN** it refuses before any side effect and names `code-reviewer` as the known type

### Requirement: Pi specialist children write one at a time and name their Git state

At most one writing specialist SHALL run at a time in a worktree. An entry SHALL
be a writer when its tools include Edit or Write, or Bash unless it is the stock
code reviewer. The stock roster SHALL hold no writer, so the bound applies only
to an installed `code-reviewer.md` that a user edited to write. Read-only
entries may run beside a writer within the cap of two. A read-only or
restricted-loop parent SHALL offer only the read-only entries. Each tool result
SHALL name the commit and a hash of the worktree state the child started from.
A child SHALL start with `--no-extensions` and the parent's guard snapshot, and
no child SHALL outlive its runtime's shutdown or reload.

#### Scenario: Two writers never run at once

- **WHEN** a `code-reviewer` entry edited to list Edit and Write is running as a writer and the Lead calls it again
- **THEN** the second call starts no child and is refused, naming the running writer

#### Scenario: The stock code reviewer is read-only

- **WHEN** a read-only parent reads the stock roster
- **THEN** it offers `code-reviewer` and reports no writer

#### Scenario: A review names the state it saw

- **WHEN** a `code-reviewer` child finishes
- **THEN** the tool result names the commit and the worktree state hash it started from

## REMOVED Requirements

### Requirement: The Lead Agent delegates implementation and retains Bead ownership

**Reason**: It placed the delegation rule in `CLAUDE.md`, which the Product Owner removed on
2026-12-23 (SPEC-mphzn, second brief).

**Migration**: The requirement "AGENTS.md defines delegation and the Lead Agent retains Bead
ownership" keeps the ownership rule in `AGENTS.md` *Roles and sessions*, with the Task tool named in
the Claude Code *Tool notes*.

### Requirement: The six specialist subagents are defined as invocable agents

**Reason**: The Product Owner decided on 2026-12-23 (SPEC-1w216) that of the six specialists only
the code reviewer stays. A delegated implementer or designer loses the Lead's context, and three
short skills give the Lead the guidance instead.

**Migration**: "The code reviewer is the one specialist subagent" replaces it. `update` retires an
unmodified installed copy of the five removed definitions and keeps an edited one (`installer`
"Update retires the specialist definitions Nogging no longer ships"). The Planning
Agent's architecture questions go to `/plan`'s own design step and `planning-interview`.
