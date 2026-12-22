# console-resilience Specification

## Purpose
TBD - created by archiving change architecture-improvements-5. Update Purpose after archive.

## Requirements

### Requirement: A Console action always ends visibly

A Console action SHALL end with a result or an error the page shows, and
SHALL never leave its control busy. A failed request for the token or the
action SHALL end as a network error. A failed status read SHALL be retried
with the same action up to three times in a row, after which the page SHALL
say that the action may still be running. A retried form SHALL reuse its
idempotency key.

#### Scenario: A dropped connection on submit

- **WHEN** the request that starts an action fails at the network
- **THEN** the action ends as a network error, the page shows it and the button is enabled again

#### Scenario: One failed status read

- **WHEN** one status read of a running action fails and the next answers that it is done
- **THEN** the action ends `done` with the same action ID

#### Scenario: The status cannot be read

- **WHEN** three status reads of a running action fail in a row
- **THEN** the page says the action may still be running, names the ticket and enables the button again

#### Scenario: A retry is not a second action

- **WHEN** the owner submits the same form again after a failed submit
- **THEN** the request carries the same idempotency key as the first

### Requirement: Console pages read fresh data after an idle period

A polling Console page outside the chat and the automation view SHALL run at most one read at a
time, SHALL read at once when its tab becomes visible, SHALL ignore an answer
older than one it already shows and SHALL give up on a read after a bound.
When the server's last good read is older than its idle window, it SHALL wait
up to a bound for the refresh it starts before it answers with old data.

#### Scenario: The tab comes back

- **WHEN** a polling page's tab becomes visible after being hidden
- **THEN** the page reads once at once, and it read nothing while hidden

#### Scenario: Overlapping reads

- **WHEN** a page's timer fires while a read it started after an action is still running
- **THEN** only one request is in flight, and an answer that started earlier never replaces a newer one

#### Scenario: A read hangs

- **WHEN** a read gets no answer within the bound
- **THEN** the page shows the existing failure text and the next read can start

#### Scenario: The server was idle

- **WHEN** no browser asked for longer than the idle window and a request arrives
- **THEN** the server answers with the refreshed data if the refresh ends within the bound, and with the old data marked stale otherwise
