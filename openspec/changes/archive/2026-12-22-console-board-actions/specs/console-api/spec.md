## MODIFIED Requirements

### Requirement: The ticket stage is derived from facts on every read

For a human ticket, `nogg api` SHALL derive its stage on every read and store nothing. The stages are
`none`, `planning`, `planner-ended`, `plan-review`, `in-work`, `rejected`, `review` and `done`, decided
from the ticket's planner session records, its `nogg:change:<change>` link, its release record, its
review records, the Beads of the linked change and its own status. A planner session for a ticket has
role `planning` and planning id `ticket-<id>` or `ticket-<id>-r<N>`. For a linked, released ticket that
is not closed: an open Bead of the change means `in-work`; otherwise a latest review of verdict
`rejected` with no Bead of the change closed after it means `planning` while one of the ticket's
planner sessions is live and `rejected` otherwise; otherwise the stage is `review`.

#### Scenario: A live planner means planning

- **WHEN** a planning session `ticket-spec-ab12` is running and the ticket has no link
- **THEN** ticket `SPEC-ab12` has stage `planning`

#### Scenario: A planner that ended without a link

- **WHEN** the only planner session of a ticket has stopped and the ticket has no link
- **THEN** its stage is `planner-ended`

#### Scenario: A linked change with Beads awaits review

- **WHEN** ticket `SPEC-ab12` carries `nogg:change:board-filters`, that change exists on `develop` with
  three Beads, and no release is recorded
- **THEN** its stage is `plan-review`

#### Scenario: A released plan with open Beads is in work

- **WHEN** a ticket has a release record and its change still has an open Bead
- **THEN** its stage is `in-work`

#### Scenario: Every Bead closed means review

- **WHEN** a released ticket's change has all its Beads closed and no review is recorded
- **THEN** its stage is `review`

#### Scenario: A rejected result is rejected until new work closes

- **WHEN** a released ticket's latest review is `rejected`, every Bead of its change is closed, none
  closed after the rejection, and no planner of the ticket is live
- **THEN** its stage is `rejected`

#### Scenario: Closed rework means review again

- **WHEN** the rework Bead of a rejected ticket closes after the rejection
- **THEN** the ticket's stage is `review`

#### Scenario: A closed ticket is done

- **WHEN** the ticket Bead is closed
- **THEN** its stage is `done`

## ADDED Requirements

### Requirement: `nogg api tickets` returns the board order and the next mark

Each entry of `nogg api tickets` SHALL carry `rank` (an integer or `null`) and `next` (a boolean). The
entries SHALL be ordered as the Board shows them: within each status, human tickets with a rank in
rank order, then the others by priority and id. Exactly the open human ticket with the lowest rank
SHALL carry `next: true`; with no ranked open human ticket, none does.

#### Scenario: The board is in rank order

- **WHEN** three open human tickets carry ranks 2048, 1024 and none
- **THEN** `nogg api tickets` lists the 1024 ticket, then the 2048 ticket, then the unranked one

#### Scenario: The top ranked open ticket is next

- **WHEN** the open human ticket with the lowest rank is `SPEC-ab12`
- **THEN** only `SPEC-ab12` carries `next: true`

### Requirement: `nogg api ticket` shows the review record

For a human ticket, `nogg api ticket <id>` SHALL add a `review` section listing every review round with
its verdict, time, `by` (`console` or `operator`), plan commit and rework Beads, and SHALL NOT return a
session hash, a name or an address in it.

#### Scenario: A rejection shows on the ticket

- **WHEN** a ticket was rejected once from the Console and a rework Bead was created
- **THEN** its `review` section holds one round with verdict `rejected`, `by` `console` and that rework
  Bead
