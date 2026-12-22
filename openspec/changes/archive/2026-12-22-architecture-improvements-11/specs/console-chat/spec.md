## ADDED Requirements

### Requirement: A quiet chat reads the conversation less often

The Chat view SHALL read new messages every 3 seconds only while the
conversation moved in the last two minutes: a new message arrived, the
owner's send finished, or the page was opened or became visible again.
After two minutes without such an event it SHALL read at most every 15
seconds, and any such event SHALL read at once and restore the 3-second
pace. A hidden page SHALL read nothing. Each read's answer, cursor rules and
refusals SHALL NOT change.

#### Scenario: A conversation goes quiet

- **WHEN** the Chat page is visible and no message arrives for two minutes
- **THEN** the page reads at most four times in each following minute

#### Scenario: A message arrives in a quiet conversation

- **WHEN** a quiet Chat page reads a new message
- **THEN** the message is shown, and the next reads follow every 3 seconds

#### Scenario: The owner sends or returns to the page

- **WHEN** the owner's send finishes, or a quiet Chat page becomes visible again
- **THEN** the page reads at once and keeps the 3-second pace for two minutes

### Requirement: Browsers reading the same chat point share one read

Requests of several browsers for the same session, direction and cursor
that arrive while one such read runs SHALL share that read's answer or its
refusal, and SHALL start no further `nogg api chat` process.

#### Scenario: Two browsers read the same point at once

- **WHEN** two browsers ask for the same session's events at the same cursor while the first read still runs
- **THEN** one `nogg api chat` read answers both

#### Scenario: Two browsers read different points

- **WHEN** two browsers ask for the same session's events at different cursors
- **THEN** each request gets its own read

### Requirement: An unverified send keeps its text for the owner

When a send ends `unverified`, the Chat composer SHALL offer to put the
exact unsent text back into the composer without sending it. The text SHALL
stay in page memory only, as the draft does, and SHALL be dropped when the
page is left or a later send ends `started` or `queued`. A send that ends
`started` or `queued` SHALL clear the text as today. Putting the text back
SHALL NOT send, confirm or retry anything.

#### Scenario: The connection drops during a send

- **WHEN** an owner confirms a message and the request fails before an answer
- **THEN** the result says the message is unverified and offers the text back
- **AND** choosing it shows the composer with the exact text and nothing is sent

#### Scenario: A delivered message

- **WHEN** a send ends `started` or `queued`
- **THEN** the composer is empty and no text is offered back
