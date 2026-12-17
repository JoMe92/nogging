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

### Requirement: Only conversation rows of a transcript become chat messages

The transcript adapter SHALL turn a runtime row into a chat message only when the row is a conversation row of that runtime: for Claude Code a user row, an assistant row or a queued prompt. Rows that copy earlier messages, record requests or carry runtime bookkeeping SHALL NOT appear in the conversation, SHALL NOT move a conversation's newest agent message and SHALL NOT cause an unread mark or a reply notification.

#### Scenario: A request record copies an earlier reply

- **WHEN** a Claude transcript holds a request record whose embedded message repeats an agent reply that is already shown
- **THEN** the reply appears once, with its time
- **AND** the newest agent message of the conversation stays at the original reply

#### Scenario: The owner has read the newest reply

- **WHEN** the owner has read a conversation to its newest reply and the runtime then writes only request records
- **THEN** the conversation is not marked unread and no reply notification is sent

### Requirement: A runtime paste wrapper neither shows nor decides the sender

When a user-role row's text holds complete paste wrappers that the runtime added around pasted input, the adapter SHALL replace each wrapper by its content before the sender rule decides the sender. The wrapper markup SHALL NOT be shown. An incomplete or malformed wrapper SHALL be left as ordinary text.

#### Scenario: A wake digest arrives as a paste

- **WHEN** a Nogging delivery that starts with `[nogg ` is recorded inside a paste wrapper
- **THEN** the chat shows it as a folded Nogging system row, not as the owner's message

#### Scenario: The owner sends a long message from the Console

- **WHEN** the owner's own message is recorded inside a paste wrapper
- **THEN** the chat shows it as the owner's message with its text only, without wrapper tags

#### Scenario: A malformed wrapper

- **WHEN** a user-role row holds an opening wrapper without its matching closing wrapper
- **THEN** the text is shown unchanged and the sender rule decides on it as before

### Requirement: The sender rule decides on the text as it is shown

Before the sender rule decides whether a user-role row is the owner's or a system row, every transcript adapter SHALL remove the hidden characters that the display removes, keeping line feeds and tabs. A text that would be a system row without its hidden characters SHALL be a system row. The text that is shown SHALL be cleaned for display as before. An assistant row SHALL never be reclassified.

#### Scenario: A delivery behind a zero-width character

- **WHEN** a user-role row of a Claude, Codex or Pi transcript starts with a zero-width space or a byte-order mark followed by `[nogg `
- **THEN** the read returns it with the system sender
- **AND** the view shows it as a folded Nogging row, not as the owner's message

#### Scenario: Harness tags behind a hidden character

- **WHEN** a user-role row holds only a hidden character and a closed harness tag
- **THEN** the read returns it with the system sender

#### Scenario: The owner's own text with a hidden character

- **WHEN** the owner's own text holds a hidden character after its first word
- **THEN** the read returns it with the owner sender

### Requirement: A runtime error is shown as a runtime notice

When a Claude transcript records a runtime error as an assistant row, the read SHALL return it with the agent sender and the kind `runtime`. The view SHALL draw it as a runtime notice that names the runtime, distinct from the agent's replies. It SHALL count as the conversation's newest agent message for unread marks and reply notifications.

#### Scenario: The Orchestrator's login expired

- **WHEN** the Orchestrator transcript records the runtime error "Login expired · Please run /login"
- **THEN** the conversation shows it as a notice of the Claude runtime, not as the Orchestrator's reply
- **AND** the conversation is marked unread and an opted-in device gets a reply notification

#### Scenario: An ordinary reply

- **WHEN** an assistant row is not flagged as a runtime error
- **THEN** it is shown as the agent's reply, as before

### Requirement: In a Planner or Lead conversation only the Console's own messages are the owner's

In a Planning, Lead or specialist conversation, a user-role text that the sender rule gives to the owner SHALL keep the owner sender only when it matches a message this Console sent to that session and conversation; otherwise its sender SHALL be `input`, which the view never labels as the owner. The match SHALL use only the Console's bounded send receipts, which never hold the text, and SHALL fail closed to `input`. The Orchestrator conversation SHALL keep its sender rule.

#### Scenario: The Orchestrator briefs a Lead

- **WHEN** a Lead's transcript holds a kickoff or an instruction that the Orchestrator sent through the session
- **THEN** the Lead conversation shows it as an input, not as "Du"

#### Scenario: The owner replies to a Planner from the Console

- **WHEN** the owner sends a message to a Planner from the Console and the Planner's transcript records it
- **THEN** the Planner conversation shows it as the owner's message

#### Scenario: The receipts cannot be read

- **WHEN** the Console's send receipts cannot be read
- **THEN** no user-role text of a Planner or Lead conversation is shown as the owner's

### Requirement: A message with images or a cut text says so

A transcript line that is larger than the line bound only because of inline image data SHALL be read up to a bounded size without that data. Its message SHALL carry the number of its images, and the view SHALL show it with a compact note naming that number. No image data SHALL reach the Console. Such a message SHALL appear exactly once across snapshots, resumes and older pages. A message text cut at the text bound SHALL carry a mark that the view shows.

#### Scenario: The owner sent a screenshot

- **WHEN** the Orchestrator transcript holds an owner message with two pasted images whose line is 1.6 MB long
- **THEN** the conversation shows the owner's text with a note "2 Bilder"
- **AND** the read returns no image data

#### Scenario: A screenshot message at a snapshot boundary

- **WHEN** such a line spans the start of the snapshot's byte window
- **THEN** the message appears once, in the snapshot or on the older page

#### Scenario: A long Nogging row

- **WHEN** a message text is longer than the text bound
- **THEN** it is shown up to the bound and ends with a note that it was cut

### Requirement: Every runtime decides a user row's sender by one rule

The chat read SHALL decide the sender of every user-role row of a Claude, Codex or Pi transcript, including a queued prompt and a question answer, by one sender rule, and an assistant row SHALL always be the agent's. The only runtime-specific step SHALL be that a Claude row's leading paste tags are skipped before the rule. In a Planning, Lead or specialist conversation the receipt match SHALL be the only step after the rule. A read SHALL return the same senders as before this rule was shared.

#### Scenario: The same delivery in three runtimes

- **WHEN** a Claude, a Codex and a Pi transcript each hold a user-role row starting with a hidden character and `[nogg `
- **THEN** each read returns it with the system sender

#### Scenario: A queued prompt and a conversation row agree

- **WHEN** a Claude transcript holds the same owner text once as a queued prompt and once as a user-role row
- **THEN** both are decided by the same rule and get the same sender

#### Scenario: Senders are unchanged

- **WHEN** the existing sender, hidden-character, paste, queued, answer and receipt cases are read
- **THEN** each gets the sender it got before

### Requirement: Read and send agree on a message's identity and normal form

The chat read and the chat send SHALL use one definition of the session-name pattern, of the field that holds each runtime's conversation identity, of the conversation lookup from a session record and of the line-ending rule, so that a receipt the send stored is matched by the read for the same session, conversation and text.

#### Scenario: A send with Windows line endings

- **WHEN** the owner sends a text with carriage-return line endings and a trailing blank line to a Pi Lead and the Lead's transcript records it with line feeds
- **THEN** the Lead conversation shows it as the owner's message

#### Scenario: The identity in a read answer

- **WHEN** a Claude, Codex or Pi conversation is read
- **THEN** the answer names the same session, agent, role and conversation as before
