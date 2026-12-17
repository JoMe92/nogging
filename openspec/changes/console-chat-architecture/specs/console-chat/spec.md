## ADDED Requirements

### Requirement: The chat view treats each sender by one rule

The chat view SHALL take each sender's label, hint, folding, unread counting, byline sharing, allowed message kinds and pending-send settling from one rule per sender, for the senders owner, input, agent and system. A message with any other sender SHALL be dropped. The view SHALL show every message as it did before this rule was shared.

#### Scenario: An input is never labelled as the owner

- **WHEN** a Lead conversation holds a message with the sender input
- **THEN** the view labels it Eingabe with its hint, never "Du"

#### Scenario: A system row stays folded and read

- **WHEN** a conversation holds a system row after the read cursor
- **THEN** the view shows it folded, never shares its byline and does not count it as unread

#### Scenario: An unknown sender

- **WHEN** a read answer holds a message with a sender other than owner, input, agent or system
- **THEN** the view does not show it
