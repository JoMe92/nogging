## ADDED Requirements

### Requirement: The integrity rule reads a diff by line feeds only

The test-integrity rule SHALL split the diff it inspects into lines at line
feeds only, removing a carriage return that ends a line. A line separator,
a paragraph separator, U+0085, a vertical tab, a form feed or a file
separator inside a changed line SHALL stay part of that line, so that it
neither hides nor invents a finding.

#### Scenario: A separator in an added line does not hide a removal

- **WHEN** a hunk of a test file adds a line that holds U+2028 and removes two assertions after it
- **THEN** the rule reports two fewer assertions in that file, as it does without the separator

#### Scenario: A separator in a removed line does not hide additions

- **WHEN** a hunk removes an assertion whose line holds U+2028 and adds two assertions after it
- **THEN** the rule counts the added assertions and reports no fewer assertions

#### Scenario: CRLF files count as before

- **WHEN** a test file with CRLF line endings loses one assertion
- **THEN** the rule reports one fewer assertion, as before
