## ADDED Requirements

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
