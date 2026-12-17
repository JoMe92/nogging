## ADDED Requirements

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
