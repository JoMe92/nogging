## ADDED Requirements

### Requirement: Enrol an owner and resume private planning drafts on paired devices

Chat history SHALL be private to an enrolled owner and repository across paired devices. Login alone SHALL confer no access to another owner's chat. Drafts SHALL be searchable, renameable and archivable without creating an execution issue or taking the planning lock.

#### Scenario: A second device signs in without a pairing grant

- **WHEN** a second device signs in without a pairing grant
- **THEN** it cannot enumerate chats, and a paired device can resume the same draft without creating a ticket

### Requirement: Have a streamed read-only planning conversation with Pi

Pi SHALL support streaming, interruption, transparent model choice and bounded read-only tools in a dedicated chat context. The Planner SHALL have no implementation, approval or orchestration authority.

#### Scenario: A prompt or tool result requests a write or orchestrator instruction

- **WHEN** a prompt or tool result requests a write or orchestrator instruction
- **THEN** the chat can explain the request but no command, planning lock, Bead, agent message or write occurs

### Requirement: Resume the exact conversation after interruption and manage its lifetime

The workspace SHALL resume only the recorded conversation, reconcile interrupted turns and deduplicate retries. Owners SHALL be able to fork, export and permanently remove private drafts independently of formal plans.

#### Scenario: Two tabs resend the same message after a restart

- **WHEN** two tabs resend the same message after a restart
- **THEN** one turn appears and no provider session is silently replaced or charged twice

### Requirement: Attach selected project evidence and files to an idea

The owner SHALL be able to inspect, attach and remove supported files, screenshots and project references. The client SHALL disclose model limitations and reject unsafe, oversized or inaccessible material before submission.

#### Scenario: A selected file is outside the project or embeds an instruction

- **WHEN** a selected file is outside the project or embeds an instruction
- **THEN** the reader declines out-of-scope paths and treats all accepted material as quoted evidence

### Requirement: Guide a feature discussion while preserving free chat

The Planner SHALL offer reversible guided questions and free discussion, record explicit decisions and retain unanswered questions. A skill suggestion SHALL never count as authorisation.

#### Scenario: The owner chooses Decide later and reopens the chat

- **WHEN** the owner chooses Decide later and reopens the chat
- **THEN** the question stays open, no suggestion is recorded as consent and free discussion continues

### Requirement: Use Claude Code as a separately selected planning client

The workspace SHALL offer Claude Code only when the selected adapter meets the same read-only and continuity guarantees. Changing providers SHALL require explicit consent to any transferred context.

#### Scenario: The selected Claude client cannot prove read-only tool scope

- **WHEN** the selected Claude client cannot prove read-only tool scope
- **THEN** it is unavailable and the existing Pi chat remains intact

### Requirement: Use Codex as a separately selected planning client

Codex planning SHALL bind an exact thread and a supported account. An unavailable client SHALL remain disabled with an explanation and no implicit provider substitution.

#### Scenario: A recorded Codex thread is missing after restart

- **WHEN** a recorded Codex thread is missing after restart
- **THEN** the client offers an explicit new fork and never opens a recent unrelated conversation
