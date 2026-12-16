## ADDED Requirements

### Requirement: The diff read hides common credential files

The diff read SHALL treat a changed file named `credentials.json`,
`.npmrc`, `.netrc` or `.pypirc`, or a file ending in `.p12` or `.pfx`, in
any directory, as sensitive, in addition to the paths it already hides:
the file is listed with its counts and without its content, as for every
other sensitive path.

#### Scenario: A credential file in a Bead's work

- **WHEN** a Bead's commits add `config/credentials.json`, `.npmrc` and `certs/client.p12`
- **THEN** the diff read lists the three files as sensitive and returns no line of their content

#### Scenario: A renamed credential file stays hidden

- **WHEN** a later commit of the Bead renames `credentials.json` to `settings.json`
- **THEN** the renamed file is still listed without its content
