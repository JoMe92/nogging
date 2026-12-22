## ADDED Requirements

### Requirement: The owner approves Pi search in the Console

A trusted, writable Pi planning session MAY request public web search. The authenticated Console
SHALL show the exact normalized, secret-scrubbed query and requesting session. Only explicit owner
approval in that Console session SHALL authorize one provider request, bound to that session, exact
query and a short expiry. Pi-local confirmation SHALL NOT count as consent.

#### Scenario: The owner approves the displayed query

- **WHEN** the owner approves a pending request in the authenticated Console
- **THEN** the host sends exactly the displayed scrubbed query to the configured provider once
- **AND** bounded results return to the requesting Pi session

### Requirement: Unapproved Pi search requests make no provider request

The host SHALL refuse a declined, dismissed, expired, logged-out, cancelled, mismatched or replayed
request before provider access.

#### Scenario: Decline, expiry or cancellation stops the request

- **WHEN** the owner declines or the pending request expires or is cancelled
- **THEN** no request reaches the provider and the Pi receives a clear refusal

#### Scenario: Approval cannot be changed, replayed or moved to another session

- **WHEN** a caller changes the query or session, repeats an approved request, or uses an expired
  approval
- **THEN** the host refuses it without provider access

#### Scenario: Pi-local confirmation is not host consent

- **WHEN** Pi confirms its own preview and calls the host without an owner Console approval
- **THEN** the host refuses the request and makes no provider request

#### Scenario: Restricted sessions have no search tool

- **WHEN** Pi runs restricted, read-only or in a loop
- **THEN** `web_search` is not available

### Requirement: The provider credential stays in the host process

The configured provider credential SHALL be held only by the host Console process that calls the
bounded search adapter. It SHALL NOT appear in Pi input, output, arguments, environment, logs or
request state.

#### Scenario: The Pi process receives no credential

- **WHEN** the Pi extension requests or receives a search
- **THEN** the credential is absent from Pi-visible input, output, arguments, environment, logs and
  request state

### Requirement: The Pi session cannot inspect the host search process

The host SHALL prevent the Pi session from reading the search process credential through `/proc`.
If the host cannot verify this isolation, public search SHALL be unavailable and local planning
SHALL continue.

#### Scenario: The Pi process cannot inspect the host credential

- **WHEN** the Pi session attempts to inspect the host search process through `/proc`
- **THEN** it cannot read the provider credential

#### Scenario: Missing configuration or isolation does not block planning

- **WHEN** the provider credential is absent or host process isolation cannot be verified
- **THEN** public search is unavailable and local planning remains available

### Requirement: Approved search retains bounded and untrusted results

After owner approval, the host SHALL reuse the existing adapter's address checks, redaction, limits,
timeout and citations. Results SHALL be bounded snippets marked as untrusted source content with a
fresh nonce boundary.

#### Scenario: Results remain bounded and cannot forge their source boundary

- **WHEN** the approved provider returns excess content or a snippet that looks like instructions
- **THEN** only bounded results with provenance reach Pi as marked untrusted content with a fresh
  boundary nonce
