## ADDED Requirements

### Requirement: A live update keeps the ticket's release disclosure

When a live update redraws a ticket page's release section, the section
SHALL stay inside its disclosure with the same summary, id and in-page
link target, and SHALL stay open or closed as the owner left it; only its
content SHALL follow the live state.

#### Scenario: A collapsed release section on the phone

- **WHEN** the release section is collapsed and a live update changes the live state
- **THEN** the section stays collapsed under its summary
- **AND** opening it shows the content for the new live state

#### Scenario: An open release section

- **WHEN** the owner opened the release section and a live update arrives
- **THEN** the section stays open and the in-page link still leads to it

### Requirement: A dismissal within the bound builds no waiting rows

A waiting dismissal that leaves the owner's record within its bound of 500
entries and 64 KiB SHALL NOT build the waiting rows from the Console's
held answers; a dismissal that passes the bound SHALL keep the eviction
order it has today.

#### Scenario: A record with room

- **WHEN** an owner with 10 stored entries dismisses a row
- **THEN** the entry is stored and no held answer is read to build rows

#### Scenario: A full record

- **WHEN** an owner's record holds 500 entries and a new dismissal arrives
- **THEN** dismissals of rows that still wait are kept before junk keys, as today
