# console-identifier-boundaries Specification

## Purpose
TBD - created by archiving change console-id-anchoring. Update Purpose after archive.

## Requirements

### Requirement: Console identifiers consume the entire input
The Console SHALL accept a shared Bead identifier, change name or session name only when the entire input conforms to its existing allowed characters and length, regardless of the matching method used by its caller. It SHALL NOT normalize trailing whitespace into a valid identifier.

#### Scenario: Valid identifiers remain valid
- **WHEN** a whole Bead ID, change name or session name satisfies its existing grammar and length limit
- **THEN** its shared validator accepts it

#### Scenario: Trailing whitespace is refused
- **WHEN** a valid shared identifier is followed by a newline, space, tab or carriage return
- **THEN** its shared validator refuses the entire value under prefix and whole-string matching

### Requirement: Other security-sensitive Console tokens consume the entire input
Console validators used to approve whole board keys, grant identifiers, commit identifiers and review hashes SHALL reject trailing whitespace before the value is used, while preserving valid formats. Substring redaction and line-oriented extraction SHALL retain their intended semantics.

#### Scenario: Invalid grant identifier is rejected before filesystem access
- **WHEN** a grant identifier with a trailing newline is submitted
- **THEN** the grant is refused before a grant path is accessed

#### Scenario: Invalid tokens do not pass validation
- **WHEN** a valid board key, plan commit, comparison commit or review hash has trailing whitespace
- **THEN** the relevant validator refuses it or treats it as invalid rather than accepting a prefix

#### Scenario: Redaction remains a substring operation
- **WHEN** text contains an email address amid surrounding text
- **THEN** the Console still redacts the address without requiring the whole text to be an address
