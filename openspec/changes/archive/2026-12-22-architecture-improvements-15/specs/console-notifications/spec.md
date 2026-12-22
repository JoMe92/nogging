## ADDED Requirements

### Requirement: The operator names the push contact

`console.notifications_contact` SHALL name the contact in every push
authorisation the Console signs when it is a `mailto:` address or an
`https:` URL without credentials, of at most 256 characters, with no
space or control character. Unset or any other value SHALL keep the
Nogging project URL. `nogg api version` SHALL report the valid value as
`notifications_contact`, or `null`; nothing else of the configuration
reaches the Console for it. The value SHALL be read when the Console
starts.

#### Scenario: A configured contact

- **WHEN** `console.notifications_contact` is `mailto:ops@example.org` and the Console sends a push
- **THEN** the authorisation's contact is `mailto:ops@example.org`

#### Scenario: An invalid contact

- **WHEN** `console.notifications_contact` is `http://example.org` or holds a space
- **THEN** `nogg api version` reports `null` and the push authorisation names the Nogging project URL
