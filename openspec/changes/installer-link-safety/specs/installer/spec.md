## ADDED Requirements

### Requirement: The installer never reads or writes through a link that leaves the repository

`init`, `update` and `remove` SHALL leave alone a path that resolves outside the repository's real
root, reading, creating and writing nothing there, recording nothing as installed and warning with its
name. A dangling link, a link loop and an unresolvable path SHALL be treated the same way, and a link
that stays inside the repository SHALL be followed as before. A refusal SHALL NOT change the exit status.

#### Scenario: A linked file outside the repository is not written

- **WHEN** `init` runs in a repository where `t3.json`, `.gitignore` or a managed file is a link to a file outside it
- **THEN** the outside file is unchanged and the link is still a link
- **AND** the run warns that the path was left unchanged and finishes

#### Scenario: A dangling link is not created through

- **WHEN** a path the installer writes is a link to a name that does not exist
- **THEN** no file is created at the link's target and the run warns

#### Scenario: A linked parent directory outside the repository

- **WHEN** a directory the installer writes under, such as `.claude/skills`, is a link to a directory outside the repository
- **THEN** nothing is created in that directory and the run warns

#### Scenario: A link that stays inside the repository still works

- **WHEN** a managed directory is a link to another directory inside the repository
- **THEN** the files are installed through it exactly as before and no warning is raised

#### Scenario: Remove does not rewrite through a link

- **WHEN** `remove` meets `.claude/settings.json` or `t3.json` as a link to a file outside the repository
- **THEN** the outside file is unchanged and the run warns
