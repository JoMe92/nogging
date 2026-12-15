## ADDED Requirements

### Requirement: A read computes its shared inputs once and keeps its output

Within one `nogg` call, the session records of a directory, the list of
secret environment values and the canonical repository state SHALL each be
computed once and reused while their sources are unchanged, including changes
the call makes itself. Every `nogg api` verb SHALL give byte-identical output
apart from its generation time, and the secret scrubber SHALL return identical
text for every input. `nogg api version` SHALL NOT read session records.

#### Scenario: Console output is unchanged

- **WHEN** `nogg api sessions`, `health`, `graph`, `discoveries`, `attention`, `tickets`, `roadmap` and `ticket` run on the same fixtures with a fixed clock before and after the change
- **THEN** their JSON is byte-identical, including text that holds every known secret shape, a private key block, a `name=value` secret and an address

#### Scenario: The scrubber is unchanged on any text

- **WHEN** the old and the new secret scrubber run on generated text and on real-shaped notes
- **THEN** they return identical strings

#### Scenario: A record written during the call is seen

- **WHEN** a call writes a session record and later lists the records of the same directory
- **THEN** the later listing includes the new state of that record

#### Scenario: A secret set during the call is still redacted

- **WHEN** a call adds a secret-named environment variable after it has already redacted text
- **THEN** text redacted afterwards has that variable's value replaced

#### Scenario: The version read leaves session records alone

- **WHEN** `nogg api version` runs
- **THEN** it opens no file in the session store
