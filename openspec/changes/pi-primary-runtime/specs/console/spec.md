## ADDED Requirements

### Requirement: The Console shows a Pi orchestrator's conversation as text

For an orchestrator that runs on Pi, the session page SHALL show the last 20
user and assistant text messages of its recorded Pi session file, each cut at
4 KiB with control characters removed, read through a `nogg api` reader that
serves only that record. A tool call SHALL appear as one line naming the tool,
never its input or output.

#### Scenario: The conversation shows text, not tool output

- **WHEN** the Pi orchestrator's conversation holds a tool result with a secret-looking string
- **THEN** the conversation view names the tool and never shows that string

### Requirement: The Console can send one confirmed message to a Pi orchestrator

The named action `orchestrator.message` SHALL send one message of at most 4,000
characters to the canonical orchestrator session only, through the action frame
(confirmation, CSRF token, own origin, idempotency key, one in flight), and
SHALL report the acknowledged delivery or `unverified` without retrying. It
SHALL be refused unless the orchestrator runs on Pi and is ready, and for a
caller inside the orchestrator's process tree.

#### Scenario: A message reaches the Pi orchestrator once

- **WHEN** the operator confirms a message and the browser sends the same idempotency key twice
- **THEN** one message is delivered and both answers name the same action

#### Scenario: A Claude orchestrator gets no Console message

- **WHEN** the orchestrator runs on Claude and `orchestrator.message` is posted
- **THEN** the action is refused naming Remote Control as Claude's channel

### Requirement: A Console message is never stored as text

The audit SHALL record the action, its time, its outcome, and the message's
length and SHA-256, and the message text SHALL NOT appear in the audit, the
Console log or the session events. Every other session page SHALL keep no
control that sends text or keys.

#### Scenario: The message text is never stored

- **WHEN** a message holding a sentinel string is delivered to the Pi orchestrator
- **THEN** the audit holds its length and hash and no stored file of the Console or the session holds the sentinel
