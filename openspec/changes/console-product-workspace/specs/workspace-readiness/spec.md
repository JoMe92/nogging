## ADDED Requirements

### Requirement: Complete the mobile and accessible owner journey

The complete owner workflow SHALL remain usable by keyboard and touch across the documented widths and both themes, including long content, offline recovery, focus after navigation and live updates.

#### Scenario: An owner starts on desktop and replies on a paired phone

- **WHEN** an owner starts on desktop and replies on a paired phone
- **THEN** the draft, decision and feature links remain usable with no horizontal page overflow or hidden focused action

### Requirement: Upgrade and recover an installed workspace without losing owner data

Packed installation, update and rollback SHALL preserve owner data, user edits and existing defaults, report incompatible capabilities and prevent partially migrated state from replaying actions.

#### Scenario: An upgrade stops between storage migration and restart

- **WHEN** an upgrade stops between storage migration and restart
- **THEN** the previous records remain readable or exportable and no request or release replays automatically

### Requirement: Prove the product journey on a disposable install and paired phone

Release evidence SHALL identify the build, tested device, observed outcomes and unverified cases. The report SHALL preserve owner-only sign-off and use a disposable installation with explicit external testing consent.

#### Scenario: A required provider, device or approval is unavailable

- **WHEN** a required provider, device or approval is unavailable
- **THEN** the row remains explicitly unverified and no substitute screenshot counts as acceptance
