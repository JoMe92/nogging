## ADDED Requirements

### Requirement: Pi search approvals are cards of Wartet auf dich

Each waiting Pi public-search request SHALL be a card at the top of the Wartet list and SHALL count
in the Wartet entries' number. The card SHALL show the requesting session, the exact query as text
and its expiry, and SHALL offer Freigeben and Ablehnen….

#### Scenario: A search request waits

- **WHEN** one Pi search request waits and the attention list has two rows
- **THEN** Wartet shows the search card first and the Wartet entries show the number 3
- **AND** the card shows the session and the exact query as text

### Requirement: A Pi search card posts only the displayed decision

Freigeben SHALL post exactly the displayed session and query. Ablehnen… SHALL ask one confirmation
naming the query and then post an empty body. Both SHALL use the owner-gated decision path with this
session's CSRF token, and a refusal SHALL be shown as text. The card SHALL never decide on its own,
on a timer or on a repaint.

#### Scenario: The owner approves

- **WHEN** the owner taps Freigeben on a card
- **THEN** the Console posts `{session, query}` exactly as displayed to
  `/api/v1/planner/pi-search/<id>/approve` with the CSRF token, and nothing else

#### Scenario: The owner declines

- **WHEN** the owner taps Ablehnen… and confirms
- **THEN** the Console posts `{}` to `/api/v1/planner/pi-search/<id>/decline`
- **AND** without the confirmation nothing is posted

#### Scenario: A device that is not enrolled

- **WHEN** a decision is refused with `owner_required`
- **THEN** the card shows the refusal text and the request stays undecided

### Requirement: A worker question is answered on its Wartet card

A waiting row for a blocked Lead SHALL show the Lead's question on the row itself, without opening
its details. The card SHALL show the question as text, up to four options as chips, an "Antworten…"
text field with its byte limit, and the row's existing Später and Erledigt für mich. A question that
waits for a terminal dialog SHALL be shown read-only with its reason.

#### Scenario: A blocked Lead asks

- **WHEN** a blocked Lead asks a question with the options "Ja" and "Nein"
- **THEN** its Wartet row shows the question and the chips "Ja" and "Nein" without opening details

#### Scenario: A terminal dialog question

- **WHEN** a session waits for an answer in a terminal dialog
- **THEN** its row shows the question as text with the reason, and no answer control

### Requirement: A question card posts the former answer only after confirmation

A chip or a sent text SHALL first show the existing confirmation, and only a confirmed answer SHALL
post `ticket.answer`. The request (fields, confirmation lines and idempotency key reuse) SHALL equal
the one the former answer form posted. Nothing SHALL be sent without a chosen option or a non-empty
text, and the card SHALL never resolve on a timer.

#### Scenario: The owner picks an option

- **WHEN** the owner taps "Ja" and confirms
- **THEN** the Console posts `ticket.answer` with the fields `session`, `instance`, `bead`,
  `observation`, `kind` `option` and `option` 1, byte for byte as the former form did
- **AND** a receipt replaces the card's controls

#### Scenario: An empty answer

- **WHEN** the owner opens Antworten… and sends an empty or blank text
- **THEN** nothing is posted and the field names the problem

#### Scenario: A retry of the same answer

- **WHEN** an answer's post fails and the owner sends the same answer again
- **THEN** the retry carries the same idempotency key

#### Scenario: Nothing resolves by itself

- **WHEN** a question card stays unanswered for an hour
- **THEN** no request is posted and the card is still shown

### Requirement: A result in review is judged on its Wartet card

A waiting row for a ticket at stage `review` SHALL show, without opening its details, each Bead's
pull request, CI state and test proof. It SHALL offer Prüfen, which opens the ticket's changes,
Annehmen, and Zurückgeben…. The reject SHALL stay disabled until its note meets the note rules.

#### Scenario: Reject needs a note

- **WHEN** the owner opens Zurückgeben… and the note is empty
- **THEN** the reject button is disabled and nothing is posted

#### Scenario: The evidence at a glance

- **WHEN** a ticket in review has one Bead with PR 77 and passing CI
- **THEN** its Wartet row shows PR 77, the CI state and the test proof without opening details

### Requirement: A review card posts only accept and reject

Annehmen SHALL post `ticket.accept` and Zurückgeben… SHALL post `ticket.reject`, each with the
confirmation and body the ticket page uses. The card SHALL post no other action: no send-back to a
planner or to Leads, no release and no merge. It SHALL say that merging happens on GitHub or through
the orchestrator, and its "Orchestrator fragen" SHALL only prefill the orchestrator's composer.

#### Scenario: A reject with a note

- **WHEN** the owner writes a note and confirms the reject
- **THEN** the Console posts `ticket.reject` with `{note}` only, and starts no planner and no Lead
- **AND** a retry of the same note reuses the idempotency key

#### Scenario: Only allow-listed actions

- **WHEN** the card's controls are pressed on a fixture ticket
- **THEN** every posted action is `ticket.accept` or `ticket.reject`, and each body equals the
  ticket page's body for the same input

#### Scenario: No merge in the Console

- **WHEN** the owner taps "Orchestrator fragen" on a review card for PR 77
- **THEN** the orchestrator conversation opens with a composer prefilled to ask for merging PR 77
- **AND** no message is sent and no action is posted
