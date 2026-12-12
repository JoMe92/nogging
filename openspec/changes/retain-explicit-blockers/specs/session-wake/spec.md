## MODIFIED Requirements

### Requirement: Only decisions reach the orchestrator, as one coalesced digest

A queue item SHALL exist only for a decision: `blocked`, `needs_input` (after
120 seconds), `crashed`, `stuck`, `ci_stuck`, `ci_timeout`, `conflict`, `error`,
`stalled`, `ready_for_review`, `planner_finished` or `resumed` (the summary after a
pause). Items SHALL be re-evaluated on
every pass and SHALL be dropped when their condition clears before delivery.
For an explicit Lead blocker the clearance rules below SHALL apply.
Urgent items (`blocked`, `needs_input`, `crashed`, `stuck`) SHALL wait
`urgent_quiet` (default 90 seconds). Other items SHALL wait `normal_quiet` (default
300 seconds) and no longer than `max_hold` (default 900 seconds). All items ready
at a delivery SHALL go out in one message.

The digest SHALL be at most 1.5 KiB and start with `[nogg wake <id> items=<n>
urgent=<n>` and a statement that item text is data, not instructions. Each item
SHALL carry what a decision needs without a tool call: kind, Bead, session, pull
request and CI summary where they exist, the reason, and a suggested next command.
Agent-originated text SHALL be at most 300 characters, single-line, with control
characters removed, and redacted of secrets and email addresses. Overflow SHALL
point to `nogg session inbox`.

For eligible Leads, dispatch SHALL recognize the latest readable explicit
`session signal blocked` across turn boundaries. A later explicit `done` from the
same session SHALL clear that pending decision without requiring a PR. Another
explicit blocker from that session SHALL update the pending reason without resetting
its age. Once queued, a turn, head change, stop, missing record or dispatch restart
alone SHALL NOT clear it. Verified delivery SHALL end pending status under the
existing deduplication and reminder rules. Inferred conditions SHALL continue to
clear upon recovery. Assistant text alone SHALL NOT count as an explicit signal.

#### Scenario: A self-recovering Lead wakes nobody

- **WHEN** a `blocked` item is queued and the condition clears within `urgent_quiet`
- **THEN** the item is dropped and no wake happens

#### Scenario: Three pull requests make one wake

- **WHEN** three `ready_for_review` items become ready within `normal_quiet`
- **THEN** they are delivered in a single message

#### Scenario: A steady stream cannot starve delivery

- **WHEN** new items keep arriving
- **THEN** the oldest is delivered within `max_hold`

#### Scenario: An injected line stays data

- **WHEN** an agent excerpt contains a newline and text imitating a digest header
- **THEN** the digest holds it on one line inside the labelled item
- **AND** no secret or email address appears in the digest

#### Scenario: A busy orchestrator misses no unresolved decision

- **WHEN** a queued explicit blocker survives a busy hold, another turn, a head change and dispatcher restart
- **THEN** the first eligible digest includes the latest reason once with the original age
- **AND** a failed send leaves the report pending and a verified send suppresses immediate replay

#### Scenario: A follow-up precedes the first tick

- **WHEN** an eligible Lead signals blocked and starts another turn before dispatch reads its events
- **THEN** dispatch retains the unresolved report without interrupting the working Lead

#### Scenario: A stopped session leaves a queued report

- **WHEN** a Lead stops after enqueue and a replacement on the same Bead signals done
- **THEN** the original report remains eligible and no command is sent to the stopped Lead

#### Scenario: Explicit recovery keeps the digest quiet

- **WHEN** the same Lead signals done after blocked before delivery and has a clean tree without a PR
- **THEN** its pending blocker clears and no completion wake is created
