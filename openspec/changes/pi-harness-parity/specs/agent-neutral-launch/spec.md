## MODIFIED Requirements

### Requirement: Authority levels resolve per agent

The `restricted` and `trusted` authority levels SHALL resolve to an
agent-appropriate launch specification:

- **`claude`:** the existing Claude settings file.
- **`codex`:** a Codex launch specification giving a sandbox mode, an approval
  policy, and a network setting.
- **`pi`:** a launch that keeps the Nogging guard extension
  (`.pi/extensions/nogging-guard.ts`) active and exports the resolved
  authority to it as `NOGG_SESSION_AUTHORITY`. For `trusted` it uses the
  autonomous prompt.

`restricted` SHALL remain the default level for all three agents.

For `claude` and `codex`, `restricted` SHALL deny outbound network access and
require approval for non-trivial actions. For `pi`, `restricted` SHALL enforce:

- the command floor;
- the `openspec/` write boundary;
- the guard's restricted denies (push, remote Git and Dolt sync, `gh`,
  `git config`, `chmod -R`, `curl`, `wget`);
- the absence of MCP tools.

Pi has no native sandbox, so no network or filesystem isolation exists under
either level. This is weaker than the `codex` `restricted` level and SHALL be
reported as such, not presented as equivalent.

A `--profile` value that is a Claude or Codex settings file, used with a
different `--agent`, SHALL be rejected before any session is created.

#### Scenario: Restricted maps to a constrained Codex launch

- **WHEN** `session launch --agent codex` runs with no `--profile`
- **THEN** Codex is started with a workspace-write sandbox, an approval policy that is not `never`, and network access disabled

#### Scenario: Trusted maps to an autonomous Codex launch

- **WHEN** `session launch --agent codex --full-access` runs
- **THEN** Codex is started with approval policy `never` and the autonomous prompt
- **AND** network access is still disabled

#### Scenario: Restricted maps to a floor-only Pi launch

- **WHEN** `session launch --agent pi` runs with no `--profile`
- **THEN** Pi is started with the guard active, `NOGG_SESSION_AUTHORITY=restricted`, `--no-mcp` and the default (non-autonomous) prompt
- **AND** no network or filesystem sandbox is applied; the guard with its restricted denies, the mount fence and the write boundary are the enforcement

#### Scenario: Trusted maps to an autonomous Pi launch

- **WHEN** `session launch --agent pi --full-access` runs
- **THEN** Pi is started with the autonomous prompt and `NOGG_SESSION_AUTHORITY=trusted`
- **AND** the guard extension is still active; `trusted` never disables the floor

#### Scenario: A Claude profile with the Codex agent is refused

- **WHEN** `session launch --agent codex --profile ./some-claude-settings.json` runs
- **THEN** the launch fails with a message that the file is a Claude profile
- **AND** no session record, log, or tmux session is created

## ADDED Requirements

### Requirement: A cold Pi launch records its own session ID

A cold `session launch --agent pi` SHALL pass `--session-id` with a freshly
generated UUID, and SHALL record it as `pi_session_id` with the requested
provider. When the session reports ready, the record SHALL also hold
`pi_session_file`, the session file path the session itself reports. It SHALL refuse before any side effect, naming Pi 1.4.0, when
`pi --help` does not list `--session-id`.

#### Scenario: The session ID is recorded

- **WHEN** `session launch --agent pi` starts a cold session
- **THEN** the Pi argv carries `--session-id <uuid>` and the record's `pi_session_id` is that UUID

#### Scenario: An old Pi is refused

- **WHEN** the installed `pi --help` lacks `--session-id`
- **THEN** the launch is refused naming Pi 1.4.0, and no record or backend session is created

### Requirement: Exact conversation resume covers Pi

`session launch --agent pi --resume <id>` SHALL accept only a UUID whose
file is the recorded `pi_session_file`, else the one file with that ID under
the effective session root, never chosen by recency. A resume SHALL:

- start Pi with `--session-id <id>`;
- pass the authority, extension and system-prompt arguments of a cold launch;
- send no message;
- keep the record's `pi_session_id` and its recorded selection.

Anything else, and `--continue`, SHALL refuse before side effects.

#### Scenario: A Pi session resumes exactly

- **WHEN** a Pi session launched cold with recorded `pi_session_id` X has written messages, and `session launch --agent pi --resume X` runs
- **THEN** Pi starts with `--session-id X` and the same authority arguments as the cold launch
- **AND** the record's `pi_session_id` is X

#### Scenario: A session that never wrote a message cannot be resumed

- **WHEN** no session file for X exists under the effective session root
- **THEN** the launch is refused, telling the operator to launch cold
- **AND** no worktree, record or backend session is created

#### Scenario: Resume never guesses

- **WHEN** `session launch --agent pi --continue` runs
- **THEN** it is refused, and no session is chosen by recency

### Requirement: The Pi session root follows Pi's own precedence

For a record without `pi_session_file`, the session root SHALL be, in order:
the recorded `--session-dir`, the launch environment's
`PI_CODING_AGENT_SESSION_DIR`, the project `.pi/settings.json` `sessionDir`
resolved from the record's working directory, the global `sessionDir`, then
the agent directory's `sessions`.

#### Scenario: The session root follows Pi's own settings

- **WHEN** a record has no `pi_session_file`, `PI_CODING_AGENT_SESSION_DIR` is unset and the project's `.pi/settings.json` names a relative `sessionDir`
- **THEN** the session file is looked up under that directory resolved from the record's working directory, before the global setting and the agent directory's `sessions`

### Requirement: A Pi resume refuses a session it cannot prove is its own

Before side effects a Pi resume SHALL refuse when the file is missing or
empty, when two files carry the ID, when the header carries another ID or a
`cwd` whose real path is not the record's working directory, when the header
names a `parentSession` the record did not launch, or when another owner holds
the session: another active record with the ID, a live readiness marker of
another process, or a herdr pane whose agent state reports the ID.

#### Scenario: Resume refuses another worktree

- **WHEN** the session file's header names a `cwd` that is not the record's working directory
- **THEN** the resume is refused before side effects, naming both paths

#### Scenario: Resume refuses a concurrent owner

- **WHEN** a herdr pane's agent state, a live readiness marker or another active record already holds the session ID
- **THEN** the resume is refused before side effects, naming that owner

### Requirement: A resumed Pi session proves its identity before input

After a resumed Pi session reports ready, its readiness marker SHALL name the
recorded session ID before any kickoff or send. Otherwise the session SHALL be
stopped and the mismatch reported.

#### Scenario: A resumed session that opens another ID is stopped

- **WHEN** a resumed Pi session reports ready with a session ID other than the recorded one
- **THEN** no kickoff or message is sent, the session is stopped, and the mismatch is reported

