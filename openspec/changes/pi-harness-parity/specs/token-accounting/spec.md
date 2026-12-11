## MODIFIED Requirements

### Requirement: Normalize authoritative runtime usage

The system SHALL collect source-reported usage for supervised Claude, Codex,
Antigravity and Pi sessions, including:

- bead-less planning and orchestrator sessions;
- exact-conversation resumes.

It SHALL expose inclusive input, output, cache read and write, thinking and
provider totals, with source, version and semantics evidence. Cached tokens
and thinking subsets MUST NOT be added twice. Unsupported counters SHALL
remain unknown rather than zero.

For Pi the source SHALL be the session file of the record's `pi_session_id`,
found by that ID under the effective Pi session root and never by recency:

- Every entry with a `usage` object SHALL count once, identified by session ID
  and entry ID: assistant messages, `usage` entries of any `kind`, and the
  usage of `compaction` and `branch_summary` entries, on every branch of the
  session tree.
- A file whose header names `parentSession` SHALL NOT count an entry whose ID
  the parent file holds.
- An unparseable last line SHALL be skipped and read on a later collection.
- The file SHALL be the record's `pi_session_file`, else the one file the
  fallback resolver finds by ID.
- Its model SHALL be the response model, else the requested model, together
  with the provider.
- The usage that a `specialist` tool result reports in
  `details.nogging_usage` SHALL count once, as specialist usage of the parent
  session, identified by the tool call.

#### Scenario: Overlapping Codex streams
- **WHEN** a rollout contains per-response usage plus turn/thread summaries and token-count events for the same work
- **THEN** consumption is charged once using the supported authoritative stream and exact source identities

#### Scenario: Claude repeated streaming records
- **WHEN** multiple assistant blocks repeat or revise usage for the same request/message
- **THEN** one effective supported snapshot contributes, cache TTL/iteration breakdowns are not added again, and an incompatible revision is diagnosed

#### Scenario: Antigravity command versus inference usage
- **WHEN** `/usage` returns zero command usage or account quota data without evidence for the target conversation
- **THEN** the collector does not treat it as complete conversation accounting
- **AND** supported collection requires exact-conversation usage/model evidence, verified with nonzero supervised inference

#### Scenario: Missing or inconsistent numeric data
- **WHEN** a source omits cache-write counters or reports incompatible totals
- **THEN** the missing field is unknown and inconsistency appears in coverage diagnostics without fabricated totals

#### Scenario: A Pi session is counted once from its own file
- **WHEN** a supervised Pi session's file holds three assistant messages with usage, and collection runs twice
- **THEN** exactly three usage facts exist, each with the provider and response model
- **AND** cache reads are not added to input a second time

#### Scenario: A Pi session without a recorded ID is not guessed
- **WHEN** a Pi record has no `pi_session_id`
- **THEN** collection reports the session as unsupported and reads no other session file

#### Scenario: Specialist usage is attributed to the parent
- **WHEN** the parent session file holds a `specialist` tool result with `details.nogging_usage`
- **THEN** that usage is counted once under the parent session and its Bead

#### Scenario: Cache warming is counted

- **WHEN** a Pi session file holds a `usage` entry of kind `cache_warm` and one of an unknown kind
- **THEN** both are counted once as usage of that session

#### Scenario: A fork does not count its parent twice

- **WHEN** a Pi session file names a `parentSession` and repeats entries of the parent file
- **THEN** each repeated entry is counted once in total

#### Scenario: A cut-off last line is read later

- **WHEN** collection runs while the last line of a Pi session file is incomplete, and again after it is complete
- **THEN** that entry is counted once, on the second collection

