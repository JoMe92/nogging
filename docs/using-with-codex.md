# Using Nogging with OpenAI Codex

Nogging is tool-neutral. `AGENTS.md` is the canonical instruction file for
every agent runtime, and the mechanical bridge (`scripts/nogg`) is the same
whichever agent runs it. This page is for users who run the Nogging loop from
**OpenAI Codex** instead of Claude Code, and covers what is specific to that
setup.

Everything verified below was checked against **codex-cli 0.148.0**. Codex moves
fast; where a detail is version-dependent it is called out so you can re-check.

## Prerequisites

In addition to the usual target-repo prerequisites (`bd`/Beads, `python3`,
`git`, and a reachable Dolt for sync):

- **The `codex` CLI on `PATH`.** `scripts/nogg doctor` reports it as
  `NOTE  codex available` / `NOTE  codex not installed; only needed for the
  Codex agent path` — its absence never fails `doctor`, because a Claude-only
  repo is perfectly valid.
- **A Codex login.** Run `codex login` once. `codex` must be able to start a
  session non-interactively for `scripts/nogg session launch --agent
  codex` to work.
- **Trust the repo's `.codex/` layer.** Codex only loads project-local
  `.codex/` configuration — hooks and the execpolicy rules floor — once you
  have marked the directory trusted (Codex prompts for this on first run in a
  new directory).

## What the installer places under `.codex/`

`npx github:JoMe92/nogging#<tag> init` (or `update`) runs a `mergeCodex` step that:

| Path | Behaviour |
| --- | --- |
| `.codex/hooks.json` | **Preserved, never clobbered.** If `bd init` wrote it (the `SessionStart` / `UserPromptSubmit` / `PreCompact` / `PostCompact` → `bd codex-hook` entries), those entries are kept exactly. Nogging appends one `SessionStart` entry of its own, once: `./scripts/nogg bead context --hook codex`, which hands a supervised session its Bead brief at start, resume and compaction ([the work context](work-context.md#the-brief-arrives-by-itself)). Without a `bd`-written file it creates one holding only that entry, and a later `bd setup codex` keeps it. Codex runs the file only with `[features] hooks = true` in `.codex/config.toml`, which `bd init` writes. `remove` takes the Nogging entry away again. |
| `.codex/rules/nogging.rules` | The **execpolicy command floor** (shipped verbatim, refreshed on every `init`/`update`). |
| `.codex/prompts/{plan,discovery-review,sync-now}.md` | The **workflow prompts** — Codex-format equivalents of the Claude `.claude/commands/` files. |

A user's own `.codex/AGENTS.md` or `.codex/config.toml` is never touched.

### Launch authority levels

`scripts/nogg session launch --agent codex` maps a Nogging authority
level onto Codex's sandbox / approval / network model via
`.nogging/launch-profiles/*.codex.toml`. It mirrors the Claude trusted /
restricted split:

| Level | Selected by | Sandbox / approval | Outbound network | Can `git push` |
| --- | --- | --- | --- | --- |
| **trusted** | `--profile trusted` or `--full-access` | `workspace-write` / `never` | **on** (`network_access = true`) | **yes** |
| **restricted** | default or `--profile restricted` (`--read-only` forces the sandbox to `read-only`) | `workspace-write` / `on-request` | **off** (`network_access = false`) | no |

A **trusted** Codex Lead session delivers its work like the Claude trusted path: it pushes the
feature branch and opens a pull request into `develop`. It never merges that pull request itself.
A **restricted** session has no network, so `git push`, `bd sync`, and
`dolt push|pull` all fail; it commits, stops and reports instead.

`on-request` asks only before a command leaves the sandbox: a command inside the
sandbox runs without a prompt, and Codex no longer accepts `untrusted`. The
restricted boundary is the sandbox and the command floor, not a per-command
approval. A restricted [scheduled loop](scheduled-loops.md) run must not execute
commands unapproved, so it starts with no command tools at all.

### Model and reasoning effort selection

Codex sessions support launch-time model and reasoning effort selection:

- `--effort <level>`: Validated against `CODEX_REASONING_EFFORTS` (`none`,
  `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, `ultra`). Forwarded to
  Codex as `--reasoning-effort <level>`. Precedence is launch `--effort` >
  `--tier` table effort > profile `model_reasoning_effort` > runtime default.
- `--tier <tier>`: Resolves model and effort from the model-selection table.
  When passed together with `--model` and `--effort`, the tier remains recorded
  for usage attribution while the explicit flags override the requested values.
- **Routing:** Launch with `--tier <tier>` and no `--agent` and let the
  [agent routing file](https://github.com/JoMe92/nogging/blob/develop/docs/configuration.md#agent_routing_file) decide whether
  Codex runs; a Codex entry's own `models` and `allow` list set its model and
  effort. Pass `--agent codex` only on Product Owner instruction, for an exact
  resume, or to use an allow-listed model whose `note` condition holds, and then
  also `--tier <tier> --model <model> --effort <level>`. After a Codex runtime
  limit relaunch the same tier with `--skip-agent codex`. Preview a decision
  with `scripts/nogg route --role <role> --bead <id> --tier <tier>`.

#### Shared Dolt and planning launches

The shared Beads database uses a host-owned Dolt server over loopback TCP.
Restricted Codex has network access disabled, including loopback, so a `bd`
command that needs this server fails with an error such as `Dolt server
unreachable at 127.0.0.1:3308: ... socket: operation not permitted`. Do not
start Dolt from the session. Relaunch with `--profile trusted` (or
`--full-access` when the autonomous prompt is intended), or ask the operator
to run the `bd` step on the host.

For a direct `bd update <id> --claim` or other Bead write, make one blocking
call with a generous timeout. If it times out or is interrupted, inspect
`bd show <id>` once, including status and notes, before deciding whether to
write again. Never retry a claim automatically or treat silence as success.
For a claim, use that same read to check status and assignee. If ownership is
unclear, stop and reconcile with the operator before any new claim. For an
append-only note, check its presence before writing again to avoid a duplicate.
In multi-machine mode, keep the required `bd dolt pull` before reading Beads
and `bd dolt push` after a Bead write. Schedule the push outside a burst of
claims where practical; a visible sync lock only proves managed sync activity,
not that a push is running.

Codex planning launches require an explicit authority choice. Supply
`--profile restricted`, `--profile trusted`, or `--full-access`; a launch with
neither `--profile` nor `--full-access` is refused before creating a session
or worktree. Successful launches print the effective `profile=` and `prompt=`
line. An explicitly restricted Codex launch also prints a NOTE that its
network-off sandbox cannot reach a Dolt-server-backed `bd`.

Both levels explicitly add the shared Git directory and the current worktree's
Git directory to `sandbox_workspace_write.writable_roots`, because Codex
otherwise keeps them read-only and a Lead cannot fetch, commit or allocate a
worktree. This also permits writes to Git hooks and configuration. The
OpenSpec filesystem fence still applies.

When `~/.ssh/config` exists and `GIT_SSH_COMMAND` is unset, the launcher uses
`ssh -F ~/.ssh/config` for Git. This avoids system SSH configuration ownership
errors inside the outer user namespace while retaining the operator's SSH
settings. An explicit `GIT_SSH_COMMAND` takes precedence.

Declare runtime directories in `.nogging/config.json`, for example:

```json
"agent_state_roots": {"antigravity": ["~/.gemini/antigravity-cli"]}
```

Declaration alone grants nothing. Label the Bead `agent-state:antigravity`
or pass `session launch --agent-state antigravity` to grant these directories.
Each requested entry must resolve to an existing directory strictly under
`$HOME`; HOME itself, relative paths, missing directories and symlinks outside
HOME are refused before session creation. Session records and `session list`
show granted paths and their source (`label` or `option`). The directory may
contain OAuth credentials and granting it permits the session to overwrite them.
`NOGG_CODEX_EXTRA_WRITABLE_ROOTS` is retired: a nonempty value refuses launch.
`doctor` reports a malformed declaration or a refused directory as a `WARN`, and
a `NOTE` when `agy` is installed but `antigravity` is not declared.

`./scripts/nogg doctor` diagnoses this policy from inside `codex sandbox`, using
the same resolver as a launch: it creates and removes a uniquely named file in
the shared Git directory and the worktree's gitdir, so a root the sandbox keeps
read-only is reported even though the host can write it. `doctor --sandbox`
also runs `git ls-remote origin` (SSH remotes only, 30 s) and `scripts/test`
(bounded by `doctor_sandbox_test_timeout_seconds`, default 900) in the same
sandbox and names failing suites. Every outcome, including a skip because
`codex` or `codex sandbox` is absent, is a `NOTE` and never changes doctor's
exit status.

Both levels additionally pass `--add-dir <shared checkout root>`, unconditionally
alongside `--cd <worktree>`, so the shared checkout's `.git`/`.beads` stay
writable from inside the worktree sandbox even at `restricted` — `bd` and local
`git` commit still need that, independent of the network-access column above.

### Writable roots of a sandboxed Lead

A Codex session launched with `--bead <id>` under a `workspace-write` sandbox
can write exactly these roots: its working directory, the Git common directory
and its own gitdir, any `agent_state_roots` grant, **the implementation
worktree for that Bead** and **`$XDG_CACHE_HOME/nogging/usage/reservations`**.
No other `<checkout>-<id>` sibling and no other part of the usage cache is
writable. The worktree root is the predictable sibling path that
`nogg worktree implement <bead> <branch>` allocates
(`<checkout>-<bead-id>`, lower-case); the launch creates it empty so the sandbox
has a path to bind, and `worktree implement` accepts an empty directory but
refuses a populated one. The launch output prints `writable-roots=…` and the
session record keeps them (`session list` shows one `writable-root` line each).
Read-only writes outside these roots are reported with the path and the next
step; see *Read-only file system* in [failure recovery](failure-recovery.md).

### The execpolicy floor — `.codex/rules/nogging.rules`

Codex loads every `*.rules` file under `<repo>/.codex/rules/` (once the
`.codex/` layer is trusted) and evaluates model-generated shell commands
against them. Nogging's floor is the Codex-side mirror of the Claude
`FLOOR_DENY` set — the classes denied in *every* session regardless of level.
It forbids only:

- privilege escalation (`sudo`);
- destructive host commands (`rm -rf`/`rm -fr`, `dd`, `mkfs` and its `mkfs.*`
  variants, `shutdown`, `reboot`, `systemctl`, `chown`);
- outbound network fetch (`curl`, `wget`).

Each rule carries a `justification` that names the floor and an allowed way
forward, which the agent reads when Codex refuses. codex-cli 0.169 accepts the
argument; a build that rejects it needs the `justification=` arguments removed
from the rules file, and its refusals then name only the rule.

Remote/network operations (`git push`, `git remote`, `git config`, `bd sync`,
`bd dolt push|pull|clone`, `dolt push|pull|remote`) are **not** in the floor —
they are a *restricted-level* boundary, enforced by the network-off
workspace-write sandbox (`network_access = false`), which fails all of them with
no network. On codex-cli 0.148 execpolicy has no per-profile rules selection, so
a second execpolicy copy of that denial could only block the trusted path, which
is allowed to push. One mechanism per concern: the floor is the `.rules` file,
the level boundary is the sandbox.

Check any command against the floor:

```bash
codex execpolicy check --rules .codex/rules/nogging.rules -- sudo apt
# => {"decision":"forbidden"}
codex execpolicy check --rules .codex/rules/nogging.rules -- git push
# => {"matchedRules":[]}   (unmatched — the sandbox, not the floor, gates this)
```

Grammar note: on codex-cli 0.148 a rule is
`prefix_rule(pattern=[<tokens>], decision="forbidden" | "prompt" | "allow")`.
`decision="deny"` is rejected, and there is no `regex_rule`, so `mkfs.*` is
written as a literal union. If a future Codex changes the grammar, the floor
requirement is behavioural — the file can be rewritten without a spec change.

## How the commands map

| Nogging command | Claude Code | Codex |
| --- | --- | --- |
| `/plan` | `.claude/commands/plan.md` | `.codex/prompts/plan.md` |
| `/discovery-review` | `.claude/commands/discovery-review.md` | `.codex/prompts/discovery-review.md` |
| `/sync-now` | `.claude/commands/sync-now.md` | `.codex/prompts/sync-now.md` |

The persona and step text are identical; only the invocation surface differs.
Each is a thin wrapper over `scripts/nogg` — the mechanical steps
(`plan-begin` → discovery review → author → `validate` → commit as the
`planning` writer → `materialize` → wire dependencies → integrate →
`plan-end` from the planning worktree → `worktree cleanup` from the surviving
canonical checkout; `discoveries` /
`--ack`; `sync --now`) are agent-neutral. `plan-end` always precedes worktree
retirement. A trusted Codex planner runs `plan-end` from its worktree, but its
sandbox mounts that worktree, so `worktree cleanup` refuses; that refusal is
the normal end. The planner reports the hand-off — `./scripts/nogg session stop <name>`, then `./scripts/nogg worktree cleanup <record>` from the canonical checkout — and stops.

**Custom-prompt discovery is version-dependent.** codex-cli 0.148 loads custom
prompts only from `${CODEX_HOME:-~/.codex}/prompts/` (user-scoped); repo-scoped
`<repo>/.codex/prompts/` is a pending upstream feature
([openai/codex#4734](https://github.com/openai/codex/issues/4734),
[#9848](https://github.com/openai/codex/issues/9848)). Nogging ships the files
repo-scoped and version-controlled anyway. Until Codex reads them from the repo,
either:

- link them into your user prompts dir with the repo helper —

  ```bash
  ./scripts/nogg codex-prompts-link          # link (idempotent)
  ./scripts/nogg codex-prompts-link --unlink # remove the nogging-* links
  ```

  The helper symlinks each `.codex/prompts/*.md` to
  `${CODEX_HOME:-~/.codex}/prompts/nogging-<name>.md`, repoints a stale link,
  and reports (without clobbering) a real file that is in the way. It is
  **opt-in** — `npx … init`/`update` never writes into `$HOME`. `scripts/nogg
  doctor` prints a NOTE when the prompts are present but unlinked; or
- run the `scripts/nogg` steps directly (the prompt files are just the
  script sequence plus a persona); or
- use the auto-loaded `.agents/skills/` OpenSpec skills (see *Skills*) — the
  upstream-aligned way to run the same flows, and unaffected by the prompt-scope
  gap.

## Resuming a run after a tool switch

Switching between Claude Code and Codex mid-run is a supported interruption. The
durable state — `git`, `bd` / Dolt, `openspec/`, `.nogging/state/` — is not
Claude-specific, and Codex's `SessionStart` hook (`bd codex-hook SessionStart`)
primes Beads context the same way. So on the next start, before touching
`bd ready`, a resumed or switched session runs `./scripts/nogg recover`
and resolves what it reports with the
[`failure-recovery.md`](failure-recovery.md) § "Resuming an interrupted run"
playbook, which `AGENTS.md` *Roles and sessions* names in one line. The protocol is
tool-neutral; nothing about it is Claude- or Codex-specific.

## Exact session resume

Nogging supports exact resume for Codex sessions:

```bash
./scripts/nogg session launch --agent codex --resume <session-id>
```

Exact resume resumes a prior Codex thread using native `codex resume <thread-id>`:
- **UUID validation:** Before any worktree, filesystem, or metadata side effect, the
  target session's thread ID is validated as a UUID. An invalid or non-UUID thread ID
  refuses immediately.
- **Thread identity:** The session record stores `codex_thread_id = <uuid>`. Subsequent
  `session send`, `session nudge`, and `kickoff` use this thread ID to deliver input
  directly through `codex queue` without needing interactive pane discovery.
- **Authority preservation:** `scripts/session-launch` runs `codex resume <thread-id>`
  with the identical authority flags used on a cold launch (sandbox mode, approval
  policy, writable roots, network disabled/enabled, model, reasoning effort, and
  read-only root fences).
- **No prompt re-send:** The wrapper does *not* re-send the launch prompt as a new
  first message: the resumed thread already contains the original system prompt and
  conversation history, and an extra prompt would trigger an unsolicited turn.
- **Required flag gating:** `session-launch` inspects `codex resume --help` on the
  installed Codex build. If any required authority flag is not accepted by `resume`,
  the launch is refused before side effects; no authority boundary is ever dropped
  silently.
- **Contract check:** The `session-launch` helper contract declares the `codex-resume`
  feature, which launch preflight requires for any Codex resume.

## Steering and nudge verification

Steering a Codex session (`session send` and `session nudge`) uses queue-first delivery:
- **Queue delivery and acceptance vs. submission:** When the exact session thread ID resolves,
  `session send` and `session nudge --message` deliver through `codex queue`. Queue acceptance
  (exit code 0) alone is **not** proof of submission. Delivery is confirmed only when fresh
  incremental user-message receipt evidence appears in the exact thread transcript, or when the
  known composer transitions appropriately. If queue acceptance leaves the exact message
  positively pending in the composer, Nogging recovers it with a delayed single Enter (and at most
  one retry) without retyping or requeuing the text.
- **Unknown outcomes and no blind fallback:** If the queue accepts a message but no fresh receipt
  or identifiable pending composer text is found within `session_delivery_timeout_seconds`, the
  operation fails as **unverified**; Nogging never blindly falls back to pane typing or sends
  unprompted Enters after queue acceptance. Operators are pointed to `nogg session log <name>`
  or `watch` to inspect session state before taking deliberate action.
- **Pane fallback and composer classification:** Pane typing is permitted only when thread ID is
  unavailable or when the queue definitively refuses before acceptance. When typing into the pane,
  verification uses an ANSI attribute classifier: the composer line begins with `›`; dim text
  represents a placeholder, while non-dim text represents pending input. If the input remains
  pending after submit, it is retried once. If the composer cannot be positively identified,
  the command fails as **unverified** and never falsely reports success.

### Codex launch and delivery safeguards

For a Codex launch with a startup prompt, kickoff waits until that launch's
startup turn has completed. An empty composer alone is not enough: Nogging
requires rollout evidence that the turn started and is now idle. If the thread
or completion evidence cannot be established before
`session_startup_timeout_seconds`, kickoff fails with a diagnostic instead of
typing into a turn that may still be running. A launch without a startup prompt
and an exact resume do not require this startup-turn evidence.

Because a Codex startup prompt starts a turn at once, a launch for a Bead wraps
it: the session names that Bead, acknowledges readiness in one line and waits for
the kickoff. It does not run recovery or touch any Bead, worktree or branch first,
so it cannot adopt another live Lead's work.

When Codex shows a single `[Pasted Content N chars]` token after Nogging pasted
a long (200 or more characters) or multiline message, Nogging treats that as
its pending message only when the composer was verified empty before the paste.
The displayed `N` is not compared with the source length. Extra text, multiple
tokens, an image token, or a token already present before the operation remains
unverified and is not submitted.

Before using `codex queue`, Nogging checks that the pane, agent status and—when
the thread resolves—the rollout turn state are not busy. It waits up to
`session_delivery_timeout_seconds` for a busy session to become idle, then
refuses without queueing, typing or pressing keys. On idle sessions queue
acceptance still needs fresh receipt evidence; ambiguous outcomes remain
unverified and are never requeued. A Codex planning launch also needs a
provable process identity: when the launcher's `/proc` cannot see the pane PID,
Nogging accepts a matching identity receipt from the launch wrapper. If neither
source proves the identity, a planning launch fails before kickoff and cleans
up the created session; launch it from an unsandboxed shell.

The reliable-input fixes described in the
[sessions guide](https://jome92.github.io/nogging/running-work-in-sessions/) shipped in Nogging 3.0.0. The safeguards in this section, together with the
session-name and failed-launch cleanup fixes, need a Nogging release that
includes them. If your repository vendors an older copy, run `update` before
relying on them.

## Long-running commands

Codex's `exec_command` returns after its `yield_time_ms` even when the command
is still running, and a session that then calls `write_stdin` every second
re-sends its whole context on each call. In one consumer project half of all
Codex tool calls were such polls, about 98 per session, and a 20-minute suite
cost 5–10 M tokens just waiting. `AGENTS.md` therefore tells a Codex Lead to
give `exec_command` a `yield_time_ms` that covers the run and, if it still
returns early, to wait with one empty `write_stdin` and a yield of several
minutes. `./scripts/nogg run-quiet -- <command>` keeps the output of a passing
run to one line, and the full suite is left to CI.

## A Codex session hit its usage limit

`scripts/nogg session watch` and `scripts/nogg session resume-when-ready` work
the same way for a Codex session as for a Claude one (the `codex` adapter has
its own pattern table). **Switching models does not clear a genuine
account-wide usage limit** — this was confirmed twice in production and holds
regardless of which agent hit the limit. Do not retry
with a different model as a workaround; wait it out, or run
`resume-when-ready <name>`, which dismisses a residual "switch model?" prompt
by keeping the current model rather than switching.

Nogging reads the limit from the rollout's last turn (`usage_limit_exceeded`), so a
session stopped by its limit is `limit`, never `idle`. With the pane as a fallback
(the message counts only beside the idle composer and no `Working (` marker). With
session dispatch on, the dispatcher sends no nudge while it lasts, waits for the
reset time Codex printed, and sends one resume. If the message has no readable time it
queues one `stuck` item, "usage limit, reset time unknown".

## How Nogging sees a Codex turn

A Codex session needs no hook install for `session watch` to work. The end of
a turn is read from the session's own rollout, found by its exact thread, so a
finished turn classifies `idle` and `watch` shows the first line of Codex's
last message. An aborted turn is also `idle`; a rollout with nothing
recognizable is ignored and the pane decides. A Codex Lead states the end of
its work with `./scripts/nogg session signal done|blocked "<reason>"`, which
works in the restricted sandbox because it needs no network and no Dolt.

The stop guard, which continues a Lead that would stop with work left, is the one
part that needs an install, and only because it needs a real `Stop` hook:

```bash
./scripts/nogg session-hooks install --agent codex
./scripts/nogg session-hooks status --agent codex
```

It adds one constant entry to `~/.codex/hooks.json`, which does nothing outside a
supervised session, and records its trust through Codex's own API. Without it a
Codex Lead still works and is still watched from the rollout; only the guard is
off, and `doctor` says so. **Read the
[Security model](security-model.md#the-codex-stop-hook) before installing it:**
the hook runs `scripts/nogg` outside Codex's sandbox, and a sandboxed Lead can edit
that file, so installing it removes the sandbox as a boundary on that host.

## Specialists

Codex has **no in-process subagent mechanism** — there is no Codex equivalent
of Claude Code's Task tool, the code reviewer (`.claude/agents/code-reviewer.md`) is not
ported, and there is no MCP bridge. A Codex Lead Agent therefore either:

- does the isolated implementation or review slice **inline**, under the same
  specialist constraints; or
- when the operator wants a separate observable process, starts one with:

  ```bash
  scripts/nogg session launch --agent codex \
    --role specialist:<type> --bead <id>
  ```

Either way every specialist boundary rule holds: exactly one already-claimed
Bead, no `openspec/` writes, no claim/close/commit, and plan-relevant findings
are reported back to the Lead Agent as discoveries.

## Skills

Codex auto-loads agent skills, and — verified against codex-cli 0.148.0 — it
scans **`.agents/skills/**/SKILL.md` from the working directory up to the repo
root** (as well as `.codex/skills/`, `$CODEX_HOME/skills/`, `/etc/codex/skills`,
and its bundled system skills).

Nogging already ships its skills under `.agents/skills/` — the same directory
Claude Code reads — so **nothing extra is installed for Codex and no
`.codex/skills/` mirror is needed**. The Nogging skills are available in a
Codex session exactly as in Claude Code, discovered automatically or invoked by
name (`$nogging-planning`). Nogging no longer ships OpenSpec's workflow skills or
the `beads` skill: `openspec init` or `bd setup codex` installs them, and
`bd prime` already gives every session the Beads context.

## The Codex orchestrator

The always-on Orchestration Agent can run on Codex instead of Claude, natively or wrapped by
Happier so you can open it from the Happier app. It reads the same persona
(`.nogging/launch-prompts/orchestrator.md`) and the Codex entry point
`.codex/prompts/orchestrate.md`, and starts from the profile `.nogging/launch-profiles/orchestrator.codex.toml`.
Nothing here is automatic: a package install or update never selects it and starts no service.

```bash
scripts/nogg orchestrator start --agent codex --control native    # or --control happier
scripts/nogg orchestrator status                                  # selection, trust, authority, IDs, readiness, resume
scripts/nogg orchestrator status --json                           # the same, versioned (schemas/orchestrator-status/v1)
scripts/nogg orchestrator stop                                    # keeps every checkpoint
```

### Trust setup

Codex starts unattended only when it already trusts this repository **exactly**. `orchestrator
status` prints the preflight result (`trusted`, `untrusted`, `ancestor-only`, `missing` or
`unknown`) and `orchestrator start` refuses anything but `trusted`. Prepare it yourself, once, in
the same Codex configuration the service will read (`$CODEX_HOME/config.toml`, `~/.codex` by
default):

1. Open Codex interactively in the repository root and accept its trust prompt, or add a
   `[projects."<absolute repository path>"]` table with `trust_level = "trusted"` for exactly that
   path. A trusted parent directory is not enough (`ancestor-only`), and Nogging never writes the
   entry for you.
2. Review the hook handlers the repository loads (`.codex/hooks.json`, and `$CODEX_HOME/hooks.json`
   if any) and trust each, because a handler Codex has not trusted refuses the start too.
3. Sign Codex in (`codex login`); for `--control happier` also install Happier and sign it in.
   Nogging never logs in for you and never reads a token.
4. Run `scripts/nogg orchestrator status` and confirm `trust: trusted` and `prerequisites: met`.

### Authority and a denied action

The Codex orchestrator has host execution, no approvals and network, and keeps **every loaded
execpolicy rule**: it is labelled `HOST-ACCESS (command floor retained)` in `session list`,
`doctor` and `status`, only when its launch verified the rules, and never `FULL-ACCESS`. When the
floor denies an action, the orchestrator does not look for another way around it: it reports the
denied command to the operator and waits. Widening the floor is your decision, made by editing
`.codex/rules/`, not the agent's.

### Recovery

`status` says whether **exact resume is verified** for the selection. It is for Codex/native: after
a crash, restart or reboot the service resumes the exact thread its checkpoint names, never the
newest rollout of the directory. For **Codex/happier it is not yet**: an established
Codex/happier conversation cannot be resumed, and the service refuses to start over it rather than
guess. What to do instead: `scripts/nogg orchestrator stop` (it confirms the owned process and the
owned remote session are gone), then either select a verified runtime (`orchestrator start --agent
claude`, or `--agent codex --control native`) or deliberately start Codex/happier afresh. The old
conversation remains in Codex's own store and in Happier. See
[failure-recovery.md](failure-recovery.md) *Orchestrator runtime recovery*.

## Known limitations

- **No per-tool write hook.** Claude Code has a `PreToolUse` hook that rejects
  `Edit`/`Write` under `openspec/`. Codex has no equivalent. For Codex the
  OpenSpec write boundary is held by:
  1. the **filesystem write guard** — the
     `.nogging/locks/openspec.readonly` sentinel that `plan-begin`/`plan-end`
     toggle;
  2. the **execpolicy floor** (`.codex/rules/nogging.rules`);
  3. the **commit hooks** (`pre-commit` refuses an `openspec/` change from a
     non-planning writer; `commit-msg` requires the Beads ID token).
- **Repo-scoped custom prompts** — see *How the commands map* above.
- **Codex CI job** — there is none, and none is needed: the mechanical CI
  subset (`invariants`, `acceptance`) is already agent-neutral.

## Agent notes

The per-runtime notes that `AGENTS.md` points here for.

- **Write boundary.** Codex has no per-tool hook. `openspec/` stays read-only
  through the filesystem write guard (the `.nogging/locks/openspec.readonly`
  sentinel + the commit hooks); `plan-begin` / `plan-end` toggle it. The
  command floor is `.codex/rules/nogging.rules` (execpolicy `prefix_rule`
  lines), loaded once the project's `.codex/` layer is trusted.
- **Specialists.** Codex has no in-process subagent mechanism. A specialist run
  is a **separate supervised session**:
  `scripts/nogg session launch --agent codex --role specialist:<type>
  --bead <id>`, under every specialist boundary rule of `AGENTS.md`. The six
  `.claude/agents/*.md` are Claude-Code-only and are not ported to Codex; there
  is no MCP bridge. Where a separate session is overkill, the Lead Agent does
  the work inline under the same constraints.
- **Operator entry points.** `.codex/prompts/{plan,discovery-review,sync-now}.md`
  (same persona and steps as the Claude commands). On a Codex build that reads
  custom prompts only from `~/.codex/prompts/`, symlink or copy them there, or
  run the `scripts/nogg` steps directly. Codex auto-loads the repo's
  `.agents/skills/**/SKILL.md`, so the OpenSpec skills are available as-is.
- **Long commands.** Give `exec_command` a `yield_time_ms` that covers the
  run. If it still returns before the command ends, wait with one
  `write_stdin` call with empty input and a yield of several minutes — never
  a loop of one-second polls. Every poll re-sends the whole context: in one
  consumer project half of all Codex tool calls were such polls.

## See also

- `AGENTS.md` — the canonical, tool-neutral instruction file (its *Tool notes*
  section has the Claude-vs-Codex summary).
- [Operating model](operating-model.md) — roles, the delegation model, session supervision.
- [Installation guide](https://jome92.github.io/nogging/installation/) — the installer and what it writes.
- [Using Nogging with Claude Code](https://jome92.github.io/nogging/using-with-claude-code/) — the same
  loop from the default agent.
