# console-chat Specification

## Modified Requirements

### Requirement: The Console reads a selected agent's transcript as bounded messages

The Console SHALL read transcript messages only for the selected recorded
session, using a runtime-specific adapter and a common per-agent message
contract. The supported sources SHALL include Claude and Codex transcripts for
recorded Orchestrator, Planning, Lead and specialist sessions. Reads SHALL be
authenticated, bounded, and resumable after a client reconnect. The reader
SHALL NOT scrape terminal panes or access another session's transcript.

#### Scenario: An authenticated owner opens a supported non-orchestrator chat

- **WHEN** the owner opens chat for a recorded Claude or Codex Planning, Lead
  or specialist session
- **THEN** the Console returns that session's ordered, bounded messages with
  sender identity and message cursor
- **AND** no transcript for another session is read

#### Scenario: An authenticated owner opens a supported orchestrator chat

- **WHEN** the owner opens chat for a recorded Claude or Codex Orchestrator
  session
- **THEN** the Console returns that session's ordered, bounded messages with
  sender identity and message cursor
- **AND** no transcript for another session is read

#### Scenario: A client reconnects after missing transcript events

- **WHEN** the chat client reconnects with its last cursor
- **THEN** it receives the bounded gap after that cursor or a fresh bounded
  snapshot when that cursor has expired
- **AND** it does not duplicate messages already represented by the cursor

#### Scenario: A recorded session uses an unsupported transcript source

- **WHEN** the owner opens chat for a recorded session whose runtime transcript
  cannot be safely matched to the session identity
- **THEN** the Console reports the conversation as unavailable
- **AND** it returns no raw transcript data and does not read a terminal pane

#### Scenario: An unauthenticated or unsupported read is requested

- **WHEN** the caller is unauthenticated, the session identity is not recorded,
  or the transcript adapter cannot safely parse its source
- **THEN** the read is refused or reported unavailable without returning raw
  transcript data

### Requirement: The generic chat view shows conversation boundaries and unread state

The Console SHALL present ordered messages in a reusable per-agent chat
component. It SHALL show each sender, the first and latest message, and unread
markers derived from a Console-side cursor scoped to the agent identity. It
SHALL render message content as text only, with bounded size and unsafe control
characters removed. Transcript content SHALL NOT be interpreted as markup or
trigger a session action.

#### Scenario: An owner opens chat from a supported agent session

- **WHEN** the owner selects chat from a supported recorded session
- **THEN** the view identifies the selected session and displays its supported
  conversation using the reusable chat component
- **AND** unsupported sessions do not expose a chat link that implies their
  transcript can be read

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
- **THEN** the view preserves the reading position and shows an unread count

### Requirement: The chat view is read-only

The transcript chat view SHALL expose no message composer or action that sends,
steers, wakes, stops or launches a session. It SHALL NOT change dispatch,
loops, session wake or inbox behavior.

#### Scenario: An owner views a supervised agent conversation

- **WHEN** the chat view is displayed for any supported supervised role
- **THEN** it provides transcript reading and unread navigation only
- **AND** it sends no text or control operation to the session

#### Scenario: An owner views the orchestrator conversation

- **WHEN** the chat view is displayed
- **THEN** it provides transcript reading and unread navigation only
- **AND** it sends no text or control operation to the orchestrator
