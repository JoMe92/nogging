## MODIFIED Requirements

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

- **WHEN** `nogg bead checks <id>` runs while a compaction holds the collector lock
- **THEN** its tokens line is reported as for any busy store, and the rest of the check view is shown
