## ADDED Requirements

### Requirement: A Pi search decision comes only from an enrolled owner device

Security note: approving or declining a Pi public search SHALL require the owner proof of a chat
send. The decision routes SHALL be `POST /api/v1/planner/pi-search/<id>/approve` and `/decline`,
below the owner cookie's path. They SHALL check the login, the CSRF token, the own `Origin` and
exactly one enrolled owner before the body allow-list and the approval rules. A POST to the former
`/api/v1/pi-search/<id>/approve` or `/decline` SHALL be refused with `owner_required` and decide
nothing.

#### Scenario: A logged-in browser without an enrolled device approves

- **WHEN** a request carries a valid login and CSRF token but no owner cookie
- **THEN** it is refused with 403 `owner_required`
- **AND** the waiting search stays undecided and no provider request is made

#### Scenario: The enrolled owner approves the exact query

- **WHEN** an enrolled owner approves with the displayed session and query
- **THEN** the search is approved once and exactly that query is released
- **AND** the request list, the broker socket, the Pi side and the provider adapter behave as before

#### Scenario: A foreign origin or an ambiguous owner is refused

- **WHEN** a decision carries a foreign `Origin`, or two owner cookies that name different owners
- **THEN** it is refused and decides nothing

#### Scenario: The old decision address decides nothing

- **WHEN** a client posts a decision to `/api/v1/pi-search/<id>/approve` with login and CSRF token
- **THEN** it is refused with `owner_required` and the search stays undecided
