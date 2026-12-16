## ADDED Requirements

### Requirement: A waiting-list dismissal never hides what the host did not store

For an enrolled owner, a row the owner dismisses or defers SHALL stay
hidden only while the host holds that entry. When the save fails and no
later read of the owner's entries succeeds, the list SHALL show the entries
it showed before the click and SHALL say that the change could not be
saved.

#### Scenario: The save and the read-back fail

- **WHEN** an enrolled owner dismisses a row, the save answers 500 and the following read of the owner's entries answers 503
- **THEN** the row is shown again with the warning that the change could not be saved
- **AND** the count includes the row

#### Scenario: The save fails and the read-back succeeds

- **WHEN** a save answers 500 and the following read of the owner's entries answers 200
- **THEN** the list shows the host's entries

### Requirement: The host bounds a waiting record's return times

The host SHALL refuse a return time that is not after the time of the
request or is more than seven days after it, with the existing
`400 bad_request` refusal and nothing stored. When the owner's record
passes its bound of 500 entries or 64 KiB, the host SHALL drop deferrals
whose time has passed before it drops the oldest other entries. A single
entry beyond its own key, revision or size bound SHALL be refused as today.

#### Scenario: A deferral far in the future or in the past

- **WHEN** a dismissal request names a return time eight days ahead, or one minute ago
- **THEN** it is refused with `400 bad_request` and the owner's record is unchanged

#### Scenario: A full record

- **WHEN** an owner's record holds 500 entries, some of them deferrals whose time has passed, and a new dismissal arrives
- **THEN** the expired deferrals are dropped first and the live dismissals stay

### Requirement: A notification tap always reaches the waiting list

A notification tap SHALL open the waiting list also when the open Console
window is not controlled by the service worker, by focusing that window or
else opening a new one at the waiting list.

#### Scenario: A notification is tapped beside an uncontrolled window

- **WHEN** the Console is open in a window the service worker does not control and the owner taps a notification
- **THEN** the Console's waiting list is shown in a focused window
