# Project Instructions for AI Agents

This file provides instructions and context for AI coding agents working on this project.

@AGENTS.md

## Lead Agent delegation

This section is Claude-only. It
defines how the Lead Agent (the default persona of this session; see `docs/operating-model.md` and
the imported `AGENTS.md`) uses the specialists in `.claude/agents/`.

After claiming a Bead and reading only its task slice (the `openspec:task:<TASK-ID>` label from
`bd show <id>`, that one task line in `openspec/changes/<change>/tasks.md`, and the referenced spec
excerpt), you either:

- **implement it directly**, the default for anything that needs the context you already hold; or
- **delegate to one specialist via the Task tool**, only for genuinely isolated work: a
  self-contained backend or frontend slice, a design question, a review pass or a test run.

Pass the specialist the **Bead ID**, the **task slice** and the **relevant spec excerpt** (plus any
`ui-ux-designer` output for a frontend slice). The six specialists are `architect`,
`ui-ux-designer`, `code-reviewer` (all advisory), `backend-engineer`, `frontend-engineer` and
`test-runner`. A specialist returns a structured result and nothing else: it never claims, closes
or re-statuses a Bead, never commits, and never writes `openspec/`.

On its return **you** validate in the stages of the [test policy](docs/testing-policy.md), commit
in coherent steps (adding a `Co-authored-by: <persona name> <persona email>` trailer from the
`personas` key of `.nogging/config.json` for each specialist whose work you incorporated), write the
evidence note listing every commit SHA, and close the Bead, as hard rules 3 and 4 of `AGENTS.md`
say. Run a long command as one blocking `Bash` call with a `timeout` that covers it, or with
`run_in_background`, and never poll it. OpenSpec stays **read-only** for the Lead Agent.

## Claude commands and path rules

The operator commands are `.claude/commands/{plan,discovery-review,sync-now,orchestrate}.md`. Guidance
that applies to particular paths loads from `.claude/rules/` (`openspec.md`, `tests.md`).

## Build & Test

```bash
./scripts/nogg test changed   # while working: tests for what you changed
./scripts/nogg test commit    # before each commit
scripts/test --only <path>    # one test file, e.g. scripts/session.test.sh
```

Locally a Lead runs only `test changed` and `test commit`; `nogg test bead` is left to CI unless a
reason is recorded in the Bead note. `nogg test full` is for a release, the nightly run or a recorded
reason; CI runs the suite. Every stage waits for a shared test slot when the host is busy.

## Architecture Overview

Nogging is a bash CLI (`scripts/nogg`) that coordinates OpenSpec (intent), Beads (work) and Git
(implementation) for supervised agent sessions; `console/` holds the web Console. See
[`docs/architecture.md`](docs/architecture.md).

## Conventions & Patterns

- Commit subjects are Conventional Commits carrying the Bead token, for example
  `fix(session): refuse a stale lock [SPEC-abc]`.
- A planning commit that touches `openspec/` carries a `Nogging-Writer: planning` trailer.
