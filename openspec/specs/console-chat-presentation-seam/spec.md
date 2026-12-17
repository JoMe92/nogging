# console-chat-presentation-seam Specification

## Purpose
TBD - created by archiving change architecture-improvements-19. Update Purpose after archive.

## Requirements

### Requirement: Chat time presentation survives separation

The Console SHALL preserve its existing localized transcript time, local-day and message-group presentation when the presentation rules are separated from the transcript panel.

#### Scenario: Source times and days render as before
- **WHEN** a transcript contains messages with valid source times in the reader's locale and time zone
- **THEN** the panel shows the same short and accessible full times, today, yesterday and date labels as before

#### Scenario: Missing or invalid source time
- **WHEN** a message has no usable source time
- **THEN** the panel retains its existing unavailable-time presentation without inventing a time

#### Scenario: Grouping remains unchanged
- **WHEN** consecutive messages are rendered from the same or different senders at and around the grouping interval
- **THEN** their existing byline grouping and accessible sender information remain unchanged

#### Scenario: Installed Console has the presentation module
- **WHEN** the Console is installed or updated from the shipped payload
- **THEN** chat loads with the same presentation and no missing module
