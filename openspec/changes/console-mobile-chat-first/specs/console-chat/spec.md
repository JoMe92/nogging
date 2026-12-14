## ADDED Requirements

### Requirement: The phone conversation prioritizes transcript reading

The Console conversation view SHALL make the bounded transcript the primary
reading surface on phone widths while retaining clear session context, unread
navigation, and a route back to the Console. It SHALL preserve the existing
conversation route, desktop layout, authenticated read-only transcript
boundary, and message safety rules.

#### Scenario: An owner opens a conversation on a phone

- **WHEN** an owner opens a supported conversation at a 360 CSS pixel viewport
- **THEN** the ordered messages use the available viewport without horizontal
  scrolling
- **AND** session identity, runtime, current availability or freshness, unread
  state, and a way back remain visible or directly reachable
- **AND** the conversation remains read-only

#### Scenario: A new message arrives while the owner reads history on a phone

- **WHEN** the owner is reading older messages and the transcript updates
- **THEN** the visible reading position remains stable
- **AND** a compact unread affordance reports the new messages and returns to
  the latest message when selected

#### Scenario: The phone viewport changes while a conversation is open

- **WHEN** browser controls or the on-screen keyboard change the available
  viewport height
- **THEN** the message region adjusts without hiding the session header,
  unread navigation, or route back
- **AND** it does not create a second page-level scroll area
