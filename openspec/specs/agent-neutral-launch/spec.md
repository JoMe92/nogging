# agent-neutral-launch Specification

## Purpose

Defines agent selection and runtime-specific launch authority while preserving supervised session records, logs and lifecycle behavior.

## Requirements

### Requirement: A supervised session runs the selected agent

`scripts/nogg session launch` SHALL accept an `--agent` option with the
values `claude`, `codex`, `pi`, and `antigravity` (with `agy` accepted as an alias normalized to `antigravity`). When `--agent` is absent and the
project's agent routing file has a list for the launch role, the agent SHALL
come from that list as the agent-routing capability specifies. When `--agent`
is absent and the role has no routing list, launch SHALL use the
`session_agent` value from `.nogging/config.json`, defaulting to `claude`. The
chosen agent SHALL be recorded in the session metadata and SHALL be shown by
`session list`. A launch with `--agent claude`, or with no agent selection, no
routing list for the role and the default config, SHALL behave exactly as it
did before this capability existed. A Claude Code launch SHALL additionally
wire `Stop` and `Notification` hooks into the per-session effective-settings
file that invoke `session emit` to append structured state events, without
removing or reordering any existing hook entry already in that file.

#### Scenario: Default launch is unchanged

- **WHEN** `session launch` runs with no `--agent`, no `session_agent` config override and no routing list for the role
- **THEN** the launched process is Claude Code
- **AND** the session record, log, and lifecycle are exactly as before

#### Scenario: A routing list replaces the session_agent default

- **WHEN** `session launch --role lead` runs with no `--agent`, `session_agent` is `claude`, and the routing file's `lead` list starts with an admitted Codex entry
- **THEN** the launched process is Codex and the record carries the routing decision

#### Scenario: Codex is launched on request

- **WHEN** `session launch --agent codex …` runs
- **THEN** the launched process is Codex, inside the Nogging tmux server, with the same record and pipe-pane log
- **AND** the session metadata records `codex` as the agent

#### Scenario: Pi is launched on request

- **WHEN** `session launch --agent pi …` runs
- **THEN** the launched process is Pi, inside the Nogging tmux server, with the same record and pipe-pane log
- **AND** the session metadata records `pi` as the agent

#### Scenario: The agent is visible

- **WHEN** a session has been launched with `--agent codex`
- **AND** an operator runs `session list`
- **THEN** the listing shows that the session runs `codex`

#### Scenario: A Claude launch wires the observability hooks

- **WHEN** `session launch` runs with `--agent claude` (or with no `--agent` and Claude is the selected agent)
- **THEN** the per-session effective-settings file contains `Stop` and
  `Notification` hook entries invoking `session emit`
- **AND** every hook entry the selected profile already specified is still
  present and in its original order

#### Scenario: Antigravity is selected explicitly

- **WHEN** session launch runs with --agent agy or --agent antigravity
- **THEN** a supervised Antigravity process starts and records antigravity as its agent

### Requirement: Authority levels resolve per agent

The `restricted` and `trusted` authority levels SHALL resolve to an
agent-appropriate launch specification: for `claude`, the existing Claude
settings file; for `codex`, a Codex launch specification giving a sandbox
mode, an approval policy, and a network setting; for `pi`, a launch that
keeps the SpecForge command-floor extension (`.pi/extensions/`) active and,
for `trusted`, uses the autonomous prompt. `restricted` SHALL remain the
default level for all three agents. For `claude` and `codex`, `restricted`
SHALL deny outbound network access and require approval for non-trivial
actions. For `pi`, `restricted` enforces the command floor and the
`openspec/` write boundary only — Pi has no native sandbox, so no network or
filesystem isolation exists under either level; this is a strictly weaker
guarantee than the `claude` and `codex` `restricted` level, and is reported
as such rather than presented as equivalent. A `--profile` value that is a
Claude or Codex settings file used with a different `--agent` SHALL be
rejected before any session is created.

#### Scenario: Restricted maps to a constrained Codex launch

- **WHEN** `session launch --agent codex` runs with no `--profile`
- **THEN** Codex is started with a workspace-write sandbox, an approval policy that is not `never`, and network access disabled

#### Scenario: Trusted maps to an autonomous Codex launch

- **WHEN** `session launch --agent codex --full-access` runs
- **THEN** Codex is started with approval policy `never` and the autonomous prompt
- **AND** network access is still disabled

#### Scenario: Restricted maps to a floor-only Pi launch

- **WHEN** `session launch --agent pi` runs with no `--profile`
- **THEN** Pi is started with the `.pi/extensions/` guard active and the default (non-autonomous) prompt
- **AND** no network or filesystem sandbox is applied — the floor extension and the write boundary are the only enforcement

#### Scenario: Trusted maps to an autonomous Pi launch

- **WHEN** `session launch --agent pi --full-access` runs
- **THEN** Pi is started with the autonomous prompt
- **AND** the guard extension is still active — `trusted` never disables the floor

#### Scenario: A Claude profile with the Codex agent is refused

- **WHEN** `session launch --agent codex --profile ./some-claude-settings.json` runs
- **THEN** the launch fails with a message that the file is a Claude profile
- **AND** no session record, log, or tmux session is created

### Requirement: The command floor stays in force for a Codex session

`session launch --agent codex` SHALL NOT disable the SpecForge command floor: it
SHALL NOT pass Codex any flag that ignores project execution-policy rules or
that bypasses the sandbox and approvals. When the repository's execution-policy
floor file is absent at launch time, launch SHALL warn, naming the missing file,
and continue.

#### Scenario: The floor is not bypassed

- **WHEN** a Codex session is launched under any level
- **THEN** the Codex invocation contains no flag that ignores project rules and no flag that bypasses sandboxing and approvals

#### Scenario: A missing floor file is surfaced

- **WHEN** `session launch --agent codex` runs and the repository has no execution-policy floor file
- **THEN** the launch prints a warning that names the missing file
- **AND** the session still starts

### Requirement: Codex availability is reported but not required

`scripts/specforge doctor` SHALL report whether `codex` and `pi` are each
available as an informational note. A missing `codex` or `pi` SHALL NOT make
`doctor` fail or change its exit code.

#### Scenario: Codex absent does not fail doctor

- **WHEN** `doctor` runs on a host without `codex` installed
- **THEN** it notes that `codex` is not available
- **AND** it does not report a failure for `codex` and its exit code is unchanged

#### Scenario: Pi absent does not fail doctor

- **WHEN** `doctor` runs on a host without `pi` installed
- **THEN** it notes that `pi` is not available
- **AND** it does not report a failure for `pi` and its exit code is unchanged

### Requirement: Exact conversation resume covers Codex

`scripts/nogg session launch --resume <id>` SHALL support Claude, Codex and
Antigravity.

For Codex:

- `<id>` SHALL be a Codex thread ID in UUID form. An invalid ID SHALL be
  refused before any worktree, trust, usage reservation, session record or
  backend side effect.
- The session SHALL run `codex resume <id>` inside the unchanged Nogging
  launch wrapper, with exactly the authority flags a cold launch at the same
  authority level uses.
- The launch prompt SHALL NOT be re-sent as a new first message.
- The record SHALL store the resumed thread ID as its Codex thread, so that
  `send`, `nudge` and kickoff reach that thread.
- When the installed Codex does not accept a required authority flag on
  `codex resume`, the resume SHALL be refused before any side effect. No flag
  SHALL ever be dropped silently.

#### Scenario: A Codex conversation resumes exactly

- **WHEN** `session launch --agent codex --resume <thread-id> …` runs with a valid thread ID
- **THEN** the session runs `codex resume <thread-id>` under the Nogging launch wrapper with the same authority flags as a cold launch
- **AND** the record's Codex thread is `<thread-id>`

#### Scenario: An invalid Codex resume ID is refused early

- **WHEN** `session launch --agent codex --resume not-a-uuid …` runs
- **THEN** the launch is refused and no worktree, record or backend session is created

### Requirement: A sandboxed Codex session can write what its Bead needs and nothing more

A Codex session launched with `--bead <id>` under a `workspace-write` sandbox
SHALL add exactly two writable roots to the ones it has today: the
implementation worktree that `nogg worktree implement` allocates for that
Bead, and `$XDG_CACHE_HOME/nogging/usage/reservations`. No other path SHALL
become writable. The launch output and the session record SHALL list every
writable root.

#### Scenario: The Bead's worktree is writable

- **WHEN** a Codex Lead is launched for a Bead and computes its writable roots
- **THEN** the roots include the implementation worktree path for that Bead, which covers its `.nogging/state`, and the usage reservation directory
- **AND** they still include the working directory, the Git common directory and any granted agent state

#### Scenario: Another worktree is not writable

- **WHEN** the same launch is inspected
- **THEN** no other `<checkout>-<id>` sibling path and no usage-cache path outside `reservations` is a writable root

#### Scenario: The roots are visible

- **WHEN** the launch completes
- **THEN** its output and the session record list every writable root

### Requirement: A write outside the sandbox is reported with its next step

When a Nogging command run inside a sandboxed or fenced session fails to write
because the file system is read-only, it SHALL print the path, say that the
path lies outside the session's writable roots, and name the next step: ask
the operator, or signal blocked naming that path. It SHALL NOT print a bare
traceback. For an `openspec/` path it SHALL say that `openspec/` opens only in
a planning session and that a discovery note is the way to record the need.

#### Scenario: A read-only state write is explained

- **WHEN** a Nogging command cannot create a file because its directory is read-only
- **THEN** it exits non-zero with a message naming the path, the sandbox and the next step, and no traceback

### Requirement: Every Nogging refusal names what is allowed

Every Nogging-owned refusal SHALL name the rule that refused and at least one
allowed way forward. This covers the Claude OpenSpec guard, the Pi guard, the
Antigravity guard, `nogg`'s floor and fence refusals, and the Codex floor
rules where the installed Codex supports a justification text. The
instruction files SHALL tell an agent to use a named alternative once and to
signal blocked only when none exists.

#### Scenario: A floor refusal suggests an allowed spelling

- **WHEN** the Pi or the Antigravity guard refuses `rm -rf build/`
- **THEN** the refusal text names the command floor and suggests an allowed alternative

#### Scenario: The instructions keep the no-route-around rule

- **WHEN** hard rule 6 in `AGENTS.md` is read
- **THEN** it says to use a named allowed alternative once, to signal blocked when there is none, and never to switch runtime or retry the same command

#### Scenario: An OpenSpec refusal points to a discovery

- **WHEN** the Claude OpenSpec guard refuses an edit under `openspec/` outside a planning session
- **THEN** its stderr names the write boundary and says to record a discovery note instead
