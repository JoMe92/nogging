## ADDED Requirements

### Requirement: A live ticket page and the Board stay current

When a live update changes a ticket page's live state, the page SHALL
redraw the "Nächster Schritt" card together with the release section, so
the card's summary and primary control follow the live state; while an
action runs, the redrawn controls SHALL stay disabled until it ends. The
Board SHALL apply an answer of its roadmap, sessions or delivery reads only
when that read was started after the one whose answer it shows.

#### Scenario: The step changes while the page is open

- **WHEN** a ticket page shows "ready to release" and a live update reports the work as running
- **THEN** the card shows the running step and offers no enabled release control

#### Scenario: A live update during an action

- **WHEN** a live update arrives while the owner's release action runs
- **THEN** the card's and the release section's controls stay disabled until the action ends

#### Scenario: Board answers out of order

- **WHEN** two Board polls start their extra reads and the older reads answer after the newer ones
- **THEN** the Board keeps showing the newer answers

### Requirement: A full waiting record keeps dismissals of rows that still wait

When an owner's waiting record passes its bound of 500 entries or 64 KiB,
the host SHALL drop expired deferrals first, then entries whose key is no
row of the waiting list built from the reads the Console already holds,
then the oldest entries. A dismissal SHALL start no read; without a held
attention answer the host SHALL drop the oldest entries after the expired
deferrals.

#### Scenario: Junk keys in a full record

- **WHEN** an owner's full record holds dismissals of 300 rows that still wait and 200 keys that name no row, and a new dismissal arrives
- **THEN** every dismissal of a row that still waits stays in the record

#### Scenario: No held attention answer

- **WHEN** the record is full and the Console holds no attention answer
- **THEN** the expired deferrals and then the oldest entries leave, as before, and no read is started

### Requirement: A waiting return time names its zone

A return time SHALL be an ISO 8601 date and time with `Z` or a numeric
offset; any other value SHALL be refused with `400 bad_request` and
nothing stored.

#### Scenario: A return time with a zone

- **WHEN** a dismissal names the return time `2026-12-20T11:00:00+01:00` within the seven-day bound
- **THEN** it is stored as the same instant in UTC

#### Scenario: A return time without a zone

- **WHEN** a dismissal names the return time `2026-12-20T10:00` or `2026-12-20`
- **THEN** it is refused with `400 bad_request` and the owner's record is unchanged
