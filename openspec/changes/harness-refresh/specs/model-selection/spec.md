## ADDED Requirements

### Requirement: Doctor notes a table that is due for review

`doctor` SHALL print a NOTE, never a failure, when the installed table's
`researched_at` date is older than `model_selection.review_after_days` in
`.nogging/config.json` (default 42 days). The NOTE SHALL give the date, the
age in days, and say that the table is reviewed in a planning session against
the vendors' current model lists. `doctor` SHALL NOT change the table. A
missing or unparsable `researched_at` SHALL be reported as unknown, not as
due.

#### Scenario: An old table is noted

- **WHEN** the installed table says `researched_at: 2026-10-19` and the clock reads 2026-12-10 with the default review age
- **THEN** doctor prints a NOTE naming 2026-10-19 and 52 days and its exit status is unchanged

#### Scenario: A recent table is quiet

- **WHEN** `researched_at` is within the review age
- **THEN** doctor prints no review NOTE
