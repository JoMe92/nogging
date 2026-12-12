# console-observability Specification

## Purpose
Give the Product Owner a read-only overview of delivery, usage, health and decisions from the Console.

## Requirements

### Requirement: The Cockpit is the Console's start page

The Console SHALL have a Cockpit entry first in its navigation, followed by Overview, Board, Roadmap
and Settings. The Cockpit SHALL have the sub-pages "Today" (`#/cockpit`), "Usage", "Delivery",
"Discoveries" and "Release" (`#/cockpit/<name>` in lower case), linked from a submenu. `#/` SHALL open
"Today" and the Overview SHALL be served unchanged at `#/overview`. The Cockpit entry SHALL show the
number of `act` items of the "Needs you" list, and none at zero.

#### Scenario: The start page is the Cockpit

- **WHEN** a logged-in browser opens the Console at `#/`
- **THEN** it shows the "Today" page of the Cockpit and the navigation marks Cockpit as current

#### Scenario: The Overview keeps its content

- **WHEN** the browser opens `#/overview`
- **THEN** it shows the agents grouped by role exactly as the Overview did at `#/`

#### Scenario: The navigation counts what needs the Product Owner

- **WHEN** the "Needs you" list holds three `act` items and two `watch` items
- **THEN** the Cockpit entry shows the number 3

#### Scenario: An unknown sub-page is not found

- **WHEN** the browser opens `#/cockpit/unknown`
- **THEN** the Console shows its not-found page

### Requirement: `nogg api attention` lists what needs the Product Owner

`nogg api attention` SHALL derive on every read, storing nothing, the items that wait for the Product
Owner, with the kinds and levels of design Decision 3. Each item SHALL have a kind, a level (`act` or
`watch`), the time since when it holds, a title and a target (a Console address or a checked pull
request link). Items SHALL be ordered `act` first, then oldest first, at most 100 with the total.
"Today" SHALL list them with level, title, age and link, and say in words when nothing waits.

#### Scenario: A session waiting for input comes first

- **WHEN** one Lead's live status is `needs_input` and one Bead without the `discovery` label is blocked
- **THEN** the first item is `session-needs-input` with the session's address as target, and the
  blocked Bead follows as `bead-blocked`

#### Scenario: A plan waits for release

- **WHEN** a human ticket is at stage `plan-review`
- **THEN** an item `plan-awaits-release` names the ticket and targets its ticket page

#### Scenario: An item disappears with its fact

- **WHEN** a ticket at stage `review` is accepted and the list is read again
- **THEN** its `result-awaits-review` item is gone, and nothing was written to clear it

#### Scenario: An unsigned report of an active change is listed

- **WHEN** `docs/acceptance/2026-12-12-board-filters.md` has an empty `Signed-off-by:` line and the
  change `board-filters` is not archived
- **THEN** an item `acceptance-unsigned` names the report; an unsigned report of an archived change is
  not listed

#### Scenario: A diverged develop is reported

- **WHEN** local `develop` is 4 commits ahead of and 19 behind `origin/develop`
- **THEN** an item `develop-diverged` says both numbers

#### Scenario: The list is capped

- **WHEN** 140 items hold
- **THEN** 100 are listed and the total says 140

#### Scenario: Nothing waits

- **WHEN** no item holds
- **THEN** "Today" says in words that nothing waits for the Product Owner

### Requirement: Observability verbs are read-only, bounded and degrade per section

The `nogg api` verbs `attention`, `health`, `usage`, `delivery`, `discoveries` and `release` SHALL
change no state, finish within 8 seconds and answer in sections, each available or `unavailable` with
an error code; a failing source SHALL affect only its own section. They SHALL run no `git fetch`, no
provider probe and no agent; their only network call SHALL be `gh` through a private cache with a
10-second timeout. Each SHALL have a published schema and example.

#### Scenario: One failing source does not fail the page

- **WHEN** `gh` is not installed and `nogg api delivery` is read
- **THEN** it exits 0, its pull-request sections are `unavailable` with `gh_unavailable`, and its test
  and sync sections answer

#### Scenario: No fetch, no probe

- **WHEN** any of the six verbs is read
- **THEN** no `git fetch`, no provider probe and no agent process is started

#### Scenario: The examples satisfy their schemas

- **WHEN** the published example of each verb is checked against its schema
- **THEN** every example is valid

### Requirement: Observability reads are shared and paced

The Console SHALL read each observability verb through one refresher shared by every browser, only
while a browser looked within the last 5 minutes, at most once per interval: `attention` 30 s, `health`
15 s, `usage`, `delivery` and `discoveries` 60 s, `release` 120 s. A failed read SHALL keep the last
good answer, marked stale with its age; with no good answer yet the page SHALL show the error and the
command to try.

#### Scenario: Browsers share one read

- **WHEN** three browsers show "Today" for one minute
- **THEN** `nogg api attention` runs at most twice in that minute

#### Scenario: A failed read keeps the last answer

- **WHEN** a read of `nogg api health` fails after a good one
- **THEN** the health panel shows the last good answer marked stale with its age

### Requirement: The health panel shows the host, tests, loops, pause, sessions and sync

`nogg api health` SHALL report the sections of design Decision 4: host load and memory, test slots
with holders, queue and the last nightly run, loops with next and last failed run, a global pause,
sessions per role and live status, and local `develop` against `origin/develop` with the age of the
last fetch. "Today" SHALL show each section as a line with a level `ok`, `watch`, `act` or `unknown`,
and SHALL change nothing in the state it reads.

#### Scenario: A busy host is marked

- **WHEN** the 1-minute load is 6 on 4 cores
- **THEN** the host line is at level `watch`

#### Scenario: Slot holders are named by stage

- **WHEN** one heavy slot is held by a `bead` stage for 3 minutes and two runs wait
- **THEN** the tests line shows the holder's stage and age and a queue of 2

#### Scenario: A pause is shown with its end

- **WHEN** a global pause holds until 2026-12-14T08:00
- **THEN** the pause line says so with that time

#### Scenario: Loops are only read

- **WHEN** the health panel is shown for a host with one paused loop
- **THEN** the loop's definition and host state are unchanged afterwards

### Requirement: The usage page shows quota windows and tokens without probing

`nogg api usage` SHALL report per harness each quota window with used share, reset time and the
observation's age from local observations only; a harness that would need a probe SHALL be
`not_sampled` with the command that samples it, and stale or unknown SHALL never show as zero. It SHALL
report tokens for the UTC day and 7 days per runtime and model and the top 10 Beads. The page SHALL
show tokens, never a currency amount.

#### Scenario: A window is shown with its reset

- **WHEN** Codex's weekly window is 62 % used and resets on 2026-12-15
- **THEN** the Usage page shows Codex weekly at 62 % with that reset time and the observation's age

#### Scenario: Unknown is not zero

- **WHEN** Claude has no statusline capture
- **THEN** Claude's windows are shown as unknown with the hint to install the capture, not as 0 %

#### Scenario: Pi is not probed

- **WHEN** the Pi snapshot is older than its freshness limit
- **THEN** no probe runs, and Pi is shown with the snapshot's age or as not sampled with the command

#### Scenario: No currency

- **WHEN** the Usage page is shown
- **THEN** it shows token counts and window shares and no currency amount

### Requirement: The delivery page shows pull requests, CI and tests

`nogg api delivery` SHALL report the open pull requests against `develop` with check state and Bead
token, the last 10 merged, the check state on `develop`, the 7-day test-run trend per stage and the
sync state, reading pull requests through one `gh` list call cached for 60 seconds. An open pull
request against `develop` with failing checks SHALL become an `act` item `ci-failing` of
`nogg api attention`, read from the same cache.

#### Scenario: Open pull requests with their checks

- **WHEN** two pull requests are open against `develop`, one passing and one failing, the failing one
  titled "fix(loop): keep the slot [SPEC-ab12]"
- **THEN** the Delivery page lists both with their check state and links the second to ticket
  `SPEC-ab12`

#### Scenario: A failing pull request needs the Product Owner

- **WHEN** an open pull request against `develop` has failing checks
- **THEN** "Today" lists a `ci-failing` item targeting the pull request link, and the attention read
  made no `gh` call of its own

#### Scenario: Many browsers, one `gh` call

- **WHEN** the Delivery page is read twice within 60 seconds
- **THEN** `gh` ran once

### Requirement: The discoveries page lists pending discoveries read-only

`nogg api discoveries` SHALL list the discovery Beads that `nogg discoveries` counts as pending: those
blocked first, then open and in progress, then closed and awaiting planning review, each with id,
title, status, change, age and its latest discovery note cut to 600 bytes, and the count per group.
The page SHALL filter by group and change, link each Bead to its ticket page, and offer no control
that acknowledges or changes a discovery.

#### Scenario: Blocking discoveries come first

- **WHEN** two discoveries are blocked and five are closed awaiting review
- **THEN** the page lists the two blocked ones first and shows the counts 2 and 5

#### Scenario: Nothing is acknowledged from the Console

- **WHEN** the Discoveries page is open
- **THEN** it has no control that acknowledges, closes or edits a discovery

### Requirement: The Roadmap shows the ready frontier and the flow

`nogg api roadmap` SHALL report per change the task Beads ready, in work, blocked, waiting and closed,
per open task Bead its open blockers, and a `flow` section (tickets per stage, Beads closed in 7 days,
oldest in-progress age), leaving its existing fields unchanged. The Roadmap view SHALL show the flow
on top, a "Ready now" line per change, and for a waiting Bead the Beads it waits for, linked.

#### Scenario: Ready now

- **WHEN** a change has two ready Beads and one waiting for both
- **THEN** its "Ready now" line lists the two, and the third says it waits for them

#### Scenario: The flow line

- **WHEN** 5 Beads were closed in the last 7 days and two human tickets are at stage `in-work`
- **THEN** the flow line shows 5 closed in 7 days and 2 tickets in work

#### Scenario: Existing roadmap fields are unchanged

- **WHEN** a client reads the roadmap fields it read before this change
- **THEN** they have the same names and values

### Requirement: The release page is a checklist without a verdict

`nogg api release` SHALL report the checks of design Decision 10: the latest tag and commits since
by type, the `[Unreleased]` changelog lines, changes ready to archive, each active change's acceptance
report state, CI and sync of `develop`. The page SHALL show each check with a level and "N of M checks
pass", SHALL never state by itself that a release is ready, and SHALL offer no release control.

#### Scenario: The checklist counts

- **WHEN** CI on `develop` passes, the sync state is clean, and one acceptance report is unsigned
- **THEN** the page marks the report check as needing attention and counts the passing checks

#### Scenario: No release control

- **WHEN** the Release page is open
- **THEN** it has no control that tags, cuts or publishes a release

### Requirement: The Cockpit adds no write and shows every string as text

The Cockpit pages and the roadmap additions SHALL add no action, no write route and no control that
changes state. Every string from a repository, a Bead, a pull request, a changelog or a note SHALL be
shown as text. No observability verb SHALL return an e-mail address, an owner or author name, a token
or a credential.

#### Scenario: Markup stays text

- **WHEN** a pull request title is `<img src=x onerror=alert(1)>`
- **THEN** the Delivery page shows those characters as text

#### Scenario: No owner in the answer

- **WHEN** a discovery Bead has an owner field
- **THEN** `nogg api discoveries` leaves it out

#### Scenario: Only reads are routed

- **WHEN** a client sends a POST to any Cockpit data route
- **THEN** the Console refuses it and starts no process
