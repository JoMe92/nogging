## ADDED Requirements

### Requirement: The Orchestrator asks the Product Owner through the chat

The Orchestration Agent SHALL ask the Product Owner in plain conversation text, with numbered choices when it offers choices, and SHALL NOT open a runtime question dialog that only a terminal can answer. The Claude Orchestrator's launch settings SHALL deny the question dialog tool, and its launch prompt SHALL state the rule. Where a runtime offers no way to switch such a dialog off, the launch prompt rule SHALL apply and the documentation SHALL say so.

#### Scenario: The Orchestrator needs a decision with options

- **WHEN** the Orchestrator needs the Product Owner to choose between options
- **THEN** it writes the question and numbered options as an ordinary message
- **AND** the Product Owner's one-tap chat reply reaches it as a normal message

#### Scenario: The Claude Orchestrator tries the question dialog

- **WHEN** the Claude Orchestrator launched with its profile calls the question dialog tool
- **THEN** the call is refused by its settings and no terminal dialog opens
