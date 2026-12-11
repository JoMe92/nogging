## Why

An audit of the agent harness in this repository, checked against Anthropic's
current guidance on memory files, permissions, hooks, subagents, skills and
sandboxing, found four kinds of drift. Each one was verified against the
repository and the host before planning:

1. **Permission rules disagree with each other.** The tracked
   `.claude/settings.json` allows `Bash(*)`. Claude Code merges allow rules
   from every scope, so the 43 `Bash(...)` allow rules in the operator's local
   `.claude/settings.local.json` change nothing. That file also holds a
   malformed rule, `Bash(git commit -m ' *)`. The recursive force-delete is
   spelled four ways: `rm -rf:*` in the Claude profiles, a `["rm","-rf"]`
   prefix rule for Codex, a regular expression in the Antigravity guard, and
   `rm -rf *` in the local file. The `restricted` profile denies
   `curl`, `wget` and `WebFetch`, but the same `Bash(*)` merge lets `gh` and
   any other network client through. Hard rule 6 also asks every session to
   end with a pushed pull request, which a restricted session cannot push.
   Permission rules guide an agent. The boundaries are the hooks and the
   sandbox, and `docs/security-model.md` does not say which rule does what.
2. **Sandboxed sessions fail on writes they need.** Eighteen discovery notes
   report `Read-only file system`. The `.git/FETCH_HEAD` case is fixed: the
   Git common directory is now a Codex writable root. The open cases are the
   worktree's own `.nogging/state` (SPEC-dd3d, 2026-12-08) and the usage
   reservation cache `~/.cache/nogging/usage/reservations` (SPEC-t374,
   SPEC-ujmw, SPEC-uwie). Another cause is file modes: 27 tracked scripts have
   mode `100644`, including `scripts/hooks/agy-guard` and 26 `*.test.sh`
   files, and the installer copies that mode. A third is refusal text. A
   refusal tells an agent what is forbidden but not what it may do instead.
   Agents then read a refusal as "blocked": SPEC-jlj1 stopped because a
   cleanup command contained `rm -rf`, when an allowed spelling existed.
3. **Instruction files repeat each other and cost context.** `CLAUDE.md`
   (172 lines, 8.6 KB) repeats the Orchestration Agent and multi-machine
   sections of `AGENTS.md` (360 lines, 20.7 KB). Claude Code does not load
   `AGENTS.md` next to an existing `CLAUDE.md`: this planning session received
   only `CLAUDE.md`. So the tool-neutral hard rules reach a Claude session only
   where `CLAUDE.md` copies them. `CLAUDE.md` still holds the empty
   placeholders "Build & Test", "Architecture Overview" and "Conventions &
   Patterns". The orchestrator launch prompt is 14.6 KB.
4. **Obsolete files remain.** `.nogging/session-launch-profile.json` has the
   same content as `launch-profiles/restricted.json`, and
   `.nogging/session-launch-prompt.md` is an older copy of
   `no-autonomous-claim.md`. Only a docstring and a best-effort test copy name
   them. The `pre-tool-use-lead-launch-guard` hook repeats the dependency
   check that `scripts/nogg session launch` already runs, for every agent,
   before any side effect. The local permission file names
   `scripts/session-launch` and a `nogging-spec-*` path glob that matches 59
   worktree directories. Host state such as
   `branches-before-cleanup-20261026.txt` and
   `orchestrator-restart-20261031.log` is not owned by any command. The model
   table `.nogging/model-selection.json` was researched on 2026-10-19 (seven
   weeks ago), and nothing says when it is due for review.

## What Changes

- **Permission rule sets** `[security]`: one command-floor list with one
  spelling per runtime, checked for parity across Claude, Codex, Pi and
  Antigravity; the `restricted` profile also denies `gh`, and a restricted
  session ends by handing over its committed, unpushed branch; `doctor` prints
  a NOTE for local permission rules that are shadowed, malformed or stale; a
  *Permission rule sets* section in `docs/security-model.md` maps each rule
  set to what actually enforces it. The OpenSpec boundary and the floor are
  not weakened.
- **Sandbox writes, file modes and refusal texts** `[security]`: a sandboxed
  Codex session gets explicit writable roots for its worktree state and the
  usage reservation cache, and nothing else new; a write outside its roots is
  reported with the path and the next step instead of a bare `Errno 30`;
  every tracked script is executable, and a check keeps it so; every Nogging
  guard's refusal names what is allowed, and the instructions say to use an
  allowed alternative before signalling blocked.
- **Instruction files**: `CLAUDE.md` imports `@AGENTS.md` and keeps only the
  managed Beads block and Claude-specific notes, under 200 lines; `AGENTS.md`
  stays canonical and is slimmed by moving per-runtime detail to on-demand
  docs; Claude-only guidance for particular paths moves to `.claude/rules/`;
  the orchestrator launch prompt is trimmed without losing a prohibition; the
  empty placeholders are filled; a cheap check keeps the size budgets.
- **Cleanup** `[security]`: the two legacy launch files go; the
  `pre-tool-use-lead-launch-guard` hook is dropped, and an installer update
  removes its settings entry; `doctor` names host state files no command owns,
  and notes when the model table is older than its review age. The table
  itself is not edited from research.

## Capabilities

### New Capabilities

- `agent-instructions`: how the instruction files load and how large they may
  be.

### Modified Capabilities

- `launch-profiles`: floor parity across runtimes, the restricted hand-off and
  the local permission audit.
- `agent-neutral-launch`: sandbox writable roots and refusal texts.
- `installer`: executable modes and removal of the retired hook entry.
- `claude-sessions`: the Claude-only launch hook is removed.
- `model-selection`: a NOTE when the table is due for review.
- `run-hygiene`: a NOTE for host state no command owns.

## Impact

- Files: `.claude/settings.json`, `.nogging/launch-profiles/*`,
  `.codex/rules/nogging.rules`, `.pi/extensions/nogging-guard.ts`,
  `scripts/hooks/*`, `scripts/session-launch`, `scripts/nogg`, `bin/lib/*`,
  `package.json`, `CLAUDE.md`, `AGENTS.md`, `.claude/rules/`,
  `.nogging/launch-prompts/*`, `docs/security-model.md`,
  `docs/using-with-*.md`, `docs/operating-model.md`,
  `docs/failure-recovery.md`, `docs/model-selection.md`.
- Not touched: the files of `nogging-console` (including its CON-011
  amendment) and `console-tickets`. Where two changes edit the same shipped
  file, the order is set by an explicit dependency or a rebase note in the
  task (see design Decision 8).
- No service is enabled and no network bind is made. Tests stay small or
  medium and add seconds, not minutes, to CI.
- Out of scope: the operator's home configuration (`~/.claude.json`,
  `~/.claude/settings.json`) and the 59 `nogging-spec-*` worktree directories.
  `doctor` reports the local permission rules that name them. Retiring the
  directories stays an operator act with `nogg worktree cleanup`.
