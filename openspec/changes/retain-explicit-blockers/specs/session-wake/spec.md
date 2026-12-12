## MODIFIED Requirements

### Requirement: Only decisions reach the orchestrator, as one coalesced digest

A queue item SHALL exist only for a decision: `blocked`, `needs_input` (after
120 seconds), `crashed`, `stuck`, `ci_stuck`, `ci_timeout`, `conflict`, `error`,
`stalled`, `ready_for_review`, `planner_finished`, `done_no_pr` or `resumed` (the summary after a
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

#### Scenario: Explicit recovery removes the blocker

- **WHEN** the same Lead signals done after blocked before delivery and has a clean tree without a PR
- **THEN** its pending blocker clears and only the normal completion report remains

#### Scenario: An explicitly requested final report has no pull request

- **WHEN** an eligible Lead signals done with a short result and checks confirm no PR
- **THEN** dispatch SHALL queue one non-urgent done_no_pr report with the sanitized reason and log reference
- **AND** a later turn, stop or restart alone SHALL NOT discard that queued report
- **AND** verified delivery SHALL suppress repeated completion reports for that signal

#### Scenario: A PR supersedes a pending report

- **WHEN** the same work acquires a PR before delivery
- **THEN** the pending no-PR report SHALL yield to normal PR handling with an auditable reason

#### Scenario: Plain text stays local

- **WHEN** only a lifecycle excerpt or Pi inbox acknowledgement contains the word done
- **THEN** it SHALL NOT create a completion report

### Requirement: The dispatcher's state is local, auditable and inspectable

The dispatcher SHALL keep `state.json`, `queue.json` and an append-only
`dispatch.jsonl` under `.nogging/state/dispatch/` in the main checkout. State files
SHALL be written atomically and SHALL survive a restart. The audit log SHALL record
each action with its reason and SHALL be rotated at 1 MiB to 3 generations, and
SHALL contain no secret. `nogg session inbox [--json]` SHALL show the pending items,
last deliveries and recent actions, SHALL be read-only and SHALL be allowed in every
session. `doctor` SHALL report, without failing, a disabled or stale dispatcher (a stale one only where a timer is installed), the
queue depth, the oldest item's age, and a session that exhausted its budget.

#### Scenario: A restart loses nothing

- **WHEN** the host restarts with two queued items
- **THEN** the next pass delivers them and does not repeat actions already recorded

#### Scenario: Doctor shows a silent dispatcher

- **WHEN** dispatch is on and the timer is installed but no pass has run for 5 minutes
- **THEN** `doctor` prints a WARN naming the last pass time


#### Scenario: A pending item disappears before delivery

- **WHEN** recovery or a superseding signal removes an undelivered item
- **THEN** the audit SHALL identify the item key, disposition and actual cause of removal
- **AND** the original worker text alone SHALL NOT serve as the cause

#### Scenario: A delivered decision subsequently clears

- **WHEN** a verified digest covered an item and its condition later clears
- **THEN** the audit SHALL distinguish that clearance from an unsent drop using the item key and delivery evidence
- **AND** a hold, failed or unverified send SHALL NOT count as delivery
