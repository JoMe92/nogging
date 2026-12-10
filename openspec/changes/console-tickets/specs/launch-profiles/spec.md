## ADDED Requirements

### Requirement: Non-orchestrator profiles keep agents out of the Console state

Every non-orchestrator launch profile SHALL refuse the agent's own file tools access to the Console
state directory (`.nogging/state/console/`) wherever its runtime can enforce a path rule: `deny` rules
for `Read`, `Edit` and `Write` in the Claude Code profiles, and a refusal in the Pi guard extension and
the Antigravity guard. The orchestrator profile SHALL stay unchanged.

#### Scenario: Claude profiles deny the Console state

- **WHEN** the restricted and trusted Claude profiles are read
- **THEN** each denies `Read`, `Edit` and `Write` on a pattern that covers `.nogging/state/console/` of
  any checkout

#### Scenario: The Pi guard refuses a read of the Console secret

- **WHEN** a Pi session's read tool asks for `<canonical checkout>/.nogging/state/console/secret`
- **THEN** the guard extension refuses the call

#### Scenario: The Antigravity guard refuses a grant write

- **WHEN** an Antigravity session's write tool targets `.nogging/state/console/grants/x.json`
- **THEN** `agy-guard` refuses the call

#### Scenario: The orchestrator profile is unchanged

- **WHEN** the orchestrator profile is read after this change
- **THEN** it holds no rule about the Console state directory

### Requirement: Guards refuse shell commands that name the Console state

The Pi guard extension and the Antigravity guard SHALL refuse a shell command that names a
`.nogging/state/console` path.

#### Scenario: A shell read of the secret is refused

- **WHEN** a Pi session runs `cat .nogging/state/console/secret` through its shell tool
- **THEN** the guard extension refuses the command

### Requirement: The residual risk per runtime is documented

The security documentation SHALL state, per runtime, what keeps agents out of the Console state and
what risk remains. This includes the Codex runtime, which has no path rule. There, a restricted
session is held back only by its sandbox, and a trusted session is not held back at all.

#### Scenario: The Codex gap is stated

- **WHEN** a reader opens the Console actions section of `docs/security-model.md`
- **THEN** it names the trusted Codex level as not fenced from the Console state
