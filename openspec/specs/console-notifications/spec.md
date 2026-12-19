# console-notifications Specification

## Purpose
What a tap on a Console notification opens, so the person lands on the card that asked for them.

## Requirements

### Requirement: A notification tap lands on the newest card

A tap on a waiting notification SHALL open Wartet auf dich with its newest visible card open and in
view. A reply notification SHALL keep opening the orchestrator conversation. The push SHALL keep its
empty payload, and the summary SHALL keep giving counts only. The service worker SHALL focus and
navigate an open Console window.

#### Scenario: A tap with the Console open

- **WHEN** the Console is open in a window and the owner taps a waiting notification
- **THEN** that window is focused and shows Wartet auf dich with the newest card open and in view

### Requirement: A cold start routes only to an allow-listed pending target

When the service worker has to open a new window, it SHALL first store the target as a pending
target. At start the Console SHALL take a pending target once. It SHALL route there only for one of
the two allowed targets, less than two minutes old, from its start address, and SHALL drop any other
value. No API answer SHALL be stored.

#### Scenario: A cold start

- **WHEN** no Console window is open and the owner taps a waiting notification, and the phone opens
  the Console at its start address
- **THEN** the Console routes once to Wartet auf dich with the newest card open
- **AND** the pending target is gone afterwards

#### Scenario: A foreign pending target

- **WHEN** the stored pending target is any address other than the two allowed ones, or is older than
  two minutes
- **THEN** the Console ignores it, deletes it and opens its start page
