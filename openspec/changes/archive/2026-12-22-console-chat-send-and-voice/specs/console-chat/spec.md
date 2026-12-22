## REMOVED Requirements

### Requirement: The chat view is read-only

The transcript chat view SHALL expose no message composer or action that sends,
steers, wakes, stops or launches a session. It SHALL NOT change dispatch,
loops, session wake or inbox behavior.

#### Scenario: An owner views the orchestrator conversation

- **WHEN** the chat view is displayed
- **THEN** it provides transcript reading and unread navigation only
- **AND** it sends no text or control operation to the orchestrator

## ADDED Requirements

### Requirement: An enrolled owner can send a confirmed message to a selected orchestrator

An enrolled owner device SHALL send only a confirmed message to the selected,
recorded Claude or Codex orchestrator after fresh one-time step-up authentication
bound to its browser session and device. Sends SHALL pass CSRF, same-origin,
idempotency, length, target identity and readiness checks. Delivery SHALL be
attempted once; a repeated idempotency key SHALL return the same result. Other
session pages SHALL have no composer.

#### Scenario: A message is sent after step-up and confirmation

- **WHEN** an enrolled device completes step-up login and confirms a message to a ready recorded Claude or Codex orchestrator
- **THEN** the Console sends one message and reports the delivery result
- **AND** a repeated request with the same idempotency key identifies the same action without sending twice

#### Scenario: Step-up expires, is replayed, or belongs to another device

- **WHEN** a caller sends without a current grant bound to its enrolled device and browser session
- **THEN** the Console refuses before contacting the agent and asks the owner to step up again

#### Scenario: The target is not a ready recorded orchestrator

- **WHEN** a send targets an unknown, stopped, unready, non-orchestrator or unsupported session
- **THEN** the Console refuses without sending text to any session

#### Scenario: Delivery cannot be verified

- **WHEN** the send transport cannot acknowledge whether a message arrived
- **THEN** the Console reports `unverified` and does not retry the message

### Requirement: The send audit does not retain message text

The audit SHALL record target, time, outcome, message length and digest. Audit
records, Console logs and session events SHALL NOT store the message text.

#### Scenario: Message text is absent from stored records

- **WHEN** a confirmed message containing a sentinel string is sent
- **THEN** the audit contains its target, outcome, length and digest
- **AND** the sentinel string is absent from audit records, Console logs and session events

#### Scenario: Existing transcript reading remains bounded and safe

- **WHEN** an owner reads a recorded Claude or Codex orchestrator transcript, reconnects after missing events, or encounters markup and unsafe controls
- **THEN** the Console returns only bounded messages for that session, resumes from the cursor or a fresh snapshot, and displays sanitized text as inert content
