## ADDED Requirements

### Requirement: The Dashboard is a section of the Console navigation

The Console navigation SHALL have a parent section **Dashboard** after "Delivery and usage" and
before "Settings". It SHALL have two sub-pages in the shared tabs: **Work** at `#/dashboard` and
**Usage history** at `#/dashboard/usage`. On a phone it SHALL be in the More drawer. It SHALL follow
the existing `aria-current` rules. An unknown address under `#/dashboard/` SHALL read "Nothing here".

#### Scenario: The Product Owner opens the Dashboard

- **WHEN** a logged-in browser opens `#/dashboard`
- **THEN** the Dashboard section is current in the navigation and the Work sub-page is shown

#### Scenario: An unknown sub-page

- **WHEN** a browser opens `#/dashboard/unknown`
- **THEN** the page reads "Nothing here"

### Requirement: The Dashboard shows history and no figure of another page

The Console's page table SHALL give the Dashboard the job "how the work has gone over time". The
Dashboard SHALL offer the ranges 30 days, 90 days and all, by UTC day or week, with 30 days by day as
the default, and no 7-day range. It SHALL show no figure that the Cockpit, Agents, Board or Roadmap
already shows. The one exception is the status counts and project age, which describe the present.

#### Scenario: No 7-day range

- **WHEN** the range control is shown
- **THEN** it offers 30 days, 90 days and all, and no 7-day range

### Requirement: The range lives in the address and starts no process

The chosen range and grouping SHALL be kept in the address, so a reload or a link shows the same
view. Changing them SHALL start no `nogg` process.

#### Scenario: The range survives a reload

- **WHEN** the Product Owner picks 90 days by week and reloads the page
- **THEN** the page shows 90 days by week, and the change of range started no process

### Requirement: The Work page shows Beads by status and project age

The Work page SHALL show the number of open, in progress, blocked, deferred and closed Beads. Each
tile SHALL link to the Board filtered to that status and every kind. It SHALL show the project's age:
the root commit date, the first Bead date and the age in days. Without Git, the age SHALL count from
the first Bead, and the page SHALL say so.

#### Scenario: A status tile leads to the Beads

- **WHEN** the Product Owner activates the "Blocked" tile
- **THEN** the Board opens filtered to blocked Beads of every kind

### Requirement: The Work page shows closed Beads over time and by change

The Work page SHALL show closed Beads per UTC day or week. It SHALL also show closed Beads by
change: the ten changes with the most, the rest as "Other", and Beads without a change as
"No change".

#### Scenario: Beads without a change stay visible

- **WHEN** closed Beads in the range carry no `openspec:change:` label
- **THEN** they are counted under "No change"

### Requirement: The Work page shows cycle and lead time

The Work page SHALL show cycle time (`closed_at - started_at`) and lead time
(`closed_at - created_at`), each as a median, a nearest-rank p90 and a histogram. A closed Bead
without a start time SHALL be left out of the cycle time and counted in words. So SHALL a close
before a start. A range with no closed Bead SHALL say so in words and show no value.

#### Scenario: Cycle time leaves out what it cannot measure

- **WHEN** three closed Beads in the range have no start time
- **THEN** the panel says "3 closed Beads have no start time", and its median and p90 use the
  other Beads only

#### Scenario: No data is not zero

- **WHEN** a range has no closed Bead
- **THEN** the cycle and lead time panels say there is no data, and show no value

### Requirement: The Work page shows activity

The Work page SHALL show, per day or week, the Beads created, the Beads closed, the commits, the
sessions started and the test runs.

#### Scenario: Activity per week

- **WHEN** the grouping is by week
- **THEN** each of the five activity rows shows one figure per UTC week

### Requirement: Every Dashboard panel has a freshness line and a table

Every Dashboard panel SHALL have a title, a freshness line that names its sources, and a **Table**
button. The button SHALL show the same numbers as a table.

#### Scenario: The table shows the same numbers

- **WHEN** the Product Owner presses **Table** on "Closed over time"
- **THEN** a table with one row per day or week shows exactly the chart's figures

### Requirement: Usage history shows agent-hours

The Usage history page SHALL show the hours of finished sessions per UTC day or week and the number
of sessions running. The orchestrator's hours SHALL be on their own line, outside the headline.
Session records SHALL be said to be local to this host, with the date their records start.

#### Scenario: The orchestrator does not swamp the hours

- **WHEN** the always-on orchestrator ran for 300 hours in the range
- **THEN** its hours are on their own line, and the headline does not include them

### Requirement: Usage history shows agents, models and tiers

The Usage history page SHALL show, per agent, the sessions, the number running, the hours, the models
requested at launch and the selection tiers. Apart from these, it SHALL list the models observed in
usage with their known tokens. A missing tier SHALL read "Not recorded".

#### Scenario: Requested and observed models stay apart

- **WHEN** sessions asked for one model and the usage store observed another
- **THEN** both appear, in two separate lists

### Requirement: Usage history shows known tokens per runtime

The Usage history page SHALL show known tokens (fresh input plus output) per runtime per day. Each
runtime SHALL start from its own first record. A sum that misses a counter SHALL be marked "+?" and
SHALL NOT count the counter as zero. A runtime with partial data SHALL be named. Batches waiting in
the spool SHALL be counted and said not to be in the numbers. No currency amount or quota share
SHALL appear.

#### Scenario: An unknown counter stays unknown

- **WHEN** a day's facts lack an output counter for one runtime
- **THEN** that day reads "Known: N +?" with "(unknown counters)", and the runtime is named under
  the chart

### Requirement: Usage history shows commits and test time

The Usage history page SHALL show the commits that carry a Bead token, with their production and test
lines, and a count of commits without one. It SHALL also show the runs, failures, total and median
time per `nogg test` stage, and the seconds per day. A stage with no run in the range SHALL read
"No run", never "0 s".

#### Scenario: A stage that did not run

- **WHEN** no `full` run happened in the range
- **THEN** the `full` row reads "No run"

### Requirement: The present and the history link to each other

Usage history SHALL link to the Cockpit's Usage page for the quota windows and the last 7 days, and
to the Delivery page for the current test runs. Both of those pages SHALL link back to Usage history.

#### Scenario: The present is one link away

- **WHEN** the Product Owner opens Usage history
- **THEN** a link leads to the Cockpit's Usage page

### Requirement: Gaps are shown, not zeroed

Every series SHALL start at its own floor, computed from the records. A range that opens before the
floor SHALL show the earlier days as a hatched band that reads "No data before {date}", never as
bars of height zero. From the floor on, a day without a record SHALL be a real zero. A source that
does not exist here SHALL read "Not available here".

#### Scenario: A late source shows a gap

- **WHEN** test records start on 2026-11-20 and the range starts on 2026-11-01
- **THEN** the test series shows a band reading "No data before 2026-11-20" for the earlier days

#### Scenario: A host without session records

- **WHEN** this host holds no session record
- **THEN** the session panels read "Not available here", and the other panels still answer

### Requirement: Loading and stale sources say so

A source that is still loading SHALL show a loading panel, not empty numbers. A stale source SHALL
keep its last values and read "data may be stale", with the time of its last update. A commit count
that is still partial SHALL say how many commits it has counted out of how many.

#### Scenario: Commits still being counted

- **WHEN** the insights answer marks commits `partial` at 1,200 of 3,400
- **THEN** the commit panels say "counted 1,200 of 3,400 commits"

### Requirement: A Bead's ticket page shows its work record

The ticket page (`#/ticket/<id>`) of every Bead, human ticket or execution Bead, SHALL have a
**Work record** section read from `nogg api work-record <id>`. It SHALL list the commits whose
subject carries `[<id>]`, oldest first, with SHA, subject and production and test lines and their
totals. It SHALL also show the Bead's sessions on this host, its known tokens and its test seconds
per stage with the run count.

#### Scenario: An execution Bead shows its commits

- **WHEN** the Product Owner opens the ticket page of an execution Bead with three commits
- **THEN** the Work record lists the three commits with their lines and totals

### Requirement: Work record blocks state their source and never read empty as none

Each Work record block SHALL carry the state and time of its source. A block whose source gave
nothing SHALL say why (still loading, could not be read, not available here) and show no list. With
no session on this host, the block SHALL say that session records are host-local. A Bead with no
usage event SHALL read "No usage event", never zero. The assignee SHALL never be shown.

#### Scenario: Work from another host

- **WHEN** a Bead was worked on another machine
- **THEN** the sessions block says that session records are local to this host

#### Scenario: A Bead without usage

- **WHEN** a Bead has no usage event
- **THEN** its tokens block reads "No usage event"

### Requirement: The Work record never delays the ticket

The Work record section SHALL load on its own, after the ticket's fields are shown. It SHALL be read
when the page opens and when Refresh is pressed, and never on its own.

#### Scenario: A slow token store does not hold the ticket back

- **WHEN** the token source is busy
- **THEN** the ticket's fields are shown at once, and the tokens block says its data may be stale

### Requirement: Charts come from one shared component

The design system SHALL provide one chart component for bars, a histogram and the gap band, with a
text summary and a **Table** button. It SHALL draw hand-written SVG through the Console's DOM helper.
Labels SHALL be text, and colours SHALL come from the design tokens by class. It SHALL use no inline
style and no library. Every Dashboard panel SHALL use it.

#### Scenario: The reference page shows the chart

- **WHEN** `#/design` is opened
- **THEN** the chart appears in its loading, ready, gap, empty and error states, in both themes

### Requirement: The Dashboard fits a phone

The Dashboard pages SHALL have no horizontal scroll at 320 CSS pixels. A wide chart SHALL scroll
inside its own box. Every control SHALL be reachable by keyboard.

#### Scenario: A phone at 320 pixels

- **WHEN** the Work page is opened at 320 CSS pixels wide
- **THEN** the page does not scroll sideways, and a wide chart scrolls inside its box

### Requirement: The Dashboard only reads

The Dashboard pages and the Work record SHALL have no control that changes anything. Their routes
SHALL accept GET and HEAD only, behind the session check, and SHALL answer `401` without a session.
Every string SHALL be shown as a text node.

#### Scenario: No session

- **WHEN** a request for `/api/v1/insights` carries no session cookie
- **THEN** the answer is `401` and holds no data

#### Scenario: Markup in a subject stays text

- **WHEN** a commit subject is `<img src=x onerror=alert(1)>`
- **THEN** the Work record shows exactly those characters, and runs nothing

### Requirement: Dashboard reads are shared and paced

The Console SHALL read `nogg api insights` at most once every 5 minutes, from one refresher shared
by every browser. It SHALL read only while a browser looked within the last 5 minutes. A failed read
SHALL keep the last good answer, marked stale with its age. With no good answer yet, the page SHALL
show the error and the command to try.

#### Scenario: Ten phones cost one read

- **WHEN** ten browsers keep the Dashboard open for 10 minutes
- **THEN** the Console runs `nogg api insights` at most three times

#### Scenario: Nobody looks

- **WHEN** no browser opened a Dashboard page for 5 minutes
- **THEN** the Console runs no `nogg api insights`
