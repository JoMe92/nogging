## ADDED Requirements

### Requirement: Redaction takes time linear in its input

The rule that redacts a `name=value` secret in logs, command lines and excerpts
SHALL finish in time linear in the input length, whatever the text. A run of name
characters longer than the rule's bound SHALL be redacted whole, never skipped.
The copy of the rule shipped in `scripts/lib/loop_config.py` SHALL stay in step.

#### Scenario: A long run of name characters does not stall redaction

- **WHEN** redaction runs on 64 KiB made of `token` repeated with no separator
- **THEN** it returns within one second and the value after a following `=` is redacted

#### Scenario: Both copies of the rule agree

- **WHEN** the same text runs through the host rule and the `loop_config` rule
- **THEN** both redact the same assignments

### Requirement: Redaction treats pass and pwd as secret names

A `name=value` whose name is, or ends in a segment that is, `pass`, `pwd` or
`passphrase` SHALL be redacted like `password=`. A name that merely contains those
letters inside a longer word (`bypass`, `compass`) SHALL NOT be.

#### Scenario: A short password name is redacted

- **WHEN** a command line holds `DB_PWD=hunter2` or `pass=hunter2`
- **THEN** the value is replaced by the redaction marker

#### Scenario: A longer word is left alone

- **WHEN** a command line holds `bypass=1`
- **THEN** it is unchanged

### Requirement: A bare dist-tag after an at sign is not kept as a package tag

The Bead-note filter SHALL keep a numeric version after `@` (`nogging@3.7.0`) and
a dist-tag word only on a scoped package name (`@scope/name@beta`). A bare word
before `@` followed by `beta`, `next`, `rc`, `alpha`, `canary` or `latest` SHALL be
treated as an address and replaced.

#### Scenario: A mail-like name with a tag word is replaced

- **WHEN** a note holds `ops@beta` or `jo@rc`
- **THEN** the filtered text holds no such address

#### Scenario: A scoped package tag is kept

- **WHEN** a note holds `@scope/tool@beta` or `nogging@3.7.0`
- **THEN** both are kept
