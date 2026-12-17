# console-chat-complete-transcript Specification

## Purpose
Defines which runtime transcript rows reach a Console conversation, so a message
queued for a busy agent and a runtime question with its answer appear exactly once
with the right sender.

## Requirements

### Requirement: A message queued for a busy agent appears in the conversation

The transcript read SHALL show a message that the runtime recorded as queued while the agent was working, at its own place in the conversation, exactly once. Its sender SHALL follow the same rule as every other user-role row: a Nogging delivery, a wake digest or a harness notification SHALL be a folded system row, and only the owner's own text SHALL be shown as the owner. A queued slash command or shell escape SHALL NOT be shown as a message.

#### Scenario: The owner writes while the Orchestrator works

- **WHEN** a Claude transcript records the owner's message as queued during a turn
- **THEN** the conversation shows it as the owner's message at its place in order
- **AND** a pending bubble for the same text sent from the Console is replaced by it

#### Scenario: A Nogging delivery arrives while the agent works

- **WHEN** a queued message starts with a Nogging delivery prefix or consists of harness tags
- **THEN** it is shown as a folded system row and does not count as unread

#### Scenario: The same message is recorded twice

- **WHEN** a runtime records a queued message and later also a user row for the same delivery
- **THEN** the conversation shows it once

### Requirement: A question dialog and its answer are visible in the conversation

The transcript read SHALL show a question that the agent opened in a runtime question dialog as one agent message with its question text and its choices, bounded and sanitized like any message. It SHALL show the answer given to it as the owner's answer. Other tool calls and tool output SHALL stay hidden.

#### Scenario: A Planner asks a question in a dialog

- **WHEN** a Claude Planner's transcript records a question dialog with three choices
- **THEN** the conversation shows the question and the three choice labels with their descriptions as one agent message

#### Scenario: The question is answered

- **WHEN** the transcript records the answer to that question
- **THEN** the answer is shown as the owner's message after the question

#### Scenario: A tool call that is not a question

- **WHEN** the transcript records a shell command and its output
- **THEN** neither is shown in the conversation

### Requirement: An open question dialog is named in the conversation

While the newest question of a conversation is unanswered and the session waits for input, the conversation SHALL show one compact line that the question is answered at the terminal, with a link to the session page. The line SHALL clear itself when the answer is recorded.

#### Scenario: The dialog is open

- **WHEN** the newest question has no answer and the session list reports the session as waiting for input
- **THEN** the compact line is shown below the question

#### Scenario: The dialog was answered at the terminal

- **WHEN** the next read brings the answer to that question
- **THEN** the compact line disappears
