## ADDED Requirements

### Requirement: Non-orchestrator profiles keep agents out of a retired Console state

Every non-orchestrator launch profile SHALL keep refusing the agent's own file tools access to
`.nogging/state/console/` wherever its runtime can enforce a path rule: `deny` rules for `Read`,
`Edit` and `Write` in the Claude Code profiles, and a refusal in the Pi guard extension and the
Antigravity guard. The rule SHALL stay after the Console is removed, because a host not yet updated
still holds the Console secret there.

#### Scenario: Claude profiles deny the Console state

- **WHEN** the restricted and trusted Claude profiles are read
- **THEN** each denies `Read`, `Edit` and `Write` on a pattern that covers `.nogging/state/console/` of any checkout

#### Scenario: The Pi guard refuses a read of the Console secret

- **WHEN** a Pi session's read tool asks for `<canonical checkout>/.nogging/state/console/secret`
- **THEN** the guard extension refuses the call

#### Scenario: The Antigravity guard refuses a grant write

- **WHEN** an Antigravity session's write tool targets `.nogging/state/console/grants/x.json`
- **THEN** `agy-guard` refuses the call

### Requirement: Guards refuse shell commands that name the Console state

The Pi guard extension and the Antigravity guard SHALL refuse a shell command that names a
`.nogging/state/console` path.

#### Scenario: A shell read of the secret is refused

- **WHEN** a Pi session runs `cat .nogging/state/console/secret` through its shell tool
- **THEN** the guard extension refuses the command

### Requirement: The residual risk of a retired Console state is documented

The security documentation SHALL state, per runtime, what keeps agents out of a Console state that a
host not yet updated still holds, and what risk remains, including the Codex runtime, which has no
path rule.

#### Scenario: The Codex gap is stated

- **WHEN** a reader opens `docs/security-model.md`
- **THEN** it names the trusted Codex level as not fenced from a leftover Console state, and names `update` as the way to remove it
