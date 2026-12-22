# branch-discipline Specification

## Purpose

Defines traceable branch names and commit evidence that connect implementation and planning changes to their approved intent.

## Requirements

### Requirement: Working branches follow a named convention

The project SHALL define a branch-naming convention in which a working branch is
named `<type>/<slug>`, where `<type>` is a Conventional Commit type or `plan`.
A branch that advances an OpenSpec change SHALL use that change's
`openspec/changes/<slug>/` directory name as its `<slug>` or the task form below. Work not scoped to a
single change SHALL use `chore/<topic>` or `plan/<topic>` with a free topic
slug. Planning branches MAY instead use the hierarchical form
`plan/<planning-id>/<description>`, where both path segments are non-empty
kebab-case slugs; this form identifies an isolated planning run and its subject.
The branches `main` and `develop` SHALL be exempt.

An implementation branch MAY use `<type>/task-<area>-<number>-<description>`
when the normalised task identifier matches exactly one live or archived
OpenSpec task row, with the original number width and a nonempty kebab-case
description. Existing free chore topics, planning, fast and protected branches
retain their own rules. A new task-scoped worktree SHALL require a matching
live Bead mapping. CI and pre-push SHALL use only repository evidence.

#### Scenario: A task branch survives its change being archived

- **WHEN** `feat/task-gar-003-request-layer` refers to the unique TASK-GAR-003 row
- **THEN** the same branch is accepted from a live or archived change

#### Scenario: A task branch has no unique mapping

- **WHEN** the task ID is absent, duplicated or only a prefix of an existing task
- **THEN** the task-specific branch fails the convention

#### Scenario: Change branch matches a change directory

- **WHEN** a branch is named `feat/dark-mode-toggle`
- **AND** `openspec/changes/dark-mode-toggle/` exists
- **THEN** the branch satisfies the convention

#### Scenario: Change branch with no matching change is rejected

- **WHEN** a branch is named `feat/some-idea`
- **AND** no `openspec/changes/some-idea/` directory exists
- **THEN** the branch violates the convention

#### Scenario: Hierarchical planning branch is accepted

- **WHEN** a branch is named `plan/agent-runtime/parallel-execution`
- **THEN** the branch satisfies the convention without requiring an existing
  change directory

#### Scenario: Malformed hierarchical planning branch is rejected

- **WHEN** a branch is named `plan/agent-runtime/`
- **THEN** the branch violates the convention

#### Scenario: Unknown type is rejected

- **WHEN** a branch is named `wip/dark-mode-toggle`
- **THEN** the branch violates the convention

#### Scenario: Topic branch needs no change directory

- **WHEN** a branch is named `chore/upgrade-ci`
- **THEN** the branch satisfies the convention regardless of `openspec/changes/`

#### Scenario: Protected branches are exempt

- **WHEN** the branch is `main` or `develop`
- **THEN** the convention check does not apply

### Requirement: CI enforces branch and commit discipline on pull requests

On every pull request, CI SHALL verify that the head branch satisfies the
branch-naming convention and that every non-merge commit the pull request
introduces satisfies the commit-message rule enforced by
`scripts/hooks/commit-msg`: a Conventional Commit subject containing a real
Beads issue ID token, unless the commit is a planning or sync writer commit. A
violation SHALL fail the pull request with a message identifying the offending
branch, or the offending commit by SHA and subject. The commit-message rule
SHALL have a single implementation that CI reuses rather than re-encodes.

#### Scenario: Non-conforming branch fails

- **WHEN** a pull request's head branch does not satisfy the convention
- **THEN** the CI invariant job fails
- **AND** the message names the branch and the expected form

#### Scenario: Commit without a Beads ID fails

- **WHEN** a pull request introduces a non-merge commit whose subject is a
  Conventional Commit but contains no Beads issue ID token
- **AND** the commit is not a writer commit
- **THEN** the job fails
- **AND** the message names the commit SHA and subject

#### Scenario: Conforming pull request passes

- **WHEN** the head branch conforms
- **AND** every introduced non-merge commit satisfies the commit-message rule
- **THEN** the invariant job passes

#### Scenario: Merge commits are ignored

- **WHEN** a pull request's commit range contains merge commits
- **THEN** those merge commits are not subject to the commit-message rule

### Requirement: Planning and sync commits are identified by a durable marker

A planning or sync commit SHALL be identifiable from the commit message alone,
via a `SpecForge-Writer: planning` or `SpecForge-Writer: sync` trailer, so the
writer exemption to the commit-message rule is applied identically by the local
`commit-msg` hook and by CI. The pre-existing `SPECFORGE_WRITER` environment
variable SHALL continue to exempt a commit for local use. A Conventional Commit
subject SHALL remain mandatory for a writer commit.

#### Scenario: Trailer exempts a planning commit

- **WHEN** a commit message has a Conventional subject, a `SpecForge-Writer:
  planning` trailer, and no Beads ID token
- **THEN** the commit-message rule accepts it

#### Scenario: Trailer still requires a Conventional subject

- **WHEN** a commit message has a `SpecForge-Writer: planning` trailer but a
  non-Conventional subject
- **THEN** the commit-message rule rejects it

#### Scenario: Invalid writer value does not exempt

- **WHEN** a commit message carries `SpecForge-Writer: something-else` and no
  Beads ID token
- **THEN** the commit-message rule rejects it

#### Scenario: Environment variable still works locally

- **WHEN** a commit is made with `SPECFORGE_WRITER=sync` in the environment and
  no Beads ID token
- **THEN** the local `commit-msg` hook accepts it

### Requirement: Local pre-push check mirrors the branch convention

Nogging SHALL install its `pre-push` branch check in the active Git hook
directory. When that directory is `.beads/hooks`, installation SHALL preserve
and run any existing Beads `pre-push` behavior before the Nogging check. A
refusal from either hook SHALL block the push. A custom configured hook path
remains untouched and is reported as unsupported by the installer.

#### Scenario: Bad branch name blocks push

- **WHEN** `core.hooksPath` resolves to `.beads/hooks`
- **AND** a push starts from a branch that violates the naming convention
- **THEN** Nogging's pre-push check blocks the push
- **AND** an existing Beads pre-push hook has run once

#### Scenario: Conforming branch pushes

- **WHEN** a push starts from a branch that satisfies the naming convention
- **AND** `core.hooksPath` resolves to `.beads/hooks`
- **THEN** Nogging's pre-push check allows the push

#### Scenario: Hook is installed by install-hooks

- **WHEN** `scripts/install-hooks` runs with `.beads/hooks` as the active
  directory
- **THEN** Nogging's pre-push check is present in the active hook chain

#### Scenario: Existing Beads pre-push refusal is preserved

- **WHEN** an existing Beads pre-push hook returns nonzero
- **THEN** the push is blocked before Nogging's check runs

### Requirement: Cloud sessions are instructed to push the worktree branch, not their assigned branch

The managed instruction block (`templates/claude-block.md`, and `AGENTS.md`'s
own `### Claude Code` tool notes, mirrored by `templates/agents-block.md`)
SHALL state that a cloud session's assigned `claude/*` branch is never a pull
request source: a Bead's work happens in the worktree `nogg worktree
implement`/`worktree plan` allocated, on its conformant `<type>/<slug>`
branch, and that is the branch a cloud session pushes and opens its pull
request from.

#### Scenario: The rule is present in the installed instruction block

- **WHEN** `templates/claude-block.md` or `AGENTS.md`'s Claude Code tool
  notes are read
- **THEN** they state that the `claude/*` assigned branch is never a pull
  request source
- **AND** they name the worktree-allocated branch as the one to push

### Requirement: The branch-name check names the cloud-session fix

`scripts/check-branch-name` SHALL print an additional, specific hint when the
rejected branch name matches `claude/*`, naming `nogg worktree implement`'s
branch as what to push instead — distinct from the generic convention
reminder every other rejection gets, since a cloud session hitting this in CI
has no interactive operator to ask what to do next.

#### Scenario: A claude/* branch gets the cloud-specific hint

- **WHEN** `scripts/check-branch-name` is run against a branch name starting
  with `claude/`
- **THEN** it fails
- **AND** its output includes the hint naming `nogg worktree implement`'s
  branch as the one to push

#### Scenario: A non-cloud branch does not get the cloud hint

- **WHEN** `scripts/check-branch-name` is run against a rejected branch name
  that does not start with `claude/`
- **THEN** it fails with the existing generic convention message
- **AND** it does not print the cloud-specific hint

### Requirement: The Beads issue ID token accepts a prefix of either case

The commit-message rule in `scripts/hooks/commit-msg` and the token reader `LIMBO_TOKEN_RE` in `scripts/nogg` SHALL accept a Beads issue ID token whose prefix is letters of either case followed by letters or digits, a dash, and a lower-case or digit suffix, so a project whose Beads IDs use a lower-case prefix can commit and is seen by `doctor` and `recover`. The two patterns SHALL accept exactly the same set of tokens. A placeholder whose suffix is not lower-case or digits, and an empty `[]`, SHALL remain refused.

#### Scenario: A lower-case prefix is accepted

- **WHEN** a non-writer commit has the subject `fix(x): y [myproject-5nql]`
- **THEN** the `commit-msg` hook accepts it

#### Scenario: An upper-case prefix is still accepted

- **WHEN** a non-writer commit has the subject `feat: y [SPEC-gjw]`
- **THEN** the `commit-msg` hook accepts it

#### Scenario: Placeholders are still refused

- **WHEN** a non-writer commit subject carries `[BEAD-XXX]`, `[bead-XXX]` or `[]`
- **THEN** the `commit-msg` hook refuses it and names the expected token

#### Scenario: A lower-case token is seen by the LIMBO check

- **WHEN** a commit on HEAD's history names `[myproject-5nql]` and the Bead with that ID is not closed
- **THEN** `doctor` and `recover` report it as LIMBO, as they do for an upper-case token
