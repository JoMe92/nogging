---
name: nogging-sessions
description: Supervised sessions, the Orchestration Agent, multi-machine mode and the notes for each runtime (write-boundary enforcement, operator entry points, long commands). Read it when you run inside or drive a supervised session, act as the Orchestration Agent, use multi-machine mode, or need the notes for your runtime.
---

# Sessions, orchestration and runtime notes

## Inside a supervised session

Nogging records each session under `.nogging/state/sessions/` with a log; operators
use `scripts/nogg session list | attach | log | stop | cleanup`, and
`session launch --agent <agent>` picks the runtime
(`docs/nogging/running-work-in-sessions.md`).

- Being launched is not permission to start a Bead: claim only the Bead the
  operator names, when they direct it; never self-assign from `bd ready`.
- `restricted` has no `git push`, no remote Dolt sync and no destructive shell;
  do not work around it. `--full-access` may push its branch and open a pull
  request into `develop` for its one named change, and never merges it.
- The command floor (`rm -rf`, `sudo`, `dd`, `mkfs`, `shutdown`, `reboot`, fork
  bomb) is denied under every profile and agent except the Orchestration Agent.
- Never echo a credential or pass one on a command line.
- **Done**: `./scripts/nogg session signal done "PR #<n> open"` or
  `./scripts/nogg session signal blocked "<why>"`.

## The Orchestration Agent

**Product Owner → Orchestration Agent → {Planning, Lead} → Specialists.** It runs
always-on as the one `nogg-orchestrator-<slug>` session, on Claude Code or Codex as
the operator selects, driven by `scripts/nogg orchestrator {run,status,stop,restart}`.
It is orchestrate-only by default: it drives sessions through `scripts/nogg` and
writes no `openspec/` file and no code, except for one task under
`/orchestrate takeover {plan|code}`. The floor and the `openspec/` boundary are
lifted for `--role orchestrator` only (`FULL-ACCESS` in `session list` and
`doctor`); its rules are `.nogging/launch-prompts/orchestrator.md`. It never
signs an acceptance report.

## Multi-machine mode

With `"multi_machine": true` in `.nogging/config.json`, a `trusted` or orchestrator
session runs `bd dolt pull` once at start, before reading Beads, and `bd dolt push`
before it ends if it wrote a Bead. A `restricted` session cannot sync; its writes
reach the remote with the machine's next trusted push. `doctor` prints a NOTE when
local Dolt is ahead; recovery is in `docs/nogging/failure-recovery.md`.

## Runtime notes

- **Claude Code.** The `PreToolUse` hook `scripts/hooks/pre-tool-use-openspec-guard`
  also blocks `openspec/` writes; `task-done` is unaffected. The code reviewer is
  `.claude/agents/code-reviewer.md` through the Task tool. Give `Bash` a `timeout` that covers
  a long run (up to 10 minutes) or `run_in_background` and wait for its notice.
- **Claude Code cloud.** Push the branch `nogg worktree implement` / `worktree plan`
  allocated, never the assigned `claude/*` branch.
- **Codex.** Filesystem guard, commit hooks and `.codex/rules/nogging.rules`; a
  specialist is `scripts/nogg session launch --agent codex --role specialist:<type>
  --bead <id>`. A long command: a `yield_time_ms` that covers it, then one wait.
- **Pi.** `.pi/extensions/nogging-guard.ts` guards writes and the floor, and
  `restricted` is floor-only, no sandbox. Pi asks the code reviewer in process (`specialist`).
  Run a long command in one waiting call. Other runtimes: `docs/nogging/using-with-*.md`.
