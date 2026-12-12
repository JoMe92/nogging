# Using Nogging with Pi

Nogging is tool-neutral. `AGENTS.md` is the canonical instruction file for
every agent runtime, and the mechanical bridge (`scripts/nogg`) is the same
whichever agent runs it. This page is for users who run the Nogging loop from
**Pi** (`https://pi.dev/`, package `@earendil-works/pi-coding-agent`) instead
of Claude Code or Codex, and covers what is specific to that setup.

Everything verified below was checked against the installed
`@earendil-works/pi-coding-agent@1.4.0` package (its source, shipped docs and
type definitions), not just pi.dev's docs. Pi moves fast; where a detail is
version-dependent it is called out so you can re-check.

## Prerequisites

In addition to the usual target-repo prerequisites (`bd`/Beads, `python3`,
`git`, and a reachable Dolt for sync):

- **The `pi` CLI on `PATH`.** `scripts/nogg doctor` reports it as
  `NOTE  pi available` / `NOTE  pi not installed; only needed for the Pi agent
  path` — its absence never fails `doctor`, because a Claude/Codex-only repo
  is perfectly valid.
- **Node.js ≥ 22.19.0 to *run* `pi` itself.** This is separate from — and
  newer than — the `Node.js ≥ 18` the Nogging installer needs; a host can
  satisfy the installer's requirement while still being too old to run `pi`.
  `pi` fails immediately on an older Node with a `SyntaxError` (a built-in
  module export it needs, `node:fs`'s `globSync`, only exists from Node
  22.19+). If the system Node is too old, install a separate, newer Node for
  `pi` alone (a portable per-user install works fine; it does not need to be
  the system Node).
- **A configured model provider.** `pi` needs a provider/API key configured
  (`pi auth …`) before a non-interactive launch can do any real work — with
  none configured, `session launch --agent pi` starts the process but it fails
  immediately with "No API key found for the selected model". This is a
  provider/auth concern, not something Nogging manages.
- **Supervised guard activation requires no standing trust change.** The wrapper
  passes the absolute guard path through `--extension` and uses run-scoped
  `--approve` for project resources. It refuses to start if the guard is missing.
  It does not modify Pi's trust store. Standalone Pi requires run approval or an
  existing project trust decision to discover local resources. `doctor` names
  the guard and the shared state locations.

## What the installer places under `.pi/`

`npx github:JoMe92/nogging#<tag> init` (or `update`) ships three directories,
copied verbatim on every `init`/`update`:

| Path | Behaviour |
| --- | --- |
| `.pi/prompts/{plan,discovery-review,sync-now}.md` | The **workflow prompts** — Pi reads `.pi/prompts/*.md` directly from the repository (confirmed from source: `resource-loader.js` resolves `<repo>/.pi/prompts` literally), so — unlike Codex — **no symlink helper is needed**. |
| `.pi/extensions/nogging-guard.ts` | The **guard extension**: Pi's project-local floor, since Pi ships no native sandbox or execution-policy mechanism of its own. See *The guard extension* below. |
| `.pi/extensions/nogging-lifecycle.ts` | The **lifecycle extension**: reports a supervised session's turns so `session watch` and `session send` can tell `working` from `idle`. See *The lifecycle extension* below. |
| `.pi/extensions/nogging-context.ts` | The **context extension**: primes the session with `bd prime` and gives it the `.claude/rules/` path rules, as Claude's SessionStart hook and rules do. See *Session context* below. |
| `.pi/nogging/` | The **optional extensions** home: a README of conventions, shared helpers under `lib/`, and one directory per extension under `extensions/` (today `glm-usage`). Pi never discovers it, so nothing in it loads until you enable it; see [Pi extensions](pi-extensions.md). `init` writes it and enables nothing, and `update` refreshes it and keeps your `pi_extensions` value. |

A user's own `.pi/settings.json` or other `.pi/*` content is never touched.

### Launch authority levels

`scripts/nogg session launch --agent pi` resolves `restricted`
(default) / `trusted` (`--full-access`) against
`.nogging/launch-profiles/{restricted,trusted}.pi.toml`. Unlike Claude and
Codex, **the two levels are not a sandbox split** — Pi has none to split:

| Level | Selected by | Guard extension | Network / filesystem sandbox | Launch prompt |
| --- | --- | --- | --- | --- |
| **restricted** | default | active | **none** | default (no autonomous claim) |
| **trusted** | `--full-access` | active (never disabled) | **none** | autonomous |

**Tiers under routing.** Pi has no model-selection table entries, so
`--tier` is accepted for Pi only on a launch routed or pinned to a Pi entry in
the [agent routing file](https://github.com/JoMe92/nogging/blob/develop/docs/configuration.md#agent_routing_file). The tier is
recorded as `selection_tier` with a null effort, and the model comes from that
entry, the `.pi.toml` `provider`/`model` pair or Pi's own default. A `--tier`
without such an entry refuses and names routing. See
[Model selection](model-selection.md#routing-and-the-tier).

Both `.pi.toml` files may optionally name a `provider`/`model` pair to forward
to `pi --provider`/`pi --model`; neither key is required. **Read this
honestly:** for `claude` and `codex`, `restricted` denies outbound network and
enforces a filesystem/approval sandbox. For `pi`, `restricted` enforces only
the command floor and the `openspec/` write boundary — there is no network or
filesystem isolation at either level, because Pi's own built-in tools run
shell commands and file writes with the full permissions of the `pi` process,
and nothing in this bridge can restrict that further short of an external
container (a genuine option, but a new infra dependency this repo does not
otherwise need — left to the operator, not managed by Nogging). Treat a Pi
session's `restricted` level as weaker than the same word for Claude or
Codex.

## Enabling optional extensions — `pi_extensions`

The extensions under `.pi/nogging/extensions/` load only when you enable them.
List their names in `.nogging/config.json`:

```json
{ "pi_extensions": ["glm-usage"] }
```

Every `session launch --agent pi` then passes
`--extension <working directory>/.pi/nogging/extensions/<name>/index.ts` to Pi
after the guard (and the lifecycle extension), in the order you listed, resolved
from the session's working directory like the guard. They load beside the guard
and cannot replace or disable it. The session record stores
`pi_extensions`, and the launch output prints `pi-extensions=<names>`. A value
that is not an array of unique kebab-case names, or a name without an
`index.ts`, refuses the launch before any side effect, and `validate` and
`doctor` report it as a FAIL; run `nogg update` to restore a missing extension,
or remove the name. An empty or absent list launches exactly as before, and
other agents ignore the key. To load an extension in a Pi you start yourself,
use `nogg pi-ext install <name>` instead. The extension itself, its footer and
its conventions are described in [Pi extensions](pi-extensions.md).

## The lifecycle extension — `.pi/extensions/nogging-lifecycle.ts`

Pi has no hook file, so a supervised session reports its own lifecycle through
an extension that `session launch` loads beside the guard, with `--extension`.
It lives in `.pi/extensions/`, not under `.pi/nogging/`, because it must load in
every supervised session. It maps Pi's events onto `scripts/nogg session emit`:

| Pi event | Reported as | State in `watch` |
| --- | --- | --- |
| `agent_start` | `turn_start` | `working` |
| `agent_settled` | `turn_end`, with the last assistant message as the excerpt | `idle` |
| `agent_before_settle` with `outcome: "error"` | `turn_error` | `limit` for a rate limit, else `idle` |
| `agent_before_settle` with gaps, in an autonomous Lead | `guard_continue`, and one more model request | `working` |
| `ui_prompt_start` | `needs_input` | `needs_input` |
| `ui_prompt_end` | `turn_start` during a run, else `turn_end` | `working` or `idle` |
| `session_shutdown` (quit) | `session_end` | `ended` |

That second `agent_before_settle` row is the stop guard: it asks `session
completion-check` and, on gaps, appends the fixed message and continues the run.
It continues at most once per user input, kept in the extension's memory, and any
failure of the check, including a stuck child, lets the run settle.

`agent_end` is never used as completion: a retry, recovery, compaction or queued
message can start another run after it, so only `agent_settled` means finished.
The extension does nothing unless `NOGG_SESSION_NAME` is set, so standalone Pi is
unaffected. It uses only Node built-ins, runs each `session emit` as a
serialized child that cannot hold Pi open and is given 20 seconds (a cold
`scripts/nogg` start takes about 1.3 s idle and 3.5 s under load), never retries
a killed call so no event is recorded twice, and swallows its own errors.
A missing file only warns at launch: observability never blocks a session, and
`watch` then falls back to herdr's status or the pane (`unknown` when neither
exists). On herdr, `agent_status` joins the evidence, so a Pi session is
classified on tmux and herdr alike.

## Session context — `.pi/extensions/nogging-context.ts`

A Pi session starts with the project context a Claude or Codex session gets.
`session launch` loads the context extension after the lifecycle extension, and
standalone Pi discovers it in a trusted project. It does three things:

- **Beads priming.** In a Beads workspace it runs `bd prime` when a session
  starts (also on resume, `/reload`, `/new` and `/fork`) and again after each
  compaction, bounded to 10 seconds and 32 KiB of output. The output reaches
  the model as one hidden custom message at the start of the next run, or within
  the current run when the compaction happened inside it. Every request carries
  only the newest copy, so priming again replaces the old message instead of
  stacking. A failing, slow or missing `bd` adds nothing and never holds the
  session up longer than the bound.
- **Rules for every path.** A `.claude/rules/*.md` without `paths:` frontmatter
  is given together with the Beads priming.
- **Path rules.** A rule with `paths:` globs (for example `openspec/**`) is
  appended to the result of the first `read`, `edit` or `write` whose path,
  taken from the checkout root, matches; once per session, and once more after
  each compaction. A call the guard blocks has no result, so the rule waits for
  the next matching call.

It is inert in a Pi started by a Claude or Codex session (`NOGG_SESSION_AGENT`
set to another runtime) and in a specialist child. It keeps no process-global
"already loaded" marker, starts nothing before `session_start` and stops a
running `bd prime` in `session_shutdown`, so after `/reload` exactly one priming
is active. A missing file only warns at launch: the session then runs unprimed.

## Skills

Pi discovers the skills the installer ships under `.agents/skills/` (and
`.pi/skills/`), from the working directory up to the repository root, but only
in a trusted project. A supervised launch passes `--approve`, which counts as
trust for that run; a Pi you start yourself needs `/trust` once. Pi lists each
skill's name and description to the model and loads the full `SKILL.md` when a
task fits; `/skill:<name>` loads one on demand. `.claude/skills/` is not
discovered by Pi. Pi skips a `SKILL.md` without a description or with an invalid
name, so `scripts/pi-context.test.sh` checks every shipped skill's frontmatter.

## The guard extension — `.pi/extensions/nogging-guard.ts`

Pi extensions can intercept the `tool_call` event before a tool runs — the
direct analogue of Claude's `PreToolUse` hook, and the mechanism this bridge
uses since Pi has no execpolicy-style file. `nogging-guard.ts`:

- denies a shell command (`toolName === "bash"`) matching the Nogging
  command floor: `sudo`, `rm -rf`/`rm -fr`, `dd`, `mkfs` and its variants,
  `shutdown`, `reboot`, `systemctl`, `chown`, `curl`, `wget`,
  `git push --force`/`-f`/`--force-with-lease`, `git reset --hard`,
  `git clean -f*`, `git filter-branch`;
- denies a write or edit (`toolName === "write"`/`"edit"`) under `openspec/`
  unless the role is exactly `planning`, the main checkout has a fresh valid
  planning lock, and neither canonical nor legacy local closed sentinel exists.
  Missing, malformed, unreadable or unsupported state denies authorization.
  The canonical config supplies `planning_lock_ttl_seconds` (default 7200).
  Execution roles stay read-only even while another planning session is open.
  Paths are normalized from the checkout root, including nested cwd, `..`,
  absolute paths and existing symlinks. Standalone Pi defaults to execution;
  an explicitly authorized manual planning process needs
  `NOGG_SESSION_ROLE=planning` in addition to `plan-begin`.

It is active at **both** authority levels, always — nothing this bridge
passes to `pi` suppresses or bypasses it, and `trusted` only changes the
launch prompt, never the guard. The matching logic
(`matchesFloor`, `isUnderOpenspec`, `openspecBoundaryOpen`) is exercised
directly, without a live `pi` process, by `scripts/pi-guard.test.sh`.

## How the commands map

| Nogging command | Claude Code | Codex | Pi |
| --- | --- | --- | --- |
| `/plan` | `.claude/commands/plan.md` | `.codex/prompts/plan.md` | `.pi/prompts/plan.md` |
| `/discovery-review` | `.claude/commands/discovery-review.md` | `.codex/prompts/discovery-review.md` | `.pi/prompts/discovery-review.md` |
| `/sync-now` | `.claude/commands/sync-now.md` | `.codex/prompts/sync-now.md` | `.pi/prompts/sync-now.md` |

The persona and step text are identical across all three; only the invocation
surface and, in `plan.md`, the description of how the `openspec/` write
boundary is actually enforced (the guard extension for Pi, versus a
`PreToolUse` hook for Claude or the filesystem write guard for Codex) differ.
Each is a thin wrapper over `scripts/nogg` — the mechanical steps
(`plan-begin` → discovery review → author → `validate` → commit as the
`planning` writer → `materialize` → wire dependencies → integrate →
`plan-end` from the planning worktree → `worktree cleanup` from the surviving
canonical checkout; `discoveries` /
`--ack`; `sync --now`) are agent-neutral. `plan-end` always precedes worktree
retirement: run it from the planning worktree, then retire the worktree with
`worktree cleanup <record>` from the surviving canonical checkout. If cleanup
refuses, hand off with `./scripts/nogg session stop <name>`, then `./scripts/nogg worktree cleanup <record>` from the canonical checkout.

## Resuming a Pi session exactly

Every supervised Pi session runs under a session ID Nogging chose, so it can be
reopened later and only that one:

- **Cold launch.** `session launch --agent pi` generates a UUID, starts Pi with
  `--session-id <uuid>` and records it as `pi_session_id`, with the requested
  provider and model. It needs Pi 1.4.0 or newer: when `pi --help` does not list
  `--session-id`, the launch is refused before anything exists. Once the session
  reports ready, its readiness marker names the session file, recorded as
  `pi_session_file` before the first input reaches it.
- **Resume.** `session launch --agent pi --resume <uuid>` reopens that session
  in a new supervised session:

  ```bash
  scripts/nogg session launch --role lead --bead <id> --agent pi --full-access \
    --resume <pi_session_id>
  ```

  It starts Pi with the same authority, extensions and appended prompt as a cold
  launch, restores the recorded provider and model (`--model` still wins), and
  sends no message; kick the session off afterwards. `--kickoff` and
  `--continue` are refused: nothing is ever chosen by recency.
- **What a resume proves first.** The file is the recorded `pi_session_file`,
  else the one file named for the ID under Pi's own session root: the recorded
  `--session-dir`, `PI_CODING_AGENT_SESSION_DIR`, the project
  `.pi/settings.json` `sessionDir` (relative to the working directory), the
  global one, then `~/.pi/agent/sessions/--<cwd>--/`. Its header must name this
  ID and this working directory. A resume is refused, before any record,
  worktree or backend session exists, when there is no file or an empty one
  (Pi writes the file only after the first message: launch such a session
  cold), two files, another working directory or worktree, a fork Nogging did
  not launch, or another owner: an active session record with the ID, a live
  readiness marker of another Pi process, or a herdr pane whose agent state
  reports it. Stop the owner first.
- **After the resume.** Before any kickoff, send or nudge, the new session's
  readiness marker must name the recorded session (and file). A resumed session
  that opened another one is stopped and reported; one that has not reported yet
  gets nothing until it does.

## Resuming a run after a tool switch

Switching to or from Pi mid-run is a supported interruption, exactly like
switching between Claude Code and Codex. The durable state — `git`, `bd` /
Dolt, `openspec/`, `.nogging/state/` — is not tool-specific. So on the next
start, before touching `bd ready`, a resumed or switched session runs
`./scripts/nogg recover` and resolves what it reports with the
[`failure-recovery.md`](failure-recovery.md) § "Resuming an interrupted run"
playbook — exactly as `AGENTS.md` § "Resuming a run" describes. The protocol
is tool-neutral; nothing about it is Pi-specific.

## Specialists

Pi has **no in-process subagent mechanism** — there is no Pi equivalent of
Claude Code's Task tool, and the six `.claude/agents/*.md` specialists are not
ported. A Pi Lead Agent therefore either:

- does the isolated implementation or review slice **inline**, under the same
  specialist constraints; or
- when the operator wants a separate observable process, starts one with:

  ```bash
  scripts/nogg session launch --agent pi \
    --role specialist:<type> --bead <id>
  ```

Either way every specialist boundary rule holds: exactly one already-claimed
Bead, no `openspec/` writes, no claim/close/commit, and plan-relevant findings
are reported back to the Lead Agent as discoveries.

## Known limitations

- **herdr backend.** Pi can run with `--backend herdr`. It passed a live run
  on 2026-10-27: launch on herdr, kickoff, a complete Bead with PR, and log
  capture — including reading logs split by rotation (#304).
- **No native sandbox, at either authority level.** See *Launch authority
  levels* above — this is the load-bearing limitation of running Nogging
  under Pi and is stated here plainly rather than assumed away: `restricted`
  for Pi is floor-only, not network- or filesystem-isolated.
- **No Pi CI job** — there is none, and none is needed: the mechanical CI
  subset (`invariants`, `acceptance`) is already agent-neutral.

## Agent notes

The per-runtime notes that `AGENTS.md` points here for.

- **Write boundary.** Pi has no per-tool hook and no execution-policy file.
  `openspec/` writes are blocked by the project-local guard extension
  (`.pi/extensions/nogging-guard.ts`), which intercepts the `tool_call`
  event and rejects a write/edit under `openspec/` unless the
  `.nogging/locks/openspec.readonly` sentinel is absent (a planning session
  is active); `plan-begin` / `plan-end` toggle it. The same extension
  enforces the Nogging command floor on the shell tool. A second extension,
  `.pi/extensions/nogging-lifecycle.ts`, loaded beside it in every supervised
  session, reports `agent_start`, `agent_settled`, prompts and shutdown through
  `session emit` (never `agent_end`), so `session watch` classifies Pi; it is
  inert outside a supervised session and a missing file only warns. Pi's `restricted`
  authority level is **floor-only**: unlike Claude and Codex, there is no
  network or filesystem sandbox at either authority level — the guard
  extension and the `openspec/` write boundary are the only enforcement.
- **Specialists.** Pi has no in-process subagent mechanism. A specialist run
  is a **separate supervised session**:
  `scripts/nogg session launch --agent pi --role specialist:<type>
  --bead <id>`, under every specialist boundary rule of `AGENTS.md`. The six
  `.claude/agents/*.md` are Claude-Code-only and are not ported to Pi. Where a
  separate session is overkill, the Lead Agent does the work inline under the
  same constraints.
- **Optional extensions.** Opt-in features such as the `glm-usage` quota footer
  live under `.pi/nogging/`; see [Pi extensions](pi-extensions.md).
- **Operator entry points.** `.pi/prompts/{plan,discovery-review,sync-now}.md`
  (same persona and steps as the Claude commands and Codex prompts). Pi reads
  `.pi/prompts/` directly from the repository — no symlink helper is needed
  (unlike Codex, which needs `codex-prompts-link` because it only reads
  custom prompts from `~/.codex/prompts/`).
- **Long commands.** Run a suite or build in one shell call that waits for it
  to finish, with a timeout that covers the run; do not re-check a running
  command.

## See also

- [Pi extensions](pi-extensions.md) — the optional extensions home and the `glm-usage` quota footer.
- `AGENTS.md` — the canonical, tool-neutral instruction file (its *Tool notes*
  section has the Claude-vs-Codex-vs-Pi summary).
- [Operating model](operating-model.md) — roles, the delegation model, session supervision.
- [Installation guide](https://jome92.github.io/nogging/installation/) — the installer and what it writes.
- [Using Nogging with Claude Code](https://jome92.github.io/nogging/using-with-claude-code/) — the same
  loop from the default agent.
