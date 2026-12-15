## ADDED Requirements

### Requirement: The selected conversation is the primary full-height chat surface

The Console SHALL present the selected conversation as the primary, expanding
surface between a compact header and the existing composer dock. The header
SHALL keep the conversation switcher and concise read status. The transcript
SHALL retain an inline unread divider and jump-to-start and jump-to-latest
controls. Existing cursor recovery, inert text rendering and composer
protections SHALL remain unchanged.

#### Scenario: An owner opens a conversation on desktop or phone

- **WHEN** the owner opens a recorded conversation
- **THEN** the compact header shows the selected conversation and concise read
  status
- **AND** the transcript is the dominant expanding surface above the existing
  composer dock
- **AND** the unread divider and jump controls remain available in the
  transcript
- **AND** the newest loaded message is visible without the former summary
  stack preceding the transcript

### Requirement: Phone chat follows only when the reader is at the latest message

When a new message arrives on a phone, the Console SHALL follow it smoothly
only if the reader is already at the latest message. Otherwise, it SHALL
preserve the reading position and leave unread navigation available.

#### Scenario: A new message arrives while the owner is reading on a phone

- **WHEN** the owner is already at the latest message
- **THEN** the transcript follows the new message smoothly
- **WHEN** the owner is reading older history
- **THEN** the transcript preserves the reading position and keeps unread
  navigation available

#### Scenario: A conversation contains unread messages

- **WHEN** the selected transcript has messages after the Console-side read
  cursor
- **THEN** the unread divider appears before the first unread message
- **AND** compact controls let the owner jump to the beginning or latest
  message without changing the existing cursor rules

