## ADDED Requirements

### Requirement: A shortened message can be read in full

A message that the Console shows shortened (the reader cut it at 12 KiB) SHALL offer a control to read
it in full. The Console SHALL answer that read from the recorded transcript only, with the same
authentication, sender rule, redaction and secret scrub as every chat read, bounded at 128 KiB, and
SHALL write nothing. Expanding a message SHALL NOT move the read cursor or change which messages are
unread. A message longer than the bound SHALL keep its "shortened" note.

#### Scenario: The owner reads a long Orchestrator report

- **WHEN** an agent message of 40 KiB is shown shortened and the owner taps "Ganzen Text lesen"
- **THEN** the row shows the whole text and the control is gone
- **AND** the read cursor and the unread marks are unchanged

#### Scenario: The full read fails

- **WHEN** the read of the full text fails
- **THEN** the shortened text stays, a fixed German line offers a retry, and no server text is shown

#### Scenario: A cursor that is not a message

- **WHEN** the message read is asked for a cursor that does not end a message line of that conversation
- **THEN** it is refused with `message_missing` and reveals no text

#### Scenario: A message above the bound

- **WHEN** a message is longer than 128 KiB
- **THEN** its full read ends at the bound and the row keeps its "shortened" note
