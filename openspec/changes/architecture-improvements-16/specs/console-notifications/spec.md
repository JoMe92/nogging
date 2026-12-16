## ADDED Requirements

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
