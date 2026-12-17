## ADDED Requirements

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
