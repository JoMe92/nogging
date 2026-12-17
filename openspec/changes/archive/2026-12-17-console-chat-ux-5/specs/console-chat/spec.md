## ADDED Requirements

### Requirement: The conversation names why the agent cannot answer

The working line's place at the newest end of the conversation SHALL also name a usage limit, and a dialog waiting at the terminal while no question dialog is open, with a link to the session page. This line SHALL follow every rule of the working line, and an open question dialog SHALL keep its own line.

#### Scenario: The Orchestrator hit its usage limit

- **WHEN** the Orchestrator's session status is a usage limit
- **THEN** the conversation ends with one line saying the Orchestrator has reached a usage limit
- **AND** the line disappears when the status changes to working or idle

#### Scenario: A dialog waits at the terminal

- **WHEN** the session status is waiting for input and no question dialog is open in the conversation
- **THEN** the conversation ends with one line saying the agent waits for a confirmation at the terminal, with a link to the session page

#### Scenario: A question dialog is open

- **WHEN** the session status is waiting for input and the newest question dialog is unanswered
- **THEN** only the existing open-question line is shown

#### Scenario: The status repeats or is unknown

- **WHEN** later refreshes report the same usage limit, or no status
- **THEN** the line is not announced again, is not counted as unread and adds no transcript read
- **AND** for no status no line is shown
