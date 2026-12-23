# Agent capabilities by runtime

Nogging runs the same workflow in four agent runtimes: Claude Code, Codex, Pi and
Antigravity. They do not offer the same mechanisms, so the same rule is enforced
in different ways, and a few capabilities exist only in some of them. This page
shows, per capability, what each runtime does and **what enforces it**: a hook,
a sandbox, a guard extension, a launch flag, a permission rule, or nothing.

Read it with two terms in mind:

- **Guard** is a hook or extension that sees an agent's tool call and can refuse
  it. A guard is a rule on the runtime's own tools, not an operating-system
  boundary: a script the agent writes and runs through another interpreter is
  not seen by it.
- **OS isolation** is a sandbox the operating system enforces for every process
  of the session, such as a filesystem or network sandbox. Only Codex has one.

For the authority levels themselves (`restricted`, `trusted`, `--full-access`)
see the [security and threat model](security-model.md). For setup, see the guide
for each runtime: [Claude Code](https://jome92.github.io/nogging/using-with-claude-code/),
[Codex](using-with-codex.md), [Pi](using-with-pi.md) and
[Antigravity](using-with-antigravity.md). To see the answers for one launch
profile on your host, run:

```bash
./scripts/nogg session capabilities --agent pi --profile restricted
./scripts/nogg session capabilities --agent codex --profile trusted --json
./scripts/nogg api capabilities      # every agent under the default profile, for the Console
```

Nogging derives every answer of that command from what `session launch` resolves for that agent
and profile; nothing is kept by hand. The command line, the Orchestration Agent and the
[Console](console.md#agents) read the same answer, described under
[Per-launch answers](#per-launch-answers).

## Authority and isolation

| Capability | Claude Code | Codex | Pi | Antigravity |
| --- | --- | --- | --- | --- |
| `openspec/` write boundary | Yes: `PreToolUse` hook, a per-session `Edit`/`Write` deny, the mount fence | Yes: the filesystem write guard, the mount fence, the `pre-commit` hook | Yes: guard extension on `write` and `edit`, the mount fence | Yes: `agy-guard` `PreToolUse` hook |
| Command floor (`rm -rf`, `sudo`, `dd`, `mkfs`, …) | Yes: permission deny rules (a fork bomb is not expressible) | Yes: execpolicy rules in `.codex/rules/nogging.rules` | Yes: guard extension on the shell tool | Yes: `agy-guard` hook |
| Restricted: no push, pull request or remote Beads/Dolt sync | Yes: permission deny rules of the `restricted` profile | Yes: the sandbox has no network | Yes: guard extension denies the same commands as Claude's profile | Prompt and review only; `gh` and `git push` are not denied |
| Read-only launch (`--read-only`) | Yes: plan permission mode | Yes: read-only sandbox | Yes: launch flag `--tools read,grep,find,ls` plus a guard deny | Tool restriction (plan mode), no isolation |
| Restricted scheduled-loop run | Yes: loop deny rules | Yes: no command tools, read-only sandbox | Yes: as read-only, MCP off | Restricted level only; nothing loop-specific |
| MCP servers in restricted sessions | The operator's servers load; Nogging uses none | A restricted loop refuses an enabled server | Off: launch flag `--no-mcp`; the guard refuses MCP tools | Not managed by Nogging |
| Only Nogging's listed extensions load | Not applicable (hooks come from settings files) | Not applicable | Yes: launch flag `--no-extensions` and one `--extension` per listed file, from a read-only launch snapshot | Not applicable |
| **OS isolation (filesystem, network)** | **None** beyond the mount fence | **Yes**: per-command sandbox, network off when restricted | **None, under every profile, by decision; none is planned** | **None validated**; a sandbox request refuses the launch |

Restricted Pi reaches Claude's restricted level (the floor, the `openspec/`
boundary, the mount fence and the restricted denies), not Codex's. That Pi has
no OS isolation is a decision, not a pending item. An operator who needs OS
isolation uses Codex's `restricted` level, or runs the whole host inside a VM or
container of their own.

## Project context

| Capability | Claude Code | Codex | Pi | Antigravity |
| --- | --- | --- | --- | --- |
| Instruction file | `AGENTS.md` (2.1.277 and later; no `CLAUDE.md`) | `AGENTS.md` | `AGENTS.md` | `AGENTS.md` |
| Beads priming at start and after compaction | Yes: `SessionStart` hook runs `bd prime` | Yes: `.codex/hooks.json` runs Beads' Codex hook | Yes: context extension runs `bd prime` | No |
| Path rules (`.claude/rules/*.md`) | Yes: Claude Code loads them | No | Yes: context extension adds a rule to the first matching tool result | No |
| Skills | `.claude/skills/`, loaded by Claude Code | `.agents/skills/`, discovered by Codex | `.agents/skills/`, discovered by Pi in a trusted project | `.agents/skills/` workflow skills |
| Operator commands | `.claude/commands/` | `.codex/prompts/`, linked with `codex-prompts-link` | `.pi/prompts/`, read from the repository | `.agents/skills/nogging-*` |

## Supervision

| Capability | Claude Code | Codex | Pi | Antigravity |
| --- | --- | --- | --- | --- |
| Turn state for `session watch` | Settings hooks and the pane | The session's rollout file and the pane | Lifecycle extension events, or herdr status | `Stop` hook events and the pane |
| Stop guard (continue a Lead that stops with work left) | `Stop` hook | Opt-in user-level `Stop` hook | Lifecycle extension | No |
| Kickoff, `send` and `nudge` confirmed | Typed into the pane, checked against the composer | `codex queue`, confirmed in the transcript | The session's private inbox, acknowledged by the lifecycle extension | Waits for readiness, delivered once |
| Exact resume | `--resume` of the recorded session | `codex resume` of the recorded thread | Pi's recorded session ID; never the latest session | The recorded conversation ID |
| `session signal` | Yes | Yes, also in the restricted sandbox | Yes | Yes |

## Delegation and roles

| Capability | Claude Code | Codex | Pi | Antigravity |
| --- | --- | --- | --- | --- |
| In-process specialists | Yes: the Task tool over `.claude/agents/` | No; inline, or a separate session | Yes: the `specialist` tool runs bounded child Pi processes; the guard keeps them out of commits and Beads changes | No; a separate session |
| Specialist as a separate session | Not needed | `session launch --role specialist:<type>` | `session launch --role specialist:<type>`, with the roster text | `session launch --role specialist:<type>` |
| Planning session | Yes | Yes, with an explicit profile | Yes | Yes, with an explicit profile |
| Orchestration Agent | Yes, the only runtime today | No | No | No |

## Models and usage

| Capability | Claude Code | Codex | Pi | Antigravity |
| --- | --- | --- | --- | --- |
| **Providers a session can reach** | Anthropic (Claude models) | OpenAI (GPT models) | Any provider Pi supports: Z.ai GLM by default, Anthropic and OpenAI Codex rows shipped, others through project rows; a launch takes the first provider whose credential is ready | The model groups of the Antigravity account (Gemini, Claude, GPT-OSS) |
| Tier, model and effort | Table, `--effort`, `tier_overrides`, routing | The same; effort is the reasoning effort | The same; effort is Pi's thinking level | Table model; the effort is part of the model name |
| Token accounting | The session transcript | The session rollout | The session's own Pi session file | The conversation database |
| Quota and the launch gate | Statusline cache | Rollout rate limits | Z.ai quota only; other providers are unknown | `/usage` of the model group |

## Web access

| Capability | Claude Code | Codex | Pi | Antigravity |
| --- | --- | --- | --- | --- |
| Fetch a web page | `WebFetch`; denied when restricted | Not wired | Opt-in `web_fetch` tool in trusted sessions, refusing private and loopback addresses | `read_url_content`; restricted asks for approval |
| Web search | `WebSearch` | Not wired | No | `search_web`; restricted asks for approval |

## Checking a host

`./scripts/nogg doctor` reports each runtime's prerequisites and never fails
because an optional runtime is absent. For Pi it also prints a NOTE when Pi is
older than 1.4.0 or its Node older than 22.19.0, when a Nogging Pi extension is
missing, when the project has no Pi trust decision (`/trust` in Pi; supervised
sessions use `--approve` for their own run), for the personal extensions and
packages that supervised sessions skip, and for a provider credential that is
not ready. See [compatibility](compatibility.md) for the validated versions.

## Per-launch answers

What a supervised Lead of each runtime may do, which control enforces each answer, and where
an operating-system (OS) isolation boundary exists.

### The answers

| Answer | Meaning |
| --- | --- |
| `launch_child_sessions` | The Lead can start a supervised child session (a reviewer or specialist). |
| `reach_dolt` | The Lead can read and write the Beads database. |
| `push` | The Lead can push its branch. |
| `open_pull_request` | The Lead can open a pull request; never `yes` when it cannot push. |
| `rebase_without_operator` | The Lead can rebase its worktree onto `develop` without an operator. |
| `in_process_specialists` | The Lead can run the specialists inside its own process. |
| `isolation` | An OS boundary limits the agent process. |

Each answer is `yes`, `no` or `unknown`. `unknown` means it cannot be established on this host,
and a caller treats it as no.

### What enforces an answer

Every answer names its control in `enforced_by`:

| Control | What it is |
| --- | --- |
| `profile` | A runtime permission file: Claude Code's permission profile, or the profile Codex starts with when it has no sandbox. |
| `sandbox` | An OS boundary the runtime applies: Codex's workspace-write or read-only sandbox. |
| `guard` | A same-user extension or hook, such as Pi's guard extension. |
| `launch` | A flag the launcher passes or a refusal it makes, such as the `openspec/` fence. |
| `none` | Nothing enforces it. |

A guard and a profile are not OS boundaries: they decide what the agent's own tools may do, as
the same user. A script the agent writes and runs through another interpreter is not always seen.

### The JSON contract

`session capabilities --json` prints `schema_version: 2`. It keeps every key of the first
version (`agent`, `profile`, `capabilities` with `answer` and `reason` per answer, and for Pi
`os_isolation`) and adds:

- `enforced_by` on every answer, from the table above;
- the `isolation` answer, whose `limited_by` lists what limits the session instead of, or beside,
  an OS boundary;
- `effective_authority`: the profile label, `read_only`, `command_floor` (`on`, or `lifted` only
  for the Orchestration Agent), `openspec_fence` (`on` or `off`) and, for Pi, the guard's
  `authority` (`restricted` or `trusted`). For a profile a Lead cannot launch under at all,
  it adds `launch: refused` and the `refusal`, and every answer is `no`, enforced by `launch`.
  That is a Codex profile with host access (`sandbox = "danger-full-access"`, or the
  orchestrator's `orchestrator.codex.toml`): only `--role orchestrator` receives it, and a
  lead, planning or specialist launch under it is refused before any side effect.

Antigravity's answers are not derived and read `unknown`. The Console's form of the answer is
described in [console-api](console-api.md#capabilities).

### Isolation is reported, never enforced

Claude Code and Pi run **without OS isolation under every profile**. This is a decision, not a
pending item: no filesystem or network sandbox is built or planned for either, and `isolation`
reads `no`, enforced by `none`. Only Codex with its workspace-write or read-only sandbox reads
`yes`.

What limits a Claude Code or Pi session instead:

- **Claude Code:** the permission profile with its deny list and the fixed command floor.
- **Pi:** the guard extension, which enforces the command floor, the `openspec/` boundary and the
  restricted denies on Pi's own tools.
- **Both:** the `openspec/` fence and the mount boundary the launch wrapper enters, and
  visibility: every supervised session has a record, a log and a place in the Console.

Nogging has no setting that refuses a launch because its isolation answer is not `yes`; the
answer is shown so nobody assumes a boundary that is not there. An operator who needs OS
isolation routes the role to Codex's `restricted` level (the routing file named by the
`agent_routing_file` key of `.nogging/config.json`), or runs the whole host inside a VM or
container of their own.

See also the [security and threat model](security-model.md#vendor-specific-limits) and
[Pi as the primary runtime](pi-primary.md).
