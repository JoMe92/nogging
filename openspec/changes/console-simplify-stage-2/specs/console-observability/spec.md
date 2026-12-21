## MODIFIED Requirements

### Requirement: A Pi search card posts only the displayed decision

Freigeben SHALL post exactly the displayed session and query. Ablehnen SHALL post an empty body at once,
with no confirmation, because declining is the safe direction and the request expires anyway. Both SHALL
use the owner-gated decision path with this session's CSRF token, and a refusal SHALL be shown as text.
The card SHALL never decide on its own, on a timer or on a repaint.

#### Scenario: The owner approves

- **WHEN** the owner taps Freigeben on a card
- **THEN** the Console posts `{session, query}` exactly as displayed to
  `/api/v1/planner/pi-search/<id>/approve` with the CSRF token, and nothing else

#### Scenario: The owner declines

- **WHEN** the owner taps Ablehnen
- **THEN** the Console posts `{}` to `/api/v1/planner/pi-search/<id>/decline` with the CSRF token
- **AND** no native dialog is shown

#### Scenario: A device that is not enrolled

- **WHEN** a decision is refused with `owner_required`
- **THEN** the card shows the refusal text and the request stays undecided
