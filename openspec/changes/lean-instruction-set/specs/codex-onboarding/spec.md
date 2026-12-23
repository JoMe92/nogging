## MODIFIED Requirements

### Requirement: AGENTS.md is the single canonical instruction file

`AGENTS.md` SHALL carry the hard rules, a short planning-only summary, the
supervised-session rules and links to the operating model and the skills for the
rest, in tool-neutral terms, plus a *Tool notes* section with a labelled
subsection for Claude Code and one for Codex that names each tool's write-boundary
mechanism, specialist model and operator entry points in one to three lines, with
the detail in that tool's guide under `docs/`. The `CLAUDE.md` Nogging block SHALL
be a pointer to `AGENTS.md` plus only the detail that is genuinely
Claude-Code-specific, and SHALL NOT restate the hard rules.

#### Scenario: A non-Claude tool has everything it needs from AGENTS.md

- **WHEN** Codex reads `AGENTS.md` at session start
- **THEN** it has the hard rules, the planning-only summary, the supervised-session rules, and a Codex-specific *Tool notes* subsection that links the Codex guide

#### Scenario: CLAUDE.md does not duplicate the model

- **WHEN** `CLAUDE.md` is inspected
- **THEN** its Nogging block points to `AGENTS.md` and carries only the Claude-only detail (the `PreToolUse` hook, Task-tool specialists)
- **AND** it does not restate the numbered hard rules
