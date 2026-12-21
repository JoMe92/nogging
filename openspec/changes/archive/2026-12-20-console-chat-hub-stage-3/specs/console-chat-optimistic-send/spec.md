## MODIFIED Requirements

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
