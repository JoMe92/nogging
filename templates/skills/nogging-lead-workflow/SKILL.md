---
name: nogging-lead-workflow
description: The Main Worker's path through one Bead - claim, worktree, staged tests, commits, close order and the evidence note. Read it when you claim, implement, test, commit or close a Bead.
---

# Lead workflow: one Bead from claim to evidence

The hard rules in `AGENTS.md` always apply; this is the order of work around them.

## Scope

- Run `./scripts/nogg recover` before `bd ready` (the `nogging-recovery` skill).
- Claim only the Bead the operator names: `bd update <id> --claim`. A session
  launched for one Bead works only that Bead.
- Read only the task line of the `openspec:task:<TASK-ID>` label in
  `openspec/changes/<change>/tasks.md`, the decisions and requirements it names.
  `openspec/` is read-only: a wrong spec is a discovery, never an edit.
- A fast-lane Bead (`ceremony:fast`) has no task line: its title and acceptance
  criteria are the slice, within the limits `./scripts/nogg ceremony` prints. On
  a `needs-spec` refusal add the labels `needs-spec` and `discovery` with a note
  of what grew, set the Bead `blocked` and signal `blocked "needs-spec"`.

## Work

- Reuse the assigned or adopted worktree, else `./scripts/nogg worktree implement <bead-id> <type/slug>`,
  integrate upstream only with `./scripts/nogg worktree rebase`.
- Commit Conventional Commits with `[<bead-id>]`, each with the tests for its code.
- Run `./scripts/nogg test changed` while working and `./scripts/nogg test commit`
  before each commit. `./scripts/nogg test bead` runs in CI, or locally only with a
  reason in the Bead note; `nogg test full` only for a release, the nightly run
  or a recorded reason (`docs/nogging/testing-policy.md`).
- UI work: `nogging-ui`, then `nogging-design-review`. A failure with an unclear cause:
  `nogging-debugging`, which stops after three failed fixes.
- Weakening a test takes a `Test-Integrity: <reason>` trailer and a discovery note.
- Run a long command once, blocking: `./scripts/nogg run-quiet -- <command>`.
- Before an expensive step or ending a turn `in_progress`:
  `./scripts/nogg bead progress <id> "<done, next>"`.
- A discovery: `./scripts/nogg bead discovery <id> [--blocking] "<prose>"`, never
  serialized data. When it blocks, a session launched for one Bead signals
  `blocked` and stops; only a session without a fixed Bead (a whole-change run
  after `session kickoff --change`) moves to the next independent ready Bead.

## Close

1. `./scripts/nogg test commit` passed for the last commit.
2. `bd close <id>`, then at once `./scripts/nogg task-done <id>`: it ticks the
   mapped `tasks.md` line and stages exactly that checkbox. Commit it unchanged
   with the last work. Never edit or re-stage the row by hand; on a refusal
   follow its reason, and a real mismatch in the plan is a discovery.
3. The evidence note: `bd update <id> --append-notes "<checks that ran, anything open>"`.

## Done

Outside supervision return `nogg bead return` headings and a PR or committed branch.
Supervised with a PR into `develop`, run
`./scripts/nogg session signal done "PR #<n> open"` or
`./scripts/nogg session signal blocked "<why>"`. A refusal that names an allowed
alternative: use it once; none: signal blocked at once. A `restricted` session
commits and signals `done "branch <name> committed, not pushed"`. Never commit
to a protected branch, force-push, merge into `develop` or merge your own pull request.
