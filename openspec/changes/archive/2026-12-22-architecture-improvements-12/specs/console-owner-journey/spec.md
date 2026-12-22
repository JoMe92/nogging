## ADDED Requirements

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
