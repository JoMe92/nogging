## ADDED Requirements

### Requirement: The diff read follows a file's earlier names in the Bead's branch

While the diff read builds a Bead's work from the Bead's branch, it SHALL
also read the names each changed file had in the branch's commits, and
SHALL list a file without its content when any of those names is
sensitive. When that history cannot be read in full, the files it could not
follow SHALL be listed without their content.

#### Scenario: A credential file renamed on the branch

- **WHEN** a Bead's branch adds `credentials.json` in one commit and renames it to `settings.json` in the next, and the branch still exists
- **THEN** the diff read lists `settings.json` as sensitive with its counts and returns no line of its content

#### Scenario: The same work after the merge

- **WHEN** the branch is gone and the diff read uses the commits that carry the Bead's token
- **THEN** the renamed file is listed without its content, as before

#### Scenario: An ordinary rename on the branch

- **WHEN** a Bead's branch renames `docs/a.md` to `docs/b.md` and changes a line
- **THEN** the diff read shows `docs/b.md` with its diff as before

#### Scenario: The history read fails

- **WHEN** reading the branch's history of names fails or reaches its bound
- **THEN** the files it could not follow are listed without content and the answer keeps its shape
