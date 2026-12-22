# console-owner-journey Specification

## Purpose
TBD - created by archiving change architecture-improvements-10. Update Purpose after archive.

## Requirements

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

### Requirement: Diff comments reach the reject note without hidden characters

A diff comment's text SHALL lose hidden characters by the Console's one
hidden-character rule when it is saved, read back from the browser and
quoted, keeping line feeds and tabs; a line or paragraph separator SHALL
become a line feed. A comment's path SHALL be shown as one line without
hidden characters.

#### Scenario: A pasted comment holds hidden characters

- **WHEN** an owner saves a comment holding a zero-width space and a line separator and then opens "Ergebnis zurückweisen"
- **THEN** the prefilled note holds the comment without the zero-width space, with the separator as a new quoted line
- **AND** the note passes the reject note check

### Requirement: The changes page says when comments are unavailable

When the changes page cannot key comments, because the ticket has no plan
commit or its read failed, the page SHALL say that comments are unavailable
and why, and SHALL NOT offer its lines as commentable.

#### Scenario: No plan commit

- **WHEN** an owner opens the changes of a ticket that has no plan commit
- **THEN** the page shows the diff and a line saying comments are unavailable for this ticket, and no line takes a comment

### Requirement: The guide names the pages the phone bar shows

Each link of the first-run guide SHALL name its page as the phone bar or
the More drawer names it and SHALL open the address that entry opens. The
acceptance step SHALL lead to "Wartet auf dich".

#### Scenario: A new owner follows the last step

- **WHEN** a new owner presses the guide's acceptance link
- **THEN** the link reads "Wartet auf dich öffnen" and the waiting list opens with its phone bar entry marked current

### Requirement: The plan read stops reading at its bound

The plan read SHALL read each Git answer only up to the bound it keeps and
SHALL then end that Git process, so the memory a plan read uses does not
grow with the size of a file on `develop`. The file list SHALL keep its
refusal of an over-long list, and the answer, its cuts and its marks SHALL
NOT change.

#### Scenario: A very large file in a change

- **WHEN** `develop` holds a 190 MB `design.md` in a change and the owner opens its plan
- **THEN** the plan read answers with the design cut and marked as today
- **AND** the reading process holds at most a few MiB of that file at any time

### Requirement: The Console server refuses hidden characters by the one rule

The Console server SHALL refuse a ticket's create title, create
description and move reason, and a planner source path, when they hold a
hidden character of the one Console rule (Unicode `Cc`, `Cf`, `Zl`, `Zp`),
each field keeping the line-feed and tab choices `nogg` makes for it,
before any `nogg` call. No value refused before this requirement SHALL
become accepted.

#### Scenario: A control character in a ticket title

- **WHEN** a direct request to the Console creates a ticket whose title holds a C1 control character or DEL
- **THEN** the Console refuses it as a bad request and no `nogg` call starts

#### Scenario: A description with line feeds and tabs

- **WHEN** a ticket is created with a description holding line feeds and tabs and no other hidden character
- **THEN** the description is accepted as before

#### Scenario: A hidden character in a planner path

- **WHEN** the planner asks for a source path holding DEL, a C1 character, U+2028 or U+200B
- **THEN** the Console refuses it as `bad_path` without starting `nogg`

### Requirement: German pages confirm and explain in German

A Console page SHALL take its default confirmation question and its Roadmap
move reasons from the message table in the page's language, keeping the
change names and evidence a reason names. Each message key SHALL be written
once per catalog.

#### Scenario: Sending a result back on a German page

- **WHEN** the owner sends a result back on a page shown in German
- **THEN** the confirmation asks its question in German

#### Scenario: A refused Roadmap move on a German page

- **WHEN** the owner tries a Roadmap move that would run a change before one it depends on
- **THEN** the reason is German and names both changes and the evidence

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
