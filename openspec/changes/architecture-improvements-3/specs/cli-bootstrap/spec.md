## ADDED Requirements

### Requirement: The launcher's caches stay bounded

The CLI launcher SHALL keep at most 24 compiled entries and 256 rendered-help
entries in its cache directory. A cache hit SHALL mark its entry as used, and a
write that leaves more entries than the bound SHALL remove the least recently
used ones. A missing, concurrently removed or unwritable entry SHALL NOT fail
the call. The call SHALL then compile or render as without a cache.

#### Scenario: Many worktrees do not grow the cache past its bound

- **WHEN** `nogg` runs from 30 different checkouts in turn
- **THEN** the cache directory holds at most 24 compiled entries, and the entries for the most recently used checkouts are still present

#### Scenario: An oversized cache is pruned

- **WHEN** the cache directory already holds more entries than the bound from an earlier release
- **THEN** the next call that writes an entry leaves at most the bound, keeping the most recently used

#### Scenario: Concurrent pruning is harmless

- **WHEN** two `nogg` calls prune the same cache at the same time, or one removes an entry the other is about to read
- **THEN** both calls print their normal output and exit with their normal code
