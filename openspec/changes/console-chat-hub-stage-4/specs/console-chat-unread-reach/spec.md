## ADDED Requirements

### Requirement: An open conversation shows that another one has unread messages

While a conversation is open, its header SHALL show a mark with the number of other conversations that
hold unread agent messages, from the same device-local read state as the selector, on every width and
also where the Chat destination is hidden. The open conversation SHALL NOT count itself. With none
unread nothing is shown. The mark SHALL be part of the title control's accessible name.

#### Scenario: A Lead writes while the owner reads the Orchestrator on a phone

- **WHEN** the owner has the Orchestrator conversation open full screen on a phone and a Lead
  conversation gets a new agent message
- **THEN** the header's title shows a mark with the count 1 without opening the selector
- **AND** opening that Lead conversation and reading to its end removes the mark

#### Scenario: Nothing else is unread

- **WHEN** only the open conversation has unread messages
- **THEN** the header shows no mark
