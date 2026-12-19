## ADDED Requirements

### Requirement: One "+" sheet captures new work

A "+" control SHALL sit in the shell header and in the chat header. Both SHALL open one sheet with a
text field and the outcomes Idee merken, Ticket anlegen, Mit Planer ausarbeiten and Nur fragen
(Orchestrator or private Planer). Only the sheet's Weiter SHALL act. The sheet SHALL add no start,
wake, loop or dispatch control.

#### Scenario: The "+" in a full-screen conversation

- **WHEN** a phone shows a conversation full screen
- **THEN** the chat header offers the "+" and it opens the same sheet

#### Scenario: Nothing acts before Weiter

- **WHEN** the owner types a text and picks an outcome without tapping Weiter
- **THEN** no request is made

### Requirement: The "+" sheet uses only existing writes

Idee merken SHALL create a private planner draft. Ticket anlegen SHALL post `ticket.create` inline,
with optional type and priority. Mit Planer ausarbeiten SHALL create a draft and open it with the
text unsent in its composer. Nur fragen SHALL only prefill the orchestrator's composer, or a new
private Pi planner draft's composer, with a research request, and SHALL send nothing.

#### Scenario: Nur fragen never sends

- **WHEN** the owner types a question, chooses Nur fragen › Orchestrator and taps Weiter
- **THEN** the orchestrator conversation opens with the composer's value set to the research
  request
- **AND** no chat-send request is made

#### Scenario: Mit Planer ausarbeiten

- **WHEN** the owner chooses Mit Planer ausarbeiten and taps Weiter
- **THEN** one draft is created and opened with the text unsent in its composer, and no turn is sent

### Requirement: The "+" sheet creates one ticket per unchanged form

`ticket.create` from the sheet SHALL keep one idempotency key while its fields are unchanged, so that
a repeated tap creates one ticket. The planner outcomes SHALL be disabled on a device that is not
enrolled, with a link to Geräte.

#### Scenario: A double tap creates one ticket

- **WHEN** the owner chooses Ticket anlegen and taps Weiter twice quickly
- **THEN** both posts of `ticket.create` carry the same idempotency key and one ticket is created
- **AND** a notice links the new ticket and the page does not change

#### Scenario: A device that is not enrolled

- **WHEN** the sheet is opened on a device that is not enrolled
- **THEN** Idee merken, Mit Planer ausarbeiten and Nur fragen › Planer are disabled with a link to
  Geräte, and Ticket anlegen stays available
