## ADDED Requirements

### Requirement: The Console server and every Console script use the one hidden-character rule

Every Console server module and Console script that cleans or refuses
hidden characters in owner-facing, audited or agent-bound text SHALL take
them from the one Console module of the hidden-character rule (Unicode
`Cc`, `Cf`, `Zl`, `Zp`). Each place SHALL keep its own line-feed, tab,
replace-or-refuse and length choices, SHALL treat a format character as it
treats a control character, and MAY refuse more than the rule but never
less.

#### Scenario: A format character in a planner's artifact

- **WHEN** a planner artifact, an interview answer, a draft, a transfer brief or planner context holds U+202E, U+200B, U+FEFF or the tag character U+E0041
- **THEN** the Console server removes or replaces it as that place removes a control character, and none of them reaches the owner's screen or the agent

#### Scenario: An audit line

- **WHEN** a value written to the Console's audit log holds a format character
- **THEN** the audit line holds it replaced as a control character is replaced

#### Scenario: A refusing script still refuses

- **WHEN** a ticket title, a reject note or a Board reason typed in the Console holds a format character or a line separator
- **THEN** the Console refuses it before sending, as it refuses a control character

#### Scenario: A stricter place stays stricter

- **WHEN** a public search query holds a private-use character
- **THEN** it is refused as before

#### Scenario: Ordinary text is unchanged

- **WHEN** the Console server and scripts handle text that holds no hidden character
- **THEN** their answers and refusals equal those before this change

#### Scenario: One definition in the Console

- **WHEN** the Console server modules and Console scripts that clean owner-facing or agent-bound text are inspected
- **THEN** none of them defines its own set of control or format characters, apart from the listed places that clean no such text

### Requirement: The ticket review text loses separators with other hidden characters

Where the ticket review module removes hidden characters from text it
returns, it SHALL remove them through the shared Python rule, line and
paragraph separators included.

#### Scenario: A separator in a review excerpt

- **WHEN** a review text the module returns holds U+2028, U+2029 or U+200B
- **THEN** none of them is in the returned text
