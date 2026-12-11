# Project Instructions for AI Agents

This file provides instructions and context for AI coding agents working on this project.

<!-- BEGIN BEADS INTEGRATION v:1 profile:minimal hash:6cd5cc61 -->
## Beads Issue Tracker

This project uses **bd (beads)** for issue tracking. Run `bd prime` to see full workflow context and commands.

### Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work
bd close <id>         # Complete work
```

### Rules

- Use `bd` for ALL task tracking — do NOT use TodoWrite, TaskCreate, or markdown TODO lists
- Run `bd prime` for detailed command reference and session close protocol
- Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/SYNC_CONCEPTS.md for details and anti-patterns.

## Agent Context Profiles

The managed Beads block is task-tracking guidance, not permission to override repository, user, or orchestrator instructions.

- **Conservative (default)**: Use `bd` for task tracking. Do not run git commits, git pushes, or Dolt remote sync unless explicitly asked. At handoff, report changed files, validation, and suggested next commands.
- **Minimal**: Keep tool instruction files as pointers to `bd prime`; use the same conservative git policy unless active instructions say otherwise.
- **Team-maintainer**: Only when the repository explicitly opts in, agents may close beads, run quality gates, commit, and push as part of session close. A current "do not commit" or "do not push" instruction still wins.

## Session Completion

This protocol applies when ending a Beads implementation workflow. It is subordinate to explicit user, repository, and orchestrator instructions.

1. **File issues for remaining work** - Create beads for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **Handle git/sync by active profile**:
   ```bash
   # Conservative/minimal/default: report status and proposed commands; wait for approval.
   git status

   # Team-maintainer opt-in only, unless current instructions forbid it:
   git pull --rebase
   git push
   git status
   ```
5. **Hand off** - Summarize changes, validation, issue status, and any blocked sync/commit/push step

**Critical rules:**
- Explicit user or orchestrator instructions override this Beads block.
- Do not commit or push without clear authority from the active profile or the current user request.
- If a required sync or push is blocked, stop and report the exact command and error.
<!-- END BEADS INTEGRATION -->

@AGENTS.md

## Lead Agent delegation

This section is Claude-only and sits **alongside** the managed Beads block, not inside it. It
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
