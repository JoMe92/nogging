## ADDED Requirements

### Requirement: The phone conversation prioritizes transcript reading

The Console SHALL make the recorded Orchestration Agent conversation its phone
landing surface and SHALL make the bounded transcript the primary reading
surface on phone widths. It SHALL retain session context, unread navigation,
and a route back to the Console. The existing named conversation route, desktop
layout, authenticated read-only transcript boundary, and message safety rules
SHALL remain in effect.

#### Scenario: An owner opens the Console on a phone with a recorded conversation

- **WHEN** an owner opens the root route or #/chat at a 360 CSS pixel viewport
- **THEN** the Console opens the currently recorded orchestrator conversation
- **AND** ordered messages use the available viewport without horizontal scrolling
- **AND** session identity, runtime, availability or freshness, unread state, and a way back remain visible or directly reachable
- **AND** the conversation has no message composer or session control

#### Scenario: No recorded orchestrator conversation is available

- **WHEN** the root route opens and no supported recorded orchestrator conversation can be read
- **THEN** the Console shows a plain empty or unavailable state
- **AND** it does not start a session, read a terminal pane, or expose another session's transcript

#### Scenario: A named conversation link is opened

- **WHEN** an owner opens an existing #/chat/<name> link
- **THEN** the named recorded conversation opens as before
- **AND** transcript access remains authenticated, bounded and read-only

#### Scenario: A new message arrives while the owner reads history on a phone

- **WHEN** the owner is reading older messages and the transcript updates
- **THEN** the visible reading position remains stable
- **AND** a compact unread affordance reports the new messages and returns to the latest message when selected

#### Scenario: The phone viewport changes while a conversation is open

- **WHEN** browser controls change the available viewport height
- **THEN** the message region adjusts without hiding the session header, unread navigation, or route back
- **AND** it does not create a second page-level scroll area
