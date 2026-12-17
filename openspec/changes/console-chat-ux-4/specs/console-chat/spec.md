## ADDED Requirements

### Requirement: The start of a long conversation stays visible

While older messages of a conversation are not loaded, the chat view SHALL show the conversation's first message at the top, compact, with its sender and time, above the control that loads older messages. That row SHALL NOT count as unread or move the read cursor, and "Zum Anfang" SHALL reach it. Once paging reaches the start, the first message SHALL be shown only once, in its place.

#### Scenario: The owner opens the long Orchestrator conversation

- **WHEN** the loaded messages do not reach the conversation's start
- **THEN** the top shows the first message with its sender and time, followed by the control to load older messages
- **AND** "Zum Anfang" moves to it

#### Scenario: Paging reaches the start

- **WHEN** older pages have loaded the conversation's first message
- **THEN** it is shown once, followed by the later messages, and the start row says the conversation begins there

### Requirement: The conversation shows when the agent is working

While the selected session's status is working, the chat view SHALL show one compact line at the newest end of the conversation that names the agent and says it is working. The line SHALL NOT be a message, count as unread or be a send confirmation. It SHALL be announced once when it appears, SHALL disappear when the status leaves working, and SHALL NOT show for an unknown status. It SHALL NOT need an extra transcript read.

#### Scenario: The owner sends while the Orchestrator works

- **WHEN** the Orchestrator's session status is working
- **THEN** the conversation ends with one line saying the Orchestrator is working
- **AND** the line disappears when the status changes to idle or waiting for input

#### Scenario: The status is unknown

- **WHEN** the session list does not report a status for the session
- **THEN** no working line is shown
