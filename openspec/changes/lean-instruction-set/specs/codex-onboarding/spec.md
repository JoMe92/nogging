## MODIFIED Requirements

### Requirement: AGENTS.md is the single canonical instruction file

`AGENTS.md` SHALL carry the hard rules, a short planning-only summary, the
supervised-session rules and links to the operating model and the skills for the
rest, in tool-neutral terms, plus a *Tool notes* section with a labelled
subsection for Claude Code and one for Codex that names each tool's write-boundary
mechanism, specialist model and operator entry points in one to three lines, with
the detail in that tool's guide under `docs/`. Nogging SHALL ship no `CLAUDE.md`
block: the Claude Code subsection of *Tool notes* holds the Claude-only detail,
and Claude Code reads `AGENTS.md` itself.

#### Scenario: A non-Claude tool has everything it needs from AGENTS.md

- **WHEN** Codex reads `AGENTS.md` at session start
- **THEN** it has the hard rules, the planning-only summary, the supervised-session rules, and a Codex-specific *Tool notes* subsection that links the Codex guide

#### Scenario: CLAUDE.md does not duplicate the model

- **WHEN** the package and the repository are inspected for a `CLAUDE.md` block
- **THEN** there is none: no `templates/claude-block.md` and no `CLAUDE.md`
- **AND** the Claude Code subsection of `AGENTS.md` *Tool notes* names the `PreToolUse` hook and the Task-tool code reviewer and links `docs/using-with-claude-code.md`
