## ADDED Requirements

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
