## MODIFIED Requirements

### Requirement: Cloud sessions are instructed to push the worktree branch, not their assigned branch

The Claude Code subsection of the *Tool notes* in `AGENTS.md`, mirrored by
`templates/agents-block.md`, SHALL state that a cloud session's assigned
`claude/*` branch is never a pull request source: a Bead's work happens in the
worktree `nogg worktree implement`/`worktree plan` allocated, on its conformant
`<type>/<slug>` branch, and that is the branch a cloud session pushes and opens
its pull request from.

#### Scenario: The rule is present in the installed instruction block

- **WHEN** `templates/agents-block.md` or `AGENTS.md`'s Claude Code tool
  notes are read
- **THEN** they state that the `claude/*` assigned branch is never a pull
  request source
- **AND** they name the worktree-allocated branch as the one to push
