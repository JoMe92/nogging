## ADDED Requirements

### Requirement: The Console shows a read-only board of tickets

The Console SHALL have a Board page that shows the Beads of `nogg api tickets` in the columns Open, In
progress, Blocked, Deferred and Closed. Each card SHALL show id, title, priority, type, labels, open
blocker and dependent counts, a ready mark, its change and, for a human ticket, its stage. The board
SHALL offer no control that edits a Bead.

#### Scenario: Beads appear in their status column

- **WHEN** one Bead is open, one in progress and one blocked
- **THEN** each appears in its own column with its priority and labels

### Requirement: The board filters by kind and fields

The board SHALL filter by kind (human tickets by default, execution, all), change, label, priority,
type and text.

#### Scenario: Execution Beads are hidden by default

- **WHEN** the board opens with an execution Bead and a human ticket both open
- **THEN** only the human ticket is shown until the kind filter is changed

### Requirement: Browsers do not multiply board and roadmap reads

The server SHALL read the board from one refresher, at most every 30 seconds, and the roadmap from one
refresher, at most every 60 seconds. Each refresher runs only while a browser looked within the last
five minutes. No browser request SHALL start a `tickets` or `roadmap` process.

#### Scenario: Many browsers cause one board read

- **WHEN** ten browsers load the board within one second
- **THEN** `nogg api tickets` runs at most once for them

### Requirement: The Console shows the roadmap

The Console SHALL have a Roadmap page that shows the changes of `nogg api roadmap` with their
progress, their tasks and each task's Bead status, and the recently archived changes.

#### Scenario: The roadmap shows task progress

- **WHEN** a change has two of five tasks done
- **THEN** the Roadmap page shows 2 of 5 for it and lists each task with its Bead status

### Requirement: The Console shows a ticket detail view

The Console SHALL have a ticket detail view at `#/ticket/<id>` showing the fields, description,
notes, dependencies, dependents, parent and children from `nogg api ticket`. A ticket id SHALL be
checked against the Bead id pattern before any process starts, and detail reads SHALL be capped in
flight.

#### Scenario: An invalid id starts no process

- **WHEN** a browser requests `/api/v1/tickets/..%2Fx`
- **THEN** the answer is 400 or 404 and no `nogg` process starts

### Requirement: Ticket text is shown as text

Every text that comes from a Bead, an OpenSpec file or an agent SHALL be rendered as text with its
line breaks kept, never as markup, through the stage-one text-only rendering.

#### Scenario: Markup in a description stays text

- **WHEN** a ticket's description is `<img src=x onerror=alert(1)>`
- **THEN** the detail view shows those characters literally and no element is created

### Requirement: A state-changing request is a named action with a CSRF token

Every state-changing request SHALL be a `POST` to `/api/v1/actions/<name>`; stage two's names are
`ticket.plan` and `ticket.release`. It SHALL need a logged-in session, a JSON body, a matching
`Origin`, and a header `X-Nogg-Csrf` equal to the HMAC of the session id under the Console secret. The
token is served by `GET /api/v1/csrf` and compared in constant time.

#### Scenario: An action without a CSRF token is refused

- **WHEN** a logged-in browser posts `ticket.plan` without `X-Nogg-Csrf`
- **THEN** the answer is 403 and no process starts

#### Scenario: Rotation kills the CSRF token

- **WHEN** the operator rotates the Console secret
- **THEN** an action with the old token and cookie is refused

#### Scenario: An unknown action is refused

- **WHEN** a logged-in browser posts `/api/v1/actions/session.send` with a valid token
- **THEN** the answer is 404 and no process starts

### Requirement: Actions are idempotent and asynchronous

Every action SHALL carry an `idempotency_key`. A repeated key within ten minutes SHALL return the
existing action and start nothing. The server SHALL answer `202` with an action id and report its
state at `GET /api/v1/actions/<id>` (`running`, `done`, `refused` or `failed`). It SHALL run at most one
action per ticket and two in total.

#### Scenario: A double click starts nothing twice

- **WHEN** the same `idempotency_key` is posted twice within one second
- **THEN** both answers name the same action id and `nogg ticket plan` runs once

#### Scenario: A second action on a busy ticket waits

- **WHEN** an action on a ticket is running and another action for the same ticket arrives
- **THEN** the answer is 429 and nothing starts

### Requirement: Every action is audited without secrets

The Console SHALL append one line to `<console_state_dir>/audit.jsonl` when an action starts and one
with its result. Each line holds the time, the action, the ticket, a hash of the session id, the
result code and the launched sessions. No line SHALL hold a grant id, CSRF token, cookie or the secret.

#### Scenario: An action is audited without secrets

- **WHEN** a `ticket.release` action finishes
- **THEN** the audit file holds a start line and a result line naming the action, the ticket and the
  launched sessions, and neither holds the grant id, the token or the cookie

### Requirement: An action that starts agents is confirmed first

Before sending an action, the browser SHALL show what will start and ask for confirmation. It shows
the role, the routing order for that role and the access level. For a planner it also shows the
planning lock holder when the lock is held; for a release, the ready Beads and the room under the Lead
cap. The result SHALL name the sessions that started.

#### Scenario: The release dialog shows the cap

- **WHEN** the Product Owner presses "Release plan" with six ready Beads and room for four Leads
- **THEN** the dialog says that four Leads will start and two Beads will wait, before anything is sent

### Requirement: `nogg` ticket writes need the operator or a Console grant

`nogg ticket plan` and `nogg ticket release` SHALL run only for the `operator` caller class, or for
the `unknown` class with a valid grant. They SHALL refuse the `session` and `orchestrator` classes and
a missing or unrecognised class, even with a grant.

#### Scenario: A Lead cannot release a ticket

- **WHEN** a supervised Lead session runs `nogg ticket release SPEC-ab12`
- **THEN** it is refused with `not_allowed` naming the class `session`, and nothing is recorded or
  launched

#### Scenario: The operator needs no grant

- **WHEN** the operator runs `nogg ticket plan SPEC-ab12` at a login terminal
- **THEN** the gate lets it through

#### Scenario: The service class needs a grant

- **WHEN** a process of class `unknown` runs `nogg ticket plan SPEC-ab12` without `--grant`
- **THEN** it is refused with `not_allowed`

### Requirement: A Console grant is a single-use file

A grant SHALL be a file `<console_state_dir>/grants/<32 hex>.json` that the Console creates
exclusively, mode `0600` in a `0700` directory. It holds the action, the ticket, an optional plan
commit and an expiry 120 seconds after creation. `nogg` SHALL refuse a symlink, a foreign owner, a
wider mode or a malformed id. It claims the file by atomic rename, checks every field against its own
arguments and the clock, and deletes it.

#### Scenario: A grant works once

- **WHEN** `nogg ticket plan SPEC-ab12 --grant <g>` runs twice with the same grant
- **THEN** the second call is refused with `bad_grant`

#### Scenario: An expired grant is refused

- **WHEN** a grant is used 121 seconds after its creation
- **THEN** it is refused with `bad_grant` and the file is gone

#### Scenario: A grant for another ticket is refused

- **WHEN** a grant made for `SPEC-ab12` is passed to `nogg ticket plan SPEC-cd34`
- **THEN** it is refused with `bad_grant`

### Requirement: The Console starts only `nogg api` and two ticket verbs

The Console's process-starting module SHALL start only `scripts/nogg api …` and `scripts/nogg ticket
plan|release …`, with an argument vector, a timeout and an output cap. No other Console module SHALL
start a process.

#### Scenario: Only two command words are started

- **WHEN** the contract test scans the Console's process-starting module
- **THEN** it finds only the command words `api` and `ticket`, and `ticket` only with `plan` or
  `release`

### Requirement: A ticket can be handed to a planner

`nogg ticket plan <id>` SHALL refuse an execution Bead, a closed ticket and a linked ticket. Otherwise
it SHALL launch a planner with `nogg session launch --role planning --planning-id ticket-<id>
--description <kebab title> --bead <id>`, using that command's routing and usage admission. On a
retry it uses `ticket-<id>-r<N>`. It SHALL then kick the planner off with a message naming the ticket
and asking it to run `nogg ticket link` before `plan-end`, and append a note to the ticket.

#### Scenario: A ticket goes to a planner

- **WHEN** the Product Owner confirms "Hand to planner" on human ticket `SPEC-ab12` with the planning
  lock free
- **THEN** a planning session with planning id `ticket-spec-ab12` is launched and kicked off, the
  ticket gets a note, and its stage becomes `planning`

#### Scenario: An execution Bead cannot be planned

- **WHEN** `nogg ticket plan` names a Bead that carries an `openspec:task:` label
- **THEN** it is refused with `not_a_ticket`

### Requirement: Handing to a planner waits for nothing and starts nothing twice

`nogg ticket plan <id>` SHALL answer with the live planner session, and launch nothing, when one
already exists for the ticket. It SHALL answer `planning_lock_held` naming the owner, and launch
nothing, when the canonical planning lock is held. It SHALL never wait, retry or force the lock.

#### Scenario: A held planning lock is reported

- **WHEN** another planner holds the planning lock
- **THEN** the action is refused with `planning_lock_held` naming that session, and nothing is launched

#### Scenario: A second press starts no second planner

- **WHEN** "Hand to planner" is confirmed again while the ticket's planner runs
- **THEN** the answer names the running planner and nothing is launched

### Requirement: The ticket shows its plan

The Console SHALL offer "Hand to planner" on a human ticket that is not closed and whose stage is
`none` or `planner-ended`. It SHALL show the plan section with the planner's live status, the linked
change and its tasks.

#### Scenario: The button follows the stage

- **WHEN** a ticket is at stage `planning`
- **THEN** its detail view offers no "Hand to planner" control and shows the planner's live status

### Requirement: Only the ticket's planner or the operator links a plan

`nogg ticket link <id> --change <name>` SHALL run for the operator, or for the supervised planning
session whose own record's planning id is that ticket's, proven by process ancestry. It SHALL refuse
every other caller, and refuse a change name that is not kebab case or has no directory under
`openspec/changes/`. It SHALL replace any earlier `nogg:change:` label.

#### Scenario: The ticket's planner links its change

- **WHEN** the planning session `ticket-spec-ab12` runs `nogg ticket link SPEC-ab12 --change
  board-filters`
- **THEN** ticket `SPEC-ab12` carries `nogg:change:board-filters`

#### Scenario: Another planner cannot link

- **WHEN** a planning session with planning id `ticket-spec-cd34` runs `nogg ticket link SPEC-ab12
  --change x`
- **THEN** it is refused and the ticket is unchanged

### Requirement: A release is recorded against the plan the Product Owner saw

`nogg ticket release <id> [--plan-commit <sha>]` SHALL require a linked change that exists on local
`develop` and has Beads. It SHALL record the release (time, plan commit, `console` or `operator`) on
the first release or when the plan commit has changed. When `--plan-commit` differs from the latest
`develop` commit of the change, it SHALL answer `plan_changed` and record nothing.

#### Scenario: A changed plan needs a new confirmation

- **WHEN** the release is confirmed for a plan commit and a newer planning commit of the change lands
  on `develop` before the action runs
- **THEN** it is refused with `plan_changed` and nothing is recorded or launched

#### Scenario: Nothing launches before a release

- **WHEN** a ticket is at stage `plan-review` and nobody released it
- **THEN** no Lead has been launched for its change by Nogging

### Requirement: A release launches one Lead per ready Bead within a cap

For each ready Bead of the change that no live Lead session holds, a release SHALL launch one Lead
with `nogg session launch --role lead --bead <bead>` and a kickoff naming the Bead and the ticket. It
adds `--full-access` only when `console.lead_access` is `full-access`. The live Lead sessions of the
checkout SHALL never exceed `console.max_leads` (1 to 5, default 5). One Bead's failed launch or usage
denial SHALL be reported without stopping the others.

#### Scenario: A release launches up to the cap

- **WHEN** a plan with seven ready Beads is released while one Lead already runs and
  `console.max_leads` is 5
- **THEN** four Leads are launched, the answer lists three Beads left for lack of room, and the release
  is recorded on the ticket

#### Scenario: A released Bead is not launched twice

- **WHEN** "Start next ready tasks" is confirmed while a Lead already holds one ready Bead
- **THEN** no second Lead is launched for that Bead

### Requirement: The ticket shows release controls and progress

The Console SHALL offer "Release plan" at stage `plan-review`, and "Start next ready tasks (N)" after a
release while ready Beads that no Lead holds remain. It SHALL show, per Bead of the change, its status,
its Lead session and that session's live status.

#### Scenario: Progress updates live

- **WHEN** a ticket's Lead changes from `working` to `blocked` while its detail view is open
- **THEN** the progress panel shows `blocked` for that Bead without a reload

### Requirement: A ticket's Lead attaches a summary and screenshots

`nogg evidence add --bead <b> [--summary-file <f>] [--screenshot <f>]…` SHALL run for the operator or
for the supervised Lead session whose own record's Bead is `<b>`, proven by process ancestry. It SHALL
refuse every other caller. It SHALL store items content-addressed under `.nogging/state/evidence/<b>/`
of the canonical checkout, with a manifest, directories `0700` and files `0600`, and append a note to
the Bead.

#### Scenario: Another Lead cannot add evidence

- **WHEN** the Lead of Bead `SPEC-x1` runs `nogg evidence add --bead SPEC-x2 --summary-file s.md`
- **THEN** it is refused and nothing is written

### Requirement: Evidence has type and size limits

`nogg evidence add` SHALL accept a UTF-8 summary of at most 16 KiB, and screenshots that are PNG, JPEG
or WebP by their magic bytes, at most 5 MiB each and at most 10 per Bead. It SHALL refuse anything else
and write nothing for a refused item.

#### Scenario: An SVG is refused

- **WHEN** a Lead adds `diagram.svg` as a screenshot
- **THEN** it is refused and nothing is written

#### Scenario: A renamed file is checked by content

- **WHEN** a Lead adds a text file named `shot.png`
- **THEN** it is refused because its magic bytes are not PNG

### Requirement: A ticket Lead is asked for evidence

The kickoff of a Lead launched by a release SHALL ask it to run `nogg evidence add` with a summary
before `signal done`, and with screenshots when it changed a user interface.

#### Scenario: The kickoff names the evidence step

- **WHEN** a release launches a Lead
- **THEN** its kickoff message names `nogg evidence add` and the ticket

### Requirement: Results appear on the ticket

`nogg api ticket <id>` SHALL add a `results` section. Per Bead of the change it holds the pull request
number (from the Lead's latest `done` signal, else the Bead's notes), the scrubbed summary and the
screenshot list. It also holds the PR's `https` URL, state and CI state (`passing`, `failing`,
`pending`, `none` or `unknown`) from one `gh pr view` call with a 10-second timeout, cached 120 seconds.

#### Scenario: The PR and CI state are shown

- **WHEN** a Bead's Lead signalled `done "PR #482 open"` and `gh` reports its checks passing
- **THEN** the ticket's results show PR 482 with its URL and CI state `passing`

### Requirement: Results never fail on `gh`

A missing `gh`, a failing call or no network SHALL yield CI state `unknown` and no URL, and SHALL NOT
fail `nogg api ticket`.

#### Scenario: No gh still shows the PR number

- **WHEN** `gh` is not installed
- **THEN** the results show PR 482 with CI state `unknown` and the call exits 0

### Requirement: Screenshots reach only a logged-in browser, with a fixed type

`nogg api evidence <bead> <sha256>` SHALL return a listed screenshot's type, size and base64 bytes
after re-checking its magic bytes and size, and `unknown_evidence` otherwise. The Console SHALL serve
it only behind the session check at `/api/v1/evidence/<bead>/<sha256>`, with a `Content-Type` fixed
from the checked type, `nosniff`, `Content-Security-Policy: sandbox`, `Cache-Control: no-store`, and at
most two reads in flight.

#### Scenario: A screenshot needs a login

- **WHEN** a client without a session cookie requests a screenshot URL
- **THEN** the answer is 401 and holds no image bytes

#### Scenario: A screenshot is served with a fixed type

- **WHEN** a logged-in browser loads a PNG screenshot
- **THEN** the answer is `image/png` with `nosniff` and `Content-Security-Policy: sandbox`
