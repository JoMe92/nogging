## ADDED Requirements

### Requirement: The diff read stops reading at its bound

The diff read SHALL read each Git answer only up to the bound it keeps
and SHALL then end that Git process, so the memory a diff read uses does
not grow with the size of a changed file. It SHALL still recognize Git's
rename-limit warning from a bounded part of the error output. The answer,
its cuts, its marks, its hidden files and its refusals SHALL NOT change.

#### Scenario: A very large changed file

- **WHEN** a Bead's work adds a 100 MB text file and the owner opens its changed files
- **THEN** the diff read answers with that file cut and marked as today
- **AND** the reading process holds at most a few MiB of that file at any time

#### Scenario: Git skips rename detection

- **WHEN** Git warns that rename detection was skipped while the diff read lists the changes
- **THEN** the files are hidden as today
