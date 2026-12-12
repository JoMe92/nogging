# Nogging agent instructions

Read `README.md`, `docs/operating-model.md`, and the active Bead before work.
This file is the single canonical instruction file for every agent tool.
Anything tool-specific is confined to the **Tool notes** section at the end;
the rest applies to every runtime.

## Hard rules

1. Execution agents (Main Worker and specialists) must not edit `openspec/`;
   only rule 3's `task-done` ticks a box.
2. Work only on a Bead that has been claimed by the Main Worker.
3. Commit a Bead in several coherent steps, not as one commit at the end. Each
   commit stays within the configured commit range (`task_sizing.commit_lines`
   in `.nogging/config.json`; `./scripts/nogg task-sizing` prints it), is a
   Conventional Commit containing the Bead ID (e.g. `[SPEC-abc]`), and holds
   the tests for the code it changes. Test in stages, following the
   [test policy](docs/testing-policy.md): locally a Lead runs only
   `./scripts/nogg test changed` while working and `./scripts/nogg test commit`
   before each commit; `./scripts/nogg test bead` is left to CI unless a
   reason is noted. `./scripts/nogg test full` is only for a release, the
   nightly run or an explicit recorded reason. Weakening a test — deleting
   it, adding a skip, dropping assertions — takes a `Test-Integrity:
   <reason>` commit trailer and a discovery note on the Bead. Run a long command (a suite, a build) as one
   blocking call with a timeout that covers it —
   `./scripts/nogg run-quiet -- <command>` prints one line on success and
   only the tail on failure — never poll a running command. Close the Bead (`bd close <id>`) and
   run `./scripts/nogg task-done <id>`: it ticks and stages the checkbox, the one
   `openspec/` change your last commit carries; on a refusal follow its reason.
   Standalone and follow-ups have none. Invalid mappings and oversized fast
   work fail. Add a note listing every commit SHA and evidence.
4. Record every material discovery on the active Bead with the native Beads
   `discovery` label plus a required human-readable note. Never encode the
   discovery as serialized data (no JSON, no key/value block). An execution
   agent can never change `openspec/` itself, so the discovery waits for the
   next planning session, which lists it with `bd list --label discovery`.
   Prefer the wrapper, which checks the prose and the Bead (Pi:
   `bead_discovery`); raw `bd update <id> [--status blocked] --add-label
   discovery --append-notes` stays valid.

   - **Non-blocking** — the claimed task still finishes as specified. Record the
     discovery and keep working the task normally:
     `./scripts/nogg bead discovery <id> "<what was found, the evidence, the follow-up>"`.
   - **Blocking** — the task cannot be finished sensibly as specified. Add
     `--blocking`, which also marks the Bead blocked, then switch to the next
     independent ready Bead.

5. Leave an intent breadcrumb. Before an expensive or hard-to-reverse step, and
   before ending a turn with a Bead still `in_progress`, append a one-line
   `progress: <next step>` to the Bead note: `./scripts/nogg bead progress <id>
   "<what is done, what is next>"` (Pi: `bead_progress`; raw `bd update <id>
   --append-notes "progress: …"` stays valid).

   The agent's working memory does not survive an interruption; on resume — in
   any tool — this note is the primary "where was I" signal, and it costs
   nothing.

6. End every supervised run with a signal: a pushed pull request and
   `./scripts/nogg session signal done "PR #<n> open"`, or
   `./scripts/nogg session signal blocked "<why>"`. A Bead note alone is not a
   signal, because nobody reads it. A refusal that names an allowed
   alternative means use that alternative once; a refusal that names none means
   signal blocked at once. Never route around a refusal by switching runtime or
   retrying the same command. A
   `restricted` session cannot push: it commits its work and ends with
   `./scripts/nogg session signal done "branch <name> committed, not pushed"`,
   and never tries to push or open a pull request.

## Feature freeze (this repository)

Product Owner decision of 2026-11-16 (roadmap Phase 0): until the baseline report of the
`impact-benchmark` change is committed and the Product Owner lifts this rule, **dispatch, loops,
session wake and the Antigravity support get no new features — bug fixes only.** A planner does not
plan a feature for them, and a Lead that finds a task would add one records a blocking discovery
instead. This rule covers developing Nogging itself; the shipped `templates/agents-block.md` does
not carry it.

## The write boundary

OpenSpec owns approved product intent, Beads owns executable work, Git owns the implementation.
`openspec/` is **read-only** for every execution agent and is writable only during a planning
session that holds the canonical `.nogging/locks/planning.lock` in the main checkout
(`./scripts/nogg plan-begin` … `plan-end`). The lock toggles a `.nogging/locks/openspec.readonly`
sentinel; the write guard consults it. Each tool enforces this in its own way (*Tool notes*).

## Resuming a run

On session start — fresh, resumed, or after a tool switch — **before selecting work with `bd
ready`**: let the `SessionStart` hook prime Beads (or run `bd prime`), run `./scripts/nogg recover`,
and resolve every item it reports with the playbook in `docs/failure-recovery.md` § "Resuming an
interrupted run". A `LIMBO` / `resumable` Bead has **committed work**, complete or only its first
steps: compare its commits (`git log --oneline --grep '\[<id>\]'`) with the task slice, finish what
is missing, verify it as in hard rule 3, add the evidence note with every commit SHA, and `bd close`
it. **Never re-implement committed work.** A Bead `recover` marks `owned by session <name>` is not
yours to adopt, even when it looks unfinished: leave its worktree, branch, commits and notes alone.
Only then select work with `bd ready`.

A session launched with `--bead` works only that Bead, starting from its kickoff, not from being
launched. It skips `bd ready` and reports whatever `recover` says about any other Bead to the
operator instead of resolving it. Only `session kickoff --change` widens that scope to the change,
and the Lead then holds the change's open Beads until it signals `done`; a custom kickoff message
does neither.

## Specialist delegation

Isolated implementation or review work may be delegated to a specialist, but **claiming a Bead,
closing it, writing the evidence note, and committing stay with the Main Worker**, and no delegated
context may write `openspec/`. A specialist works exactly one already-claimed Bead, returns a
structured result, and never claims, closes, re-statuses, or commits. The Main Worker records a
specialist's plan-relevant finding as a discovery, and adds a `Co-authored-by: <specialist persona
name> <specialist persona email>` trailer (roster: the `personas` key of `.nogging/config.json`) to
a commit that incorporates its delegated work. Dispatch is per tool (*Tool notes*).

## Supervised sessions

Lead Agent and specialist sessions that Nogging starts run inside a named session on the delivery
host (tmux by default, or herdr), tracked by a durable record under `.nogging/state/sessions/` and
an append-only log; see `docs/operating-model.md`. `session launch` routes by the routing file,
`--agent` pins; the `restricted` / `trusted` levels are tool-neutral.

If you are running inside such a session:

- Being launched is not permission to start a Bead. Do not run `bd ready` and self-assign work;
  claim only the Bead the operator names, only when they direct it in this session.
- You have a restricted authority level (no `git push`, no remote Dolt sync, no destructive shell).
  Do not work around it.
- Never echo a credential or token value and never pass one on a command line.

A session the operator launches with `--full-access` (the `trusted` profile + the `autonomous`
prompt) *is* authorised to commit, push its branch, and fast-forward-merge to `develop` — but only
for the single named change it was started for. Every other hard rule still holds: no `openspec/`
edits, no touching another change's Beads, discoveries recorded, commit-and-note before closing a
Bead. A short command floor (`rm -rf`, `sudo`, `dd`, `mkfs`, `shutdown`, `reboot`, fork bomb) is
denied under every profile and every agent — with the **single exception** of the Orchestration
Agent (below).

## The Orchestration Agent

The **Orchestration Agent** (**Product Owner → Orchestration Agent → {Planning, Lead} →
Specialists**) runs always-on as the one supervised `nogg-orchestrator-<slug>` session on **Claude Code** or
**Codex**, as the operator selects with `orchestrator start --agent`. It is **orchestrate-only by
default**: it drives Planning and Lead sessions through `scripts/nogg`, `bd` and read-only `git`,
writes **no** `openspec/` file and **no** code. Claude's command floor and
`openspec/` boundary are lifted (the one documented exception, keyed to `--role orchestrator`;
`FULL-ACCESS`); Codex keeps its execpolicy floor (`HOST-ACCESS`). Discipline: `.nogging/launch-prompts/orchestrator.md`. It acts directly only on an explicit
`/orchestrate takeover {plan|code} <description>`, for that one task, and never completes
an acceptance report's `Signed-off-by:` line. Detail: `docs/operating-model.md` *Orchestration*.

## Multi-machine mode

With `"multi_machine": true` in `.nogging/config.json` (default `false`), a `trusted` or
orchestrator session runs `bd dolt pull` once at start, before reading any Beads state, and `bd dolt
push` before it ends if it made a Bead write. `restricted` sessions are unaffected; their writes
reach the remote with the next `trusted`/orchestrator push. `./scripts/nogg doctor` prints a NOTE
when local Dolt is ahead; for diverged machines see `docs/failure-recovery.md`.

A direct claim or Bead write that waits is one blocking call with a generous
timeout. If it is interrupted or times out, inspect `bd show <id>` once,
including status and notes, before deciding whether another write is needed.
Never retry a claim automatically or treat silence as success. Keep the
required pull before reading Beads and push after writes; where practical,
schedule the push outside a burst of claims. Nogging's observed sync lock
shows managed sync activity only; elapsed time alone does not identify a
holder or cause.

## Commands

The operator entry points `/plan`, `/discovery-review` and `/sync-now` (*Commands* table in
`docs/operating-model.md`) are thin wrappers over `scripts/nogg`; a tool without a command mechanism
runs `scripts/nogg discoveries` (+ `--ack`), `scripts/nogg sync --now` and the planning sequence
below by hand. *Tool notes* says where each tool reads the command files.

## Planning only

The Planning Agent works only in a dedicated worktree (`./scripts/nogg worktree plan <planning-id>
<description>` from updated `origin/develop`; a supervised planner gets it at launch) and runs
`plan-begin` itself, which takes the canonical planning lock. Nobody acquires the lock on its
behalf, and a second planner reports the named owner and stops. It authors OpenSpec, validates
(`./scripts/nogg validate` plus `openspec validate <change> --strict --no-interactive`, never a bare
`openspec validate`), commits as the `planning` writer **before** `materialize`, wires Beads
dependencies explicitly, fast-forward integrates into `develop`, runs `plan-end` from the planning
worktree and, last, `worktree cleanup <record>` from the surviving canonical checkout. If cleanup
refuses, it reports the hand-off and stops. A held planning lock never makes `openspec/` writable
for an execution role. Full rule: `docs/operating-model.md` *Planning only*.

## Tool notes

Everything above is tool-neutral; read only the subsection for your runtime.

### Claude Code

- **Write boundary.** A `PreToolUse` hook (`scripts/hooks/pre-tool-use-openspec-guard`, wired in
  `.claude/settings.json`) rejects `Edit`/`Write` under `openspec/` unless the planning lock is
  held.
- **Specialists.** The roster is `.claude/agents/*.md` — `architect`, `ui-ux-designer`,
  `backend-engineer`, `frontend-engineer`, `code-reviewer`, `test-runner` — invoked **in process
  through the Task tool**; the delegation model is the *Lead Agent delegation* section of
  `CLAUDE.md`.
- **Entry points and long commands.** `.claude/commands/{plan,discovery-review,sync-now}.md`. Give
  `Bash` a `timeout` that covers the whole run (up to 10 minutes), or use `run_in_background` and
  wait for its completion notification; never `sleep`.
- **Cloud sessions.** The assigned `claude/*` branch is never a PR source: push the branch `nogg
  worktree implement` / `worktree plan` allocated and open the pull request from that branch.

### Codex, Pi and Antigravity

Pi delegates in process (the `specialist` tool); in Codex and Antigravity a specialist is a separate
session (`scripts/nogg session launch --agent {codex|agy|pi} --role specialist:<type> --bead <id>`,
Pi's with roster text). Write boundary (Pi: the guard extension), floor, entry points (Pi:
`.pi/prompts/`) and long commands: see each guide's *Agent notes*,
[Codex](docs/using-with-codex.md), [Pi](docs/using-with-pi.md),
[Antigravity](docs/using-with-antigravity.md). Pi reaches Claude's restricted level, priming,
delivery, resume and tiers, without OS isolation, by decision
([capabilities](docs/agent-capabilities.md)).
