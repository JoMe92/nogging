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

### Requirement: A notification is triggered by a new waiting row

The notifier SHALL decide what is new from the rows of the waiting list,
built by the same rules the list and the phone count use, not from the raw
attention items. A row that was not there in the previous read, or whose
revision changed, is new; an item that adds or changes no row SHALL NOT
trigger a push. A new row that asks the owner to act SHALL notify devices
that chose "Braucht dich" or "all"; any other new row only devices that
chose "all".

#### Scenario: A record that adds no row

- **WHEN** a further stopped-session signal appears for a Bead that already has a row, and nothing else changes
- **THEN** no device is notified

#### Scenario: A new row that only informs

- **WHEN** a new row appears that does not ask the owner to act
- **THEN** devices that chose "all" are notified and devices that chose "Braucht dich" are not

### Requirement: A notification shows the owner's waiting count

The summary a device reads after a push SHALL count, for that device's
owner, the waiting rows left visible after the owner's own dismissals and
deferrals, and the notification SHALL show that number, the number the
phone bar shows beside "Wartet auf dich". The push payload SHALL stay
empty, the text SHALL stay a German count, and the notifier SHALL NOT wake
a delivery or ticket read the Console does not already hold.

#### Scenario: Many records collapse into few rows

- **WHEN** the attention read holds 86 owner items that the waiting list shows as 22 rows, and the owner dismissed 2 of them
- **THEN** the summary for that owner's device counts 20 and the notification says "Wartet auf dich: 20"

#### Scenario: No browser has the Console open

- **WHEN** a subscription exists and no browser reads the delivery or ticket answers
- **THEN** the notifier starts no delivery or ticket read of its own

### Requirement: The operator names the push contact

`console.notifications_contact` SHALL name the contact in every push
authorisation the Console signs when it is a `mailto:` address or an
`https:` URL without credentials, of at most 256 characters, with no
space or control character. Unset or any other value SHALL keep the
Nogging project URL. `nogg api version` SHALL report the valid value as
`notifications_contact`, or `null`; nothing else of the configuration
reaches the Console for it. The value SHALL be read when the Console
starts.

#### Scenario: A configured contact

- **WHEN** `console.notifications_contact` is `mailto:ops@example.org` and the Console sends a push
- **THEN** the authorisation's contact is `mailto:ops@example.org`

#### Scenario: An invalid contact

- **WHEN** `console.notifications_contact` is `http://example.org` or holds a space
- **THEN** `nogg api version` reports `null` and the push authorisation names the Nogging project URL

### Requirement: A push contact needs a host and is checked where it is signed

A `console.notifications_contact` value SHALL be used only when it is a
`mailto:` address with a non-empty local part, one `@` and a host name, or
an `https:` URL with a host name, an optional port from 1 to 65535 and no
credentials or backslash. `nogg api version` SHALL report any other value
as `null`. The Console SHALL apply the same rule to the value it receives
before it signs, and SHALL name the Nogging project URL for any value the
rule refuses.

#### Scenario: A contact without a host

- **WHEN** `console.notifications_contact` is `mailto:@`, `mailto:a@` or `https://:443`
- **THEN** `nogg api version` reports `null`
- **AND** the push authorisation names the Nogging project URL

#### Scenario: The Console receives a contact it refuses

- **WHEN** the Console is given the contact `https://\evil`
- **THEN** its push authorisation names the Nogging project URL

#### Scenario: A valid contact reaches the authorisation

- **WHEN** the version answer names `mailto:ops@example.org` and the Console starts
- **THEN** the push authorisation it signs names `mailto:ops@example.org`

### Requirement: A push contact is plain ASCII with a plain mailbox name

`nogg api version` and the Console SHALL refuse a
`console.notifications_contact` value that holds any character outside
printable ASCII or a backslash, so both read every character alike. A
`mailto:` local part SHALL consist only of letters, digits, `.`, `_`, `+`
and `-`, at most 64 characters. A refused value SHALL be reported as
`null` by `nogg api version`, and the Console SHALL name the Nogging
project URL for it, also when it receives such a value from its version
answer.

#### Scenario: A byte order mark in the contact

- **WHEN** the contact is `mailto:` followed by U+FEFF and `ops@example.org`
- **THEN** `nogg api version` reports `null`
- **AND** the Console's rule refuses it too

#### Scenario: Address syntax in the mailbox name

- **WHEN** the contact is `mailto:a,b@example.org` or `mailto:<a>@example.org`
- **THEN** `nogg api version` reports `null`

#### Scenario: The Console receives a refused contact

- **WHEN** the Console starts with a version answer naming `mailto:a,b@example.org`
- **THEN** its push authorisation names the Nogging project URL

#### Scenario: A role mailbox with a plus

- **WHEN** the contact is `mailto:push+console@example.org`
- **THEN** both rules accept it and the push authorisation names it
