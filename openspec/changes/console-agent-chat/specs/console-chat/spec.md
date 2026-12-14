# console-chat Specification

## Modified Requirements

### Requirement: The Console reads a selected agent's transcript as bounded messages

The Console SHALL read transcript messages only for the selected recorded
supervised session, using a runtime-specific adapter and the common per-agent
message contract. Supported reads SHALL include Claude and Codex sessions and
Pi sessions when the transcript can be matched safely to the recorded
identity. Reads SHALL be authenticated, bounded, and resumable after a client
reconnect. The reader SHALL NOT scrape terminal panes or access another
session's transcript.

#### Scenario: An authenticated owner opens a supported orchestrator chat

- **WHEN** the owner opens chat for a recorded Claude or Codex Orchestrator
  session
- **THEN** the Console returns that session's ordered, bounded messages with
  sender identity and message cursor
- **AND** no transcript for another session is read

#### Scenario: An authenticated owner opens a supported Planner or Lead chat

- **WHEN** the owner opens chat for a recorded Claude, Codex or safely
  supported Pi Planner or Lead session
- **THEN** the Console returns that session's ordered, bounded messages with
  sender identity and message cursor
- **AND** no transcript for another session is read

#### Scenario: A client reconnects after missing transcript events

- **WHEN** the chat client reconnects with its last cursor
- **THEN** it receives the bounded gap after that cursor or a fresh bounded
  snapshot when the cursor can no longer be resumed
- **AND** it does not duplicate messages already represented by the cursor

#### Scenario: An unauthenticated or unsupported read is requested

- **WHEN** the caller is unauthenticated, the session identity is not recorded,
  or the transcript adapter cannot safely parse its source
- **THEN** the read is refused or reported unavailable without returning raw
  transcript data

#### Scenario: Pi transcript identity cannot be verified

- **WHEN** the owner opens chat for a recorded Pi session but its transcript
  cannot be matched exactly to that session
- **THEN** the Console reports the conversation as unavailable
- **AND** it does not search unrelated transcripts or read pane output

### Requirement: The generic chat view shows conversation boundaries and unread state

The Console SHALL present ordered messages in a reusable per-agent chat
component selected from the recorded session list. It SHALL show each sender,
the first and latest message, and unread markers derived from a Console-side
cursor scoped to the agent identity. It SHALL render message content as text
only, with bounded size and unsafe control characters removed. Transcript
content SHALL NOT be interpreted as markup or trigger a session action.

#### Scenario: An owner opens chat from a supported session

- **WHEN** the owner selects chat for a supported recorded session from the
  session list
- **THEN** the view identifies that session and displays its conversation
  through the reusable chat component
- **AND** the unread cursor is scoped to that session

#### Scenario: A reader opens a conversation with unread messages

- **WHEN** messages follow the Console-side cursor
- **THEN** the view shows an unread marker and the first and latest messages
- **AND** advancing the cursor changes only Console-side unread state

#### Scenario: A transcript contains markup or control characters

- **WHEN** a message contains HTML-looking text, Markdown, or unsafe control
  characters
- **THEN** the Console displays it as inert text after sanitization
- **AND** it does not create markup or an action

#### Scenario: New messages arrive while the owner is reading on a phone

- **WHEN** the reader is at the latest message and a new message arrives
- **THEN** the view follows it with smooth scrolling
- **WHEN** the reader is reviewing older messages
- **THEN** the view preserves the reading position and shows the unread count

## ADDED Requirements

### Requirement: An enrolled owner can send a confirmed message to a Planner or Lead

An enrolled owner device SHALL send a message only to a selected recorded
Planner or Lead session through the existing step-up and confirmed-send flow.
The send SHALL retain session and device binding, CSRF, same-origin,
idempotency, message bounds, target identity, readiness and single-attempt
delivery checks. A message beginning with `!` or `/` SHALL be refused before
delivery.

#### Scenario: A confirmed Planner or Lead message is sent once

- **WHEN** an enrolled device completes step-up and confirms a bounded message
  to a ready recorded Planner or Lead session
- **THEN** the existing session-send path attempts delivery once and reports
  its result
- **AND** repeating the request with the same idempotency key does not send
  another message

#### Scenario: A message begins with a runtime command marker

- **WHEN** a proposed message to a Planner or Lead begins with `!` or `/`
- **THEN** the Console refuses it before contacting the session
- **AND** no command, action or message is executed

#### Scenario: A caller targets another role or an unready session

- **WHEN** a send targets an unrecorded, unsupported, stopped, unready,
  Orchestrator or other non-Planner/non-Lead session
- **THEN** the Console refuses before delivery

#### Scenario: Delivery cannot be verified

- **WHEN** the existing send transport cannot acknowledge whether a message
  arrived
- **THEN** the Console reports `unverified` and does not retry the message

### Requirement: Planner and Lead send records never retain message text

Audit records for Planner and Lead sends SHALL contain the existing non-text
delivery facts and SHALL NOT contain message text. Console logs and session
events SHALL NOT retain the message text either.

#### Scenario: A Planner or Lead message contains a sentinel

- **WHEN** a confirmed message containing a sentinel string is sent
- **THEN** the audit records the target, outcome, length and digest
- **AND** the sentinel is absent from audit records, Console logs and session
  events
