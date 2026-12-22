# token-accounting Specification

## Purpose
Persist attributable token consumption and runtime from supervised agents so operators can compare actual models and task complexity across sessions.

## Requirements

### Requirement: Normalize authoritative runtime usage

The system SHALL collect source-reported usage for supervised Claude, Codex and Antigravity sessions, including bead-less planning/orchestrator sessions and exact-conversation resumes. It SHALL expose inclusive input, output, cache read/write, thinking and provider totals with source/version/semantics evidence. Cached tokens and thinking subsets MUST NOT be added twice. Unsupported counters SHALL remain unknown rather than zero. Pi support is deferred.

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

### Requirement: Preserve historical task and selection attribution

Each usage event SHALL retain project/session/runtime identity, applicable task/Bead/change or planning identity, role, actual provider/model, requested selection and effort provenance. Complexity SHALL be `routine`, `standard`, `complex` or `unknown`, with classification source and vocabulary/selection version where available. The system MUST NOT infer complexity from model or rewrite history from current task labels. Optional model-selection metadata SHALL use `selection_tier`; explicit launch complexity SHALL work independently of automatic selection.

#### Scenario: Optional tier and explicit complexity
- **WHEN** a launch has `selection_tier=complex` and explicit complexity `routine`
- **THEN** it refuses the disagreement before launch side effects

#### Scenario: Legacy session and changed table
- **WHEN** a legacy session lacks classification or today's model table differs from its launch table
- **THEN** missing complexity remains unknown and recorded historical selection remains intact

#### Scenario: Task or model transition
- **WHEN** a supervised session changes task or its observed model changes
- **THEN** new usage receives the known applicable attribution boundary and model, without guessing ownership for ambiguous intervals

#### Scenario: Resumes and child sessions
- **WHEN** a conversation resumes or child usage is separately available
- **THEN** prior usage is not charged again and each source event contributes once, with parent/child relationships preserved where proven

### Requirement: Automatic durable supervised collection

Collection SHALL be driven by host supervision and bounded refresh/recovery, with a final flush on terminal transitions and before cleanup. It SHALL not rely on agents remembering to report or require broader restricted-agent authority. A local failure SHALL preserve pending allowlisted facts and attribution durably, show degraded coverage, and allow the underlying user task to continue. Checkpoints SHALL advance only after durable ingestion, with idempotent replay and partial-line/rotation handling. Prompts, tool text and credentials MUST NOT enter the usage store or exports.

#### Scenario: Store failure and recovery
- **WHEN** Dolt becomes unavailable during collection
- **THEN** pending normalized facts are retained, status reports the failure, and later recovery imports them exactly once

#### Scenario: Crash around checkpoint update
- **WHEN** collection crashes after storing facts but before advancing the source cursor
- **THEN** replay produces the same counts without duplicate rows or lost events

#### Scenario: Cleanup with pending evidence
- **WHEN** cleanup would delete the only unpersisted attribution or source evidence
- **THEN** it preserves that evidence or refuses cleanup with an actionable remedy

#### Scenario: Restricted session
- **WHEN** a restricted agent runs
- **THEN** the host collects validated facts without granting the agent database credentials, remote access or arbitrary file authority

### Requirement: Runtime duration is separate from inference time

The system SHALL report supervised process runtime as observed segments including idle time and excluding restart downtime, with provisional live values and explicit partial evidence for unknown crash exits. Provider inference duration SHALL be separate. Window reports SHALL clip segment overlap without repeating whole-session runtime for every model row.

#### Scenario: Restart gap and model split
- **WHEN** a session runs ten minutes, stops twenty minutes, then runs five minutes across two models
- **THEN** its complete wall runtime is fifteen minutes, and model grouping does not multiply it

#### Scenario: Unobserved crash
- **WHEN** exit time cannot be established
- **THEN** duration is marked partial with the observed bound, rather than extended until the next collection

### Requirement: Spooled facts keep importing and a stalled import is visible

The collector SHALL import spooled batches oldest first, and one batch that
keeps failing SHALL NOT keep later batches from importing. A batch SHALL be
retried or, for a data error, quarantined, never dropped, and a store outage
SHALL NOT count against it. A drain pass SHALL stay within its budget.
`nogg token-usage status` SHALL report the oldest pending batch's age, and
`nogg doctor` SHALL warn when it exceeds 24 hours.

#### Scenario: A stuck batch does not block later batches

- **WHEN** the oldest spooled batch fails on every pass while the store accepts other batches
- **THEN** later batches import in order on the following passes
- **AND** the stuck batch is still retained, or quarantined with its reason if the failure is a data error

#### Scenario: An outage keeps every batch

- **WHEN** the store is unavailable for a whole pass
- **THEN** no batch is imported, quarantined or deleted, and no batch's failure count increases

#### Scenario: The pass budget bounds the first batch

- **WHEN** the drain budget is shorter than one batch's import
- **THEN** the pass ends within its budget plus one bounded store call, and the batch stays pending

#### Scenario: A stalled import is reported

- **WHEN** the oldest pending batch is more than 24 hours old
- **THEN** `nogg token-usage status` shows its age and `nogg doctor` prints a WARN naming `nogg token-usage collect`

#### Scenario: A backlog imports exactly once

- **WHEN** a backlog of spooled batches drains over several passes
- **THEN** every fact is stored once, and repeating the passes adds no rows

### Requirement: The usage store stays compact

The collector SHALL compact the local usage store under the collector lock when
its journal has grown by more than `token_usage_compact_mb` (default 128) since
the last compaction. A compaction SHALL keep every fact and every commit. A
pass SHALL start a compaction only when its remaining budget covers the
duration of the last compaction, and SHALL NOT cut a started compaction off.

#### Scenario: Growth past the threshold compacts the store

- **WHEN** an import leaves the journal more than the threshold above its size after the last compaction
- **THEN** the store is compacted before the collector lock is released
- **AND** every fact and every commit is still present afterwards, and a report over the same window gives the same result as before

#### Scenario: A short pass leaves the compaction for later

- **WHEN** a pass with less remaining budget than the last compaction took crosses the threshold
- **THEN** it does not start a compaction, and the next pass with enough budget does

#### Scenario: A reader during a compaction degrades only its tokens section

- **WHEN** `nogg api usage` runs while a compaction holds the collector lock
- **THEN** the tokens section is reported unavailable as for any busy store, and the quota section is shown

### Requirement: The store's size is visible and compaction can be requested

`nogg token-usage compact` SHALL compact the store on request and print its size
before and after. `nogg token-usage status` SHALL show the store's size and its
size after the last compaction. `nogg doctor` SHALL print a NOTE that names
`nogg token-usage compact` when the journal has grown by more than four times
the threshold.

#### Scenario: Explicit compaction reports the sizes

- **WHEN** the operator runs `nogg token-usage compact`
- **THEN** it prints the store's size before and after, and `nogg token-usage status` then shows the new size

#### Scenario: Doctor names the command for a large store

- **WHEN** the journal has grown by more than four times the threshold since the last compaction
- **THEN** `nogg doctor` prints a NOTE naming `nogg token-usage compact`, and prints nothing about it below that size

#### Scenario: A failed compaction changes nothing

- **WHEN** `dolt gc` fails during a compaction
- **THEN** the store keeps its facts and commits, the failure is reported, and the next import still succeeds

### Requirement: An operator drains the usage backlog with one command

`nogg token-usage collect --drain` SHALL import spooled batches until the spool
is empty, a store outage stops it, or it is interrupted. It SHALL keep the
collector's order and stall rules, compact at the threshold, and print progress
at most once every 10 seconds. An interrupted drain SHALL lose no batch and no
fact. Inside a supervised session other than the orchestrator, `--drain` SHALL
be refused before any store access.

#### Scenario: A backlog drains in one command

- **WHEN** the operator runs `nogg token-usage collect --drain` with several hundred spooled batches
- **THEN** every batch is imported exactly once, the spool is empty, and the store has been compacted at least once on the way

#### Scenario: An interrupted drain resumes

- **WHEN** a drain is interrupted between two batches and run again
- **THEN** the second run imports only the remaining batches, and no fact is stored twice

#### Scenario: An outage ends the drain without loss

- **WHEN** the store becomes unavailable during a drain
- **THEN** the drain stops, reports the outage, keeps every remaining batch, and counts no failure against any batch

#### Scenario: A Lead cannot drain the live store

- **WHEN** a supervised Lead session runs `nogg token-usage collect --drain`
- **THEN** it is refused before any store access, and the refusal names the operator or the orchestrator as the caller who may run it

### Requirement: Collection reads only what a transcript appended

For each Claude or Codex transcript, usage collection SHALL keep a cursor
with the file's identity and the byte offset after the last complete line it
consumed, and SHALL read only the lines after that offset, one at a time,
without holding the whole file in memory. It SHALL read from the start when
the file was replaced or shortened, or the cursor is missing or unreadable.

#### Scenario: A pass after an append reads only the new lines

- **WHEN** a transcript was collected and then gained a few lines
- **THEN** the next pass parses only those lines

#### Scenario: A partial last line waits

- **WHEN** a transcript ends in a line without a newline
- **THEN** that line is not consumed and the next pass reads it once it is complete

#### Scenario: A replaced or shortened file is read again

- **WHEN** a transcript at the same path has a different identity or first bytes, or is shorter than the cursor
- **THEN** the pass reads it from the start and adds no duplicate facts

### Requirement: Incremental collection yields the facts of a full read

The cursor SHALL be saved only after the facts it covers are durably spooled
and acknowledged, together with whatever context the runtime's adapter
carries from line to line. After any sequence of passes the collected facts
SHALL equal those of one full read of the final file.

#### Scenario: Passes with appends between equal one full read

- **WHEN** a transcript is collected three times with lines appended between the passes
- **THEN** the collected facts equal those of one full read of the final file

#### Scenario: Context from before the cursor is kept

- **WHEN** a Codex rollout named its model and effort before the cursor and a usage line follows after it
- **THEN** the fact for that line carries the same model and effort as in a full read

#### Scenario: A crash before the cursor is saved

- **WHEN** collection stops after spooling facts and before saving the cursor
- **THEN** the next pass reads from the old cursor and spools nothing new
