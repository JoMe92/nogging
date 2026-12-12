# Agent capabilities

What a supervised Lead of each runtime may do, which control enforces each answer, and where
an operating-system (OS) isolation boundary exists. Nogging derives every answer from what
`session launch` resolves for that agent and profile; nothing is kept by hand. The command line,
the Orchestration Agent and the [Console](console.md#agents) read the same answer.

```bash
./scripts/nogg session capabilities --agent pi --profile restricted
./scripts/nogg session capabilities --agent codex --profile trusted --json
./scripts/nogg api capabilities      # every agent under the default profile, for the Console
```

## The answers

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

## What enforces an answer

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

## The JSON contract

`session capabilities --json` prints `schema_version: 2`. It keeps every key of the first
version (`agent`, `profile`, `capabilities` with `answer` and `reason` per answer, and for Pi
`os_isolation`) and adds:

- `enforced_by` on every answer, from the table above;
- the `isolation` answer, whose `limited_by` lists what limits the session instead of, or beside,
  an OS boundary;
- `effective_authority`: the profile label, `read_only`, `command_floor` (`on`, or `lifted` only
  for the Orchestration Agent), `openspec_fence` (`on` or `off`) and, for Pi, the guard's
  `authority` (`restricted` or `trusted`).

Antigravity's answers are not derived and read `unknown`. The Console's form of the answer is
described in [console-api](console-api.md#capabilities).

## Isolation is reported, never enforced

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
