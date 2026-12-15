## ADDED Requirements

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
