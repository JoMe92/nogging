## ADDED Requirements

### Requirement: AGENTS.md defines delegation and the Lead Agent retains Bead ownership

`AGENTS.md` *Specialist delegation* SHALL define that the Lead Agent, after
claiming a Bead and reading its task slice, either implements the work directly
or delegates it to one specialist with the Bead ID and the task and spec
excerpts. On Claude Code that is the Task tool with `.claude/agents/`.
Claiming, closing, committing, the evidence note and reading OpenSpec SHALL stay
with the Lead Agent, for which OpenSpec stays read-only.

#### Scenario: Delegation is defined in AGENTS.md

- **WHEN** `AGENTS.md` is read at session start
- **THEN** its *Specialist delegation* section describes delegating isolated implementation to one specialist
- **AND** it states that claiming, closing, committing, and OpenSpec reads stay with the Lead Agent

#### Scenario: Claude Code names the Task tool

- **WHEN** the Claude Code subsection of `AGENTS.md` *Tool notes* is read
- **THEN** it says that a specialist from `.claude/agents/` runs in process through the Task tool

## REMOVED Requirements

### Requirement: The Lead Agent delegates implementation and retains Bead ownership

**Reason**: It placed the delegation rule in `CLAUDE.md`, which the Product Owner removed on
2026-12-23 (SPEC-mphzn, second brief).

**Migration**: The requirement "AGENTS.md defines delegation and the Lead Agent retains Bead
ownership" keeps the same rule in `AGENTS.md` *Specialist delegation*, with the Task tool named in
the Claude Code *Tool notes*.
