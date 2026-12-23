## MODIFIED Requirements

### Requirement: Instruction files stay within a size budget

`AGENTS.md` and `templates/agents-block.md` SHALL each stay at or under 80 lines
and 7 000 bytes. The launch prompts `autonomous.md`, `planning.md`,
`no-autonomous-claim.md` and `loop.md` under `.nogging/launch-prompts/` SHALL
each stay at or under 40 lines, and `orchestrator.md` at or under 100 lines and
6 500 bytes. Every `SKILL.md` under `templates/skills/`,
`templates/antigravity/skills/` and `.agents/skills/` SHALL stay at or under 60
lines. Every `.claude/agents/*.md` SHALL stay at or under 45 lines. Every
command under `.claude/commands/`, `.codex/prompts/` and `.pi/prompts/` SHALL
stay at or under 60 lines, `orchestrate.md` at or under 100. A check run by the
test runner SHALL fail and name the file, its size and the limit when a budget
is exceeded. Every hard rule SHALL remain in `AGENTS.md` under `## Hard rules`
as a numbered list. Per-runtime detail lives in that runtime's guide under
`docs/`, and `AGENTS.md` keeps a short labelled pointer to it.

#### Scenario: An oversize file fails the check

- **WHEN** a fixture `AGENTS.md` has 81 lines
- **THEN** the check fails naming `AGENTS.md`, its size and the limit of 80 lines

#### Scenario: An oversize skill fails the check

- **WHEN** a fixture `SKILL.md` under `templates/skills/` has 61 lines
- **THEN** the check fails naming that file, its size and the limit of 60 lines

#### Scenario: The repository is within budget

- **WHEN** the check runs on the repository after this change
- **THEN** it passes for every file and limit above

### Requirement: The instructions cover runs without a Nogging session

`AGENTS.md` and `templates/agents-block.md` SHALL carry a section "Working
without a Nogging session". It SHALL state that such a run ends with a final
message in the return format of `nogg bead return` and a pushed pull request or
a named committed branch, in place of `session signal`; that the evidence note
and `progress:` breadcrumbs stay; that only the planning lock's owner writes
`openspec/`; and that no shell command writes under `openspec/`.

#### Scenario: The section is present

- **WHEN** `AGENTS.md` and the shipped agents block are read after this change
- **THEN** each contains the section "Working without a Nogging session" with the four rules

## ADDED Requirements

### Requirement: Instruction files carry no retired wording

No instruction file or shipped reference doc SHALL tell a Lead to run
`nogg test bead` once per Bead, say that a refused step means signal blocked even
when the refusal names an alternative, call the Orchestration Agent Claude Code
only, or tell an agent outside a bd-managed block not to commit or push unless
asked. A check run by the test runner SHALL fail and name the file and the phrase.

#### Scenario: A retired wording fails the check

- **WHEN** a fixture launch prompt says to run `nogg test bead` once per Bead before closing it
- **THEN** the check fails naming that file and the phrase

#### Scenario: The repository carries no retired wording

- **WHEN** the check runs on the repository after this change
- **THEN** it passes

#### Scenario: No conservative Git default contradicts the hard rules

- **WHEN** a fixture `CLAUDE.md` says, outside a bd-managed block, not to commit or push unless asked, or bans `MEMORY.md`
- **THEN** the check fails naming that file and the phrase

### Requirement: A Lead pushes its own branch and never merges it itself

The instruction files SHALL tell a Lead to commit on its own branch, and to push
it and open a pull request where its profile allows. They SHALL forbid committing
to a protected branch, force-pushing and merging into `develop` or merging its
own pull request. A `restricted` session commits only.

#### Scenario: No instruction allows a self-merge

- **WHEN** every instruction file is read
- **THEN** none lets a Lead fast-forward or merge into `develop` or merge its own pull request

### Requirement: A one-Bead session stops on a blocking discovery

The instruction files SHALL tell a session launched for one Bead to mark the Bead
blocked, signal blocked and stop on a blocking discovery. Only a session without a
fixed Bead SHALL move to the next independent ready Bead in its scope.

#### Scenario: A one-Bead session stops

- **WHEN** a Lead launched with `--bead` reads its instructions about a blocking discovery
- **THEN** they tell it to mark the Bead blocked, signal blocked and stop, not to take another Bead

#### Scenario: A whole-change session moves on

- **WHEN** a Lead scoped to a change by `session kickoff --change` reads the same instructions
- **THEN** they tell it to move to the next independent ready Bead of that change

### Requirement: Nogging's rules apply where Beads' own guidance differs

`AGENTS.md` and `templates/agents-block.md` SHALL state in one line that the
Nogging rules apply where Beads' own guidance (`bd prime`, a bd-managed block)
differs. Project facts for other sessions SHALL go to `bd remember`.

#### Scenario: The precedence line is present

- **WHEN** `AGENTS.md` and `templates/agents-block.md` are read
- **THEN** each says that the Nogging rules apply where Beads' own guidance differs

### Requirement: Claude Code reads AGENTS.md without a CLAUDE.md

`AGENTS.md` SHALL be the single instruction file for every runtime, Claude Code
included. The repository SHALL carry no `CLAUDE.md`, `.claude/CLAUDE.md` or
`CLAUDE.local.md`, so that Claude Code 2.1.277 or later loads `AGENTS.md`.
Claude-only guidance SHALL live in the Claude Code *Tool notes* (at most three
lines), a skill, `.claude/rules/` or `docs/using-with-claude-code.md`. A check
SHALL fail and name such a file when the repository carries one.

#### Scenario: The repository carries no CLAUDE.md

- **WHEN** the check runs on the repository after this change
- **THEN** it finds no `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` and passes

#### Scenario: A CLAUDE.md brought back fails the check

- **WHEN** a fixture repository holds a `CLAUDE.md`, as `bd setup` or `bd init` could write one
- **THEN** the check fails naming `CLAUDE.md`

#### Scenario: Claude Code finds its notes in AGENTS.md

- **WHEN** the Claude Code subsection of `AGENTS.md` *Tool notes* is read
- **THEN** it names the `PreToolUse` write guard, the Task-tool specialists under `.claude/agents/` and the commands under `.claude/commands/` in at most three lines

#### Scenario: A path rule is scoped

- **WHEN** a file under `.claude/rules/` is read
- **THEN** it starts with frontmatter that has a `paths:` list

#### Scenario: The guide names what was verified

- **WHEN** `docs/using-with-claude-code.md` is read
- **THEN** it names Claude Code 2.1.277 as the lowest version that reads `AGENTS.md`
- **AND** it says what was verified for headless sessions and Task-tool subagents, and that cloud sessions are not verified

## REMOVED Requirements

### Requirement: Claude Code loads the canonical instructions through one import

**Reason**: The Product Owner decided on 2026-12-23 (SPEC-mphzn, second brief) that `CLAUDE.md`
goes away completely. Claude Code from 2.1.277 on reads `AGENTS.md` itself when no `CLAUDE.md`
exists, so an import is no longer needed.

**Migration**: The `agent-instructions` requirement "Claude Code reads AGENTS.md without a
CLAUDE.md" replaces it. Its path-rule scenario moves there unchanged. The check that the
`@AGENTS.md` import is present becomes the check that no `CLAUDE.md` is present.
