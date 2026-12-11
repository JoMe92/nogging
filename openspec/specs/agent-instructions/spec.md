# agent-instructions Specification

## Purpose
TBD - created by archiving change harness-refresh. Update Purpose after archive.

## Requirements

### Requirement: Claude Code loads the canonical instructions through one import

`AGENTS.md` SHALL be the single canonical instruction file for every runtime.
The repository's `CLAUDE.md` SHALL import it with an `@AGENTS.md` line and
SHALL NOT repeat a section `AGENTS.md` holds. Besides the import, `CLAUDE.md`
SHALL hold only the bd-managed Beads block between its markers and
Claude-specific guidance. It SHALL NOT hold an empty placeholder section.
Claude-only guidance that applies to particular paths SHALL live in
`.claude/rules/*.md` files with `paths:` frontmatter.

#### Scenario: The import is present

- **WHEN** the repository's `CLAUDE.md` is read
- **THEN** it contains an `@AGENTS.md` import line outside the managed Beads block

#### Scenario: No placeholder remains

- **WHEN** `CLAUDE.md` is read
- **THEN** it has no section whose body is only a template placeholder

#### Scenario: A path rule is scoped

- **WHEN** a file under `.claude/rules/` is read
- **THEN** it starts with frontmatter that has a `paths:` list

### Requirement: Instruction files stay within a size budget

`CLAUDE.md` SHALL stay under 200 lines, managed block included. `AGENTS.md`
SHALL stay under 220 lines and 13 000 bytes. The orchestrator launch prompt
SHALL stay under 9 000 bytes. A check run by the test runner SHALL fail and
name the file and its size when a budget is exceeded or the import is
missing. Every hard rule in `AGENTS.md` SHALL remain there. Per-runtime detail
moves to that runtime's guide under `docs/`, and `AGENTS.md` keeps a one-line
pointer to it.

#### Scenario: An oversize file fails the check

- **WHEN** a fixture `AGENTS.md` exceeds 13 000 bytes
- **THEN** the check fails naming `AGENTS.md` and its size

#### Scenario: The repository is within budget

- **WHEN** the check runs on the repository after this change
- **THEN** it passes for `CLAUDE.md`, `AGENTS.md` and `.nogging/launch-prompts/orchestrator.md`
