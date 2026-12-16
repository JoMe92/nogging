## ADDED Requirements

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
