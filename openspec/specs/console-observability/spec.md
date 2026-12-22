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

### Requirement: Pi search approvals are cards of Wartet auf dich

Each waiting Pi public-search request SHALL be a card at the top of the Wartet list and SHALL count
in the Wartet entries' number. The card SHALL show the requesting session, the exact query as text
and its expiry, and SHALL offer Freigeben and Ablehnen….

#### Scenario: A search request waits

- **WHEN** one Pi search request waits and the attention list has two rows
- **THEN** Wartet shows the search card first and the Wartet entries show the number 3
- **AND** the card shows the session and the exact query as text

### Requirement: A Pi search card posts only the displayed decision

Freigeben SHALL post exactly the displayed session and query. Ablehnen SHALL post an empty body at once,
with no confirmation, because declining is the safe direction and the request expires anyway. Both SHALL
use the owner-gated decision path with this session's CSRF token, and a refusal SHALL be shown as text.
The card SHALL never decide on its own, on a timer or on a repaint.

#### Scenario: The owner approves

- **WHEN** the owner taps Freigeben on a card
- **THEN** the Console posts `{session, query}` exactly as displayed to
  `/api/v1/planner/pi-search/<id>/approve` with the CSRF token, and nothing else

#### Scenario: The owner declines

- **WHEN** the owner taps Ablehnen
- **THEN** the Console posts `{}` to `/api/v1/planner/pi-search/<id>/decline` with the CSRF token
- **AND** no native dialog is shown

#### Scenario: A device that is not enrolled

- **WHEN** a decision is refused with `owner_required`
- **THEN** the card shows the refusal text and the request stays undecided

### Requirement: A worker question is answered on its Wartet card

A waiting row for a blocked Lead SHALL show the Lead's question on the row itself, without opening
its details. The card SHALL show the question as text, up to four options as chips, an "Antworten…"
text field with its byte limit, and the row's existing Später and Erledigt für mich. A question that
waits for a terminal dialog SHALL be shown read-only with its reason.

#### Scenario: A blocked Lead asks

- **WHEN** a blocked Lead asks a question with the options "Ja" and "Nein"
- **THEN** its Wartet row shows the question and the chips "Ja" and "Nein" without opening details

#### Scenario: A terminal dialog question

- **WHEN** a session waits for an answer in a terminal dialog
- **THEN** its row shows the question as text with the reason, and no answer control

### Requirement: A question card posts the former answer only after confirmation

A chip or a sent text SHALL first show the existing confirmation, and only a confirmed answer SHALL
post `ticket.answer`. The request (fields, confirmation lines and idempotency key reuse) SHALL equal
the one the former answer form posted. Nothing SHALL be sent without a chosen option or a non-empty
text, and the card SHALL never resolve on a timer.

#### Scenario: The owner picks an option

- **WHEN** the owner taps "Ja" and confirms
- **THEN** the Console posts `ticket.answer` with the fields `session`, `instance`, `bead`,
  `observation`, `kind` `option` and `option` 1, byte for byte as the former form did
- **AND** a receipt replaces the card's controls

#### Scenario: An empty answer

- **WHEN** the owner opens Antworten… and sends an empty or blank text
- **THEN** nothing is posted and the field names the problem

#### Scenario: A retry of the same answer

- **WHEN** an answer's post fails and the owner sends the same answer again
- **THEN** the retry carries the same idempotency key

#### Scenario: Nothing resolves by itself

- **WHEN** a question card stays unanswered for an hour
- **THEN** no request is posted and the card is still shown

### Requirement: A result in review is judged on its Wartet card

A waiting row for a ticket at stage `review` SHALL show, without opening its details, each Bead's
pull request, CI state and test proof. It SHALL offer Prüfen, which opens the ticket's changes,
Annehmen, and Zurückgeben…. The reject SHALL stay disabled until its note meets the note rules.

#### Scenario: Reject needs a note

- **WHEN** the owner opens Zurückgeben… and the note is empty
- **THEN** the reject button is disabled and nothing is posted

#### Scenario: The evidence at a glance

- **WHEN** a ticket in review has one Bead with PR 77 and passing CI
- **THEN** its Wartet row shows PR 77, the CI state and the test proof without opening details

### Requirement: A review card posts only accept and reject

Annehmen SHALL post `ticket.accept` and Zurückgeben… SHALL post `ticket.reject`, each with the
confirmation and body the ticket page uses. The card SHALL post no other action: no send-back to a
planner or to Leads, no release and no merge. It SHALL say that merging happens on GitHub or through
the orchestrator, and its "Orchestrator fragen" SHALL only prefill the orchestrator's composer.

#### Scenario: A reject with a note

- **WHEN** the owner writes a note and confirms the reject
- **THEN** the Console posts `ticket.reject` with `{note}` only, and starts no planner and no Lead
- **AND** a retry of the same note reuses the idempotency key

#### Scenario: Only allow-listed actions

- **WHEN** the card's controls are pressed on a fixture ticket
- **THEN** every posted action is `ticket.accept` or `ticket.reject`, and each body equals the
  ticket page's body for the same input

#### Scenario: No merge in the Console

- **WHEN** the owner taps "Orchestrator fragen" on a review card for PR 77
- **THEN** the orchestrator conversation opens with a composer prefilled to ask for merging PR 77
- **AND** no message is sent and no action is posted

### Requirement: The Console server and every Console script use the one hidden-character rule

Every Console server module and Console script that cleans or refuses
hidden characters in owner-facing, audited or agent-bound text SHALL take
them from the one Console module of the hidden-character rule (Unicode
`Cc`, `Cf`, `Zl`, `Zp`). Each place SHALL keep its own line-feed, tab,
replace-or-refuse and length choices, SHALL treat a format character as it
treats a control character, and MAY refuse more than the rule but never
less.

#### Scenario: A format character in a planner's artifact

- **WHEN** a planner artifact, an interview answer, a draft, a transfer brief or planner context holds U+202E, U+200B, U+FEFF or the tag character U+E0041
- **THEN** the Console server removes or replaces it as that place removes a control character, and none of them reaches the owner's screen or the agent

#### Scenario: An audit line

- **WHEN** a value written to the Console's audit log holds a format character
- **THEN** the audit line holds it replaced as a control character is replaced

#### Scenario: A refusing script still refuses

- **WHEN** a ticket title, a reject note or a Board reason typed in the Console holds a format character or a line separator
- **THEN** the Console refuses it before sending, as it refuses a control character

#### Scenario: A stricter place stays stricter

- **WHEN** a public search query holds a private-use character
- **THEN** it is refused as before

#### Scenario: Ordinary text is unchanged

- **WHEN** the Console server and scripts handle text that holds no hidden character
- **THEN** their answers and refusals equal those before this change

#### Scenario: One definition in the Console

- **WHEN** the Console server modules and Console scripts that clean owner-facing or agent-bound text are inspected
- **THEN** none of them defines its own set of control or format characters, apart from the listed places that clean no such text

### Requirement: The ticket review text loses separators with other hidden characters

Where the ticket review module removes hidden characters from text it
returns, it SHALL remove them through the shared Python rule, line and
paragraph separators included.

#### Scenario: A separator in a review excerpt

- **WHEN** a review text the module returns holds U+2028, U+2029 or U+200B
- **THEN** none of them is in the returned text

### Requirement: Usage reads load only their window

`nogg api usage` and `nogg token-usage report` SHALL load only the usage facts
inside the requested window, together with every revision of those facts and
the segment, lifecycle and attribution facts they join to. Their results SHALL
equal those of a full store scan. A read that exceeds its bound SHALL still
degrade only the tokens section.

#### Scenario: Facts outside the window are not loaded

- **WHEN** the store holds usage facts from before the 7-day window and from inside it
- **THEN** `nogg api usage` loads none of the older usage facts
- **AND** its day and 7-day totals equal those computed from a full scan

#### Scenario: Revisions inside the window

- **WHEN** a usage fact inside the window has two revisions
- **THEN** the report counts only the latest revision, as a full scan does

#### Scenario: The bound still degrades one section

- **WHEN** the store read exceeds its bound
- **THEN** the Usage verb answers with the quota section and marks the tokens section unavailable

### Requirement: Ticket and roadmap reads keep their output while their model is reorganized

The `tickets`, `ticket` and `roadmap` API verbs SHALL produce byte-identical
JSON for the same Beads, changes and clock after their read model is split
into modules. The Roadmap read SHALL determine each open change's last
planning time from one history pass over `openspec/changes`, with the same
value per change as a separate history query would give. Within one call it
SHALL reuse an answer it has already computed for whether a change is on
develop and for its plan commit.

#### Scenario: Golden output survives the split

- **WHEN** the ticket detail moves into its own module
- **THEN** the golden output of `tickets`, `roadmap` and `ticket` for every fixture Bead is unchanged

#### Scenario: One history pass for all changes

- **WHEN** the repository has several open changes
- **THEN** one Roadmap call starts a single history process for their planning times
- **AND** each change's planning time equals the time of the newest commit that touched its folder

#### Scenario: A change without history

- **WHEN** an open change's folder has no commit yet
- **THEN** its planning time is empty, as before

### Requirement: A read computes its shared inputs once and keeps its output

Within one `nogg` call, the session records of a directory, the list of
secret environment values and the canonical repository state SHALL each be
computed once and reused while their sources are unchanged, including changes
the call makes itself. Every `nogg api` verb SHALL give byte-identical output
apart from its generation time, and the secret scrubber SHALL return identical
text for every input. `nogg api version` SHALL NOT read session records.

#### Scenario: Console output is unchanged

- **WHEN** `nogg api sessions`, `health`, `graph`, `discoveries`, `attention`, `tickets`, `roadmap` and `ticket` run on the same fixtures with a fixed clock before and after the change
- **THEN** their JSON is byte-identical, including text that holds every known secret shape, a private key block, a `name=value` secret and an address

#### Scenario: The scrubber is unchanged on any text

- **WHEN** the old and the new secret scrubber run on generated text and on real-shaped notes
- **THEN** they return identical strings

#### Scenario: A record written during the call is seen

- **WHEN** a call writes a session record and later lists the records of the same directory
- **THEN** the later listing includes the new state of that record

#### Scenario: A secret set during the call is still redacted

- **WHEN** a call adds a secret-named environment variable after it has already redacted text
- **THEN** text redacted afterwards has that variable's value replaced

#### Scenario: The version read leaves session records alone

- **WHEN** `nogg api version` runs
- **THEN** it opens no file in the session store

### Requirement: The live session stream reads liveness once per rebuild

`nogg api watch` SHALL read the liveness of all sessions once at the start
of each rebuild of its sessions data (the first snapshot, a full rebuild
and a rebuild after a record or events file changed) and SHALL classify
every session of that rebuild against that one set. Its snapshot and change
events SHALL equal, for the same session records and the same backend
answers, those it emitted before this change.

#### Scenario: One liveness read per rebuild

- **WHEN** the stream builds its first snapshot over a store whose listed sessions are several open and several recently ended sessions
- **THEN** the session records and the session backends are read for liveness once for that snapshot, not once per listed session

#### Scenario: A rebuild after a change reads liveness once

- **WHEN** the events files of two running sessions change and the stream rebuilds
- **THEN** liveness is read once for that rebuild and only those two sessions are classified again

#### Scenario: Same events as before

- **WHEN** the stream runs over a fixed store and fixed tmux and herdr answers
- **THEN** its snapshot and change events equal those of the stream before this change

#### Scenario: A session that ends between rebuilds

- **WHEN** a running session ends after a rebuild has read liveness
- **THEN** the next rebuild shows it as ended

### Requirement: Owner-facing text is cleaned by one hidden-character rule

Every place that cleans or refuses hidden characters in text the Console
shows the Product Owner, or sends to an agent, SHALL take them from one
rule: every character of Unicode category `Cc`, `Cf`, `Zl` or `Zp`, held in
one Python module and one Console module. Each place SHALL keep its own
line-feed, tab, replace-or-refuse and length choices, and the `nogg` side
SHALL clean again what a Console script cleaned.

#### Scenario: Format characters the old sets missed

- **WHEN** a Bead title, a Bead note, a session excerpt, a plan document, a diff line or a chat transcript holds U+00AD, U+180E, U+2060, U+FEFF, U+FFF9 or the tag character U+E0041
- **THEN** none of them appears in the text the `nogg api` verbs answer

#### Scenario: Line feeds are kept where they were kept

- **WHEN** a multi-line passage is quoted into a "Neue Idee" prefill or a chat message keeps its lines today
- **THEN** its line feeds survive, carriage returns are normalised as today, and every other hidden character is removed

#### Scenario: A refusing path still refuses

- **WHEN** a chat message sent from the Console holds a format character
- **THEN** the send is refused as before

#### Scenario: Ordinary text is unchanged

- **WHEN** the read verbs answer over the fixtures of their existing golden tests
- **THEN** the answers equal the golden files

#### Scenario: One definition

- **WHEN** the Python modules and Console scripts that clean owner-facing text are inspected
- **THEN** none of them defines its own set of hidden characters; each uses the shared rule
