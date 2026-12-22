# caller-authority Specification

## Purpose
TBD - created by archiving change architecture-improvements-2. Update Purpose after archive.

## Requirements

### Requirement: Operator authority needs a caller on the host side

Loop management, `nogg pause`, `nogg resume` and remote token-usage sync SHALL
treat a caller without a proven supervised session as the operator only when
it runs in the host's PID namespace, as recorded by host-side launch. Any other
such caller, as in the OpenSpec fence, SHALL be refused as an unproven session
whether or not `NOGG_SESSION_NAME` is set. The refusal SHALL write nothing and
SHALL name the remedy: a host shell outside any supervised session.

#### Scenario: A fenced process without a session name

- **WHEN** a process in the OpenSpec fence's PID namespace runs `nogg loop add` with `NOGG_SESSION_NAME` unset
- **THEN** the command is refused as an unproven session and no loop file or approval is written

#### Scenario: A fenced process pauses automation

- **WHEN** a process in another PID namespace with no proven session runs `nogg pause`
- **THEN** the command is refused and no pause record is written

#### Scenario: Remote usage sync from the fence

- **WHEN** a process in another PID namespace with no proven session runs `nogg token-usage sync`
- **THEN** remote sync is refused and local collection is unaffected

#### Scenario: The operator's shell on the host

- **WHEN** the operator runs `nogg loop list` and `nogg pause` from a host shell outside every supervised session
- **THEN** both commands behave as before

#### Scenario: The loop timer's tick

- **WHEN** the systemd timer runs `nogg loop tick` in the main checkout
- **THEN** the tick runs as before
