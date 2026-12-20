# console-chat-optimistic-send Specification

## Purpose
TBD - created by archiving change console-chat-optimistic-send. Update Purpose after archive.

## Requirements

### Requirement: Immediate optimistic chat message
The Console SHALL show a validated outgoing chat message immediately as the owner's display-only message on a single send tap, before delivery confirmation, while keeping the field editable and closing the phone keyboard. It SHALL not show a sent notice.

#### Scenario: Request is still in flight
- **WHEN** the owner taps send on a valid draft and the request has not answered
- **THEN** the message appears immediately as the owner's and the field remains editable without a success notice

### Requirement: Quiet ambiguity and definite failures

The Console SHALL show no warning text for accepted but unconfirmed or otherwise ambiguous delivery; it MAY show a subtle non-alarming mark that clears on transcript confirmation. If the transcript has not shown an unconfirmed text 90 seconds after the answer, the entry SHALL offer a small icon button to send it again by hand, which posts once with the same idempotency key as the first attempt; the key is kept in page memory only. Only a definite send failure SHALL show a compact self-clearing failure notice, and the attempted text SHALL remain available for explicit retry without overwriting subsequent edits.

#### Scenario: Delivery remains unconfirmed
- **WHEN** the send is accepted without confirmation or its response is lost after posting
- **THEN** no unconfirmed warning or automatic resend appears

#### Scenario: Send definitely fails
- **WHEN** the send is refused, the session is known gone, an HTTP error occurs, or a pre-post step fails
- **THEN** a compact notice clears itself and the attempted text remains in the field or is available for one-tap resend

#### Scenario: The owner sends an unconfirmed text again
- **WHEN** an unconfirmed text is still not in the transcript after 90 seconds and the owner taps the resend button
- **THEN** one post carries the first attempt's idempotency key
- **AND** a text that had already reached the session is not delivered twice

#### Scenario: Within the first 90 seconds
- **WHEN** an unconfirmed text is younger than 90 seconds
- **THEN** no resend button is shown

### Requirement: Authoritative reconciliation and at-most-once automatic behavior
Optimistic entries SHALL NOT change transcript sender attribution, create receipts or trigger delivery. The existing sender and receipt rules SHALL remain authoritative. An eligible new transcript owner row SHALL replace at most one matching optimistic entry without a duplicate; entries SHALL be isolated by session and attempts. The Console SHALL NOT automatically resend or post again on polling, rendering or a second tap while a send is in flight.

#### Scenario: Transcript confirms an outgoing message
- **WHEN** a new transcript row classified as the owner confirms the outgoing message
- **THEN** that row replaces one matching optimistic entry and no duplicate is displayed

#### Scenario: Similar rows and simultaneous sends
- **WHEN** old, other-session, agent or input rows, or repeated identical outgoing texts are read while sends settle
- **THEN** unrelated rows are not consumed or reclassified and each eligible new owner row settles at most one entry
