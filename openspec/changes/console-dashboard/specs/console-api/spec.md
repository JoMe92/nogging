## ADDED Requirements

### Requirement: `nogg api insights` returns the Dashboard's history in one document

`nogg api insights` SHALL print one stage-one envelope with a `work` section and a `usage_history`
section. It SHALL have a schema, an example under `schemas/console-api/v1/` and a minor version
bump. Each series SHALL be by UTC day from its own floor. The range figures SHALL be given for each
of `30d`, `90d` and `all`. The whole call SHALL finish within 18 seconds.

#### Scenario: One read serves every range

- **WHEN** the answer is read
- **THEN** it holds the daily series and the range figures for `30d`, `90d` and `all`

### Requirement: Insights sources fail on their own

Each insights section SHALL name, for every source it used, the state (`fresh`, `stale`,
`unavailable`, `absent` or `partial`), the `as_of` time and, when not fresh, a `reason`. A source
that fails SHALL affect only its own figures. Beads SHALL be read only with `bd --readonly --sandbox`
with Dolt auto-start off.

#### Scenario: Dolt is down

- **WHEN** the Dolt server does not answer
- **THEN** the Bead figures read `unavailable` with reason `dolt_unreachable`, the git and test
  figures still answer, and nothing starts Dolt

### Requirement: Reading tokens does not disturb usage collection

The token store SHALL be read under the shared non-blocking read lease on `collector.lock`, for every
Dolt call of the read. While the collector holds the lock, the token figures SHALL be served from the
cache as `stale` with reason `busy`, and the store SHALL NOT be touched. A token read SHALL stop after
6 seconds and count as failed.

#### Scenario: The collector is busy

- **WHEN** a usage collection holds `collector.lock`
- **THEN** the token figures are the cached ones, marked `stale` with reason `busy`, and no Dolt call
  is made on the store

### Requirement: The insights cache is private and is the only write

The only files that `nogg api insights` and `nogg api work-record` write SHALL be their cache under
`$XDG_CACHE_HOME/nogging/console-insights/<checkout key>/`, in a `0700` directory with `0600` files.
A cache file that fails its allow-list SHALL be ignored and rebuilt, never trusted. Deleting the
cache SHALL lose nothing but time.

#### Scenario: A tampered cache file

- **WHEN** the git cache holds a field outside its allow-list
- **THEN** the file is ignored and rebuilt, and that field reaches no answer

### Requirement: The git cache holds commit facts and no person

The git cache SHALL hold, per commit, the SHA, the cleaned subject, the Bead token and the production
and test lines, and never an author name or address. Git SHALL be read over branches, remotes and
tags. A rebased or cherry-picked copy SHALL count once. The cache SHALL be refreshed only when the
hash of `git for-each-ref` moves.

#### Scenario: No author is stored

- **WHEN** the git cache is filled
- **THEN** it contains no author name and no e-mail address

### Requirement: Commit counting is budgeted and resumes

One read SHALL count new commits for at most 6 seconds. Commits not counted yet SHALL make the commit
figures `partial`, with the counted and the total number, and the next read SHALL go on from there.

#### Scenario: A large history is counted in steps

- **WHEN** 3,400 commits are uncounted and a read can count 1,200 within its budget
- **THEN** the commit figures are `partial` with 1,200 of 3,400, and the next read continues from
  there

### Requirement: The token cache follows the collector

The token cache SHALL hold the reduced figures per Bead, per runtime and UTC day, and per model, with
floors, partial runtimes, pending batches and the collector's `last_success_at`. It SHALL be read
again from the store only when that time moves.

#### Scenario: Nothing new was collected

- **WHEN** `last_success_at` has not moved since the cache was filled
- **THEN** the read takes the token figures from the cache and makes no Dolt call

### Requirement: Insights answers carry no person

No `insights` or `work-record` answer SHALL hold `owner`, `created_by`, `assignee` or an author. A
session SHALL carry only `name`, `agent`, `requested_model`, `reasoning_effort`, `selection_tier`,
`role`, `bead_id`, `planning_id`, `state`, `started_at`, `ended_at` and the first line of
`exit_reason`, at most 200 characters.

#### Scenario: A session record with a prompt

- **WHEN** a session record holds its kickoff prompt and working directory
- **THEN** neither reaches the answer

### Requirement: Insights text is cleaned like ticket text

Every free-text field of an `insights` or `work-record` answer SHALL pass the cleaning of the ticket
answers. That means the redactor, the secret scrubber, removal of control characters, and
`<address>` for an e-mail address. It SHALL be returned as plain text, never as markup.

#### Scenario: An address in a commit subject

- **WHEN** a commit subject contains an e-mail address
- **THEN** the answer shows `<address>` in its place

### Requirement: `nogg api work-record` returns one Bead's work

`nogg api work-record <id>` SHALL print one Bead's commits, its session records on this host, its
known tokens and its test time per stage, each with its source state. It SHALL have a schema and an
example. A Bead with no usage event SHALL have no token figures, which is not the same as zero.

#### Scenario: A Bead without usage

- **WHEN** a Bead has session records but no usage event
- **THEN** its token figures are absent and marked as no usage event

### Requirement: A work-record read is checked and bounded

An id that does not match the Bead id pattern SHALL be the error `unknown_ticket` (exit 1) and SHALL
start no process. The Console SHALL check the id before it asks `nogg`. It SHALL run at most four
`work-record` reads at once, and further ones SHALL be told to try again.

#### Scenario: A malformed id

- **WHEN** `nogg api work-record '../x'` runs
- **THEN** it answers `unknown_ticket`, and no `bd`, `git` or Dolt process starts

### Requirement: The operator-terminal test lives apart from the dashboard

The operator-terminal test and the secret file-mode check SHALL live in a module of their own. That
module is used by `nogg api caller`, the Console's bind, login and service, and the retired
dashboard's `service disable`. Deleting the dashboard's modules SHALL NOT change any caller class.

#### Scenario: The operator at a login terminal

- **WHEN** the operator runs `nogg api caller` from a login shell
- **THEN** the caller class is `operator`, as before the move

### Requirement: The operator-terminal test keeps its conditions

The test SHALL require that no proven or unproven supervised session runs the process, that stdin is
a terminal, that no ancestor is the shared tmux or herdr server, and, where the host runs systemd,
that the process is in a logind session scope. Each refusal SHALL name the condition that failed.

#### Scenario: A pane on the shared session server

- **WHEN** `nogg console login` runs in a pane of the shared tmux server
- **THEN** it is refused with the same reason as before the move

#### Scenario: A systemd-run pseudo-terminal

- **WHEN** `nogg console --bind 100.101.102.103` runs under `systemd-run --user --pty`
- **THEN** it is refused because its cgroup is not a login session scope
