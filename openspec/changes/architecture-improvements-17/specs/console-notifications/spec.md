## ADDED Requirements

### Requirement: A push contact is plain ASCII with a plain mailbox name

`nogg api version` and the Console SHALL refuse a
`console.notifications_contact` value that holds any character outside
printable ASCII or a backslash, so both read every character alike. A
`mailto:` local part SHALL consist only of letters, digits, `.`, `_`, `+`
and `-`, at most 64 characters. A refused value SHALL be reported as
`null` by `nogg api version`, and the Console SHALL name the Nogging
project URL for it, also when it receives such a value from its version
answer.

#### Scenario: A byte order mark in the contact

- **WHEN** the contact is `mailto:` followed by U+FEFF and `ops@example.org`
- **THEN** `nogg api version` reports `null`
- **AND** the Console's rule refuses it too

#### Scenario: Address syntax in the mailbox name

- **WHEN** the contact is `mailto:a,b@example.org` or `mailto:<a>@example.org`
- **THEN** `nogg api version` reports `null`

#### Scenario: The Console receives a refused contact

- **WHEN** the Console starts with a version answer naming `mailto:a,b@example.org`
- **THEN** its push authorisation names the Nogging project URL

#### Scenario: A role mailbox with a plus

- **WHEN** the contact is `mailto:push+console@example.org`
- **THEN** both rules accept it and the push authorisation names it
