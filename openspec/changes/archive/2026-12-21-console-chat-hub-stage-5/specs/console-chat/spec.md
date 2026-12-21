## ADDED Requirements

### Requirement: The newest message stays reachable however far the reader paged

Every transcript position between the oldest loaded message and the newest known message SHALL be
loaded or inside one marked missing range, however far the reader paged. "Zur neuesten Nachricht" and
the new-message pill SHALL bring the newest message into view, re-reading the bounded latest snapshot
when it is not loaded; the jump SHALL NOT move the device's read cursor.

#### Scenario: A reader pages far up a very long conversation and a message arrives

- **WHEN** the reader loads older pages until the browser has dropped the newest messages out of its
  1000, and a new message then arrives
- **THEN** one missing range from the end of the loaded messages up to the newest message before the
  new one is shown with "Load missing messages"
- **AND** filling it page by page leaves no position unaccounted for between the loaded messages

#### Scenario: Zur neuesten Nachricht after deep paging

- **WHEN** the newest message is outside the loaded messages and the reader taps "Zur neuesten Nachricht"
- **THEN** the latest snapshot is read and its newest message is shown at the end
- **AND** the device's read cursor is unchanged and any range between it and the snapshot stays marked missing

#### Scenario: The latest snapshot cannot be read

- **WHEN** that read fails
- **THEN** the loaded messages stay as they were and the history error with its retry is shown

#### Scenario: A short conversation

- **WHEN** no message lies outside the loaded messages
- **THEN** "Zur neuesten Nachricht" moves to the end as before and reads nothing
