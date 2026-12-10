## Context

Stage one (`nogging-console`, released as v3.7.0) built the Console: a separate Node.js component
with no runtime dependencies. It learns Nogging state only through the read-only, versioned
`nogg api` (Decisions 1 and 2 there). It has a login on every bind, a strict request and response
policy, text-only rendering, the grouped overview, live updates, session detail, the Agents page, a
private bind and an always-on service. TASK-CON-009 (packed install and live acceptance) is still
open and waits for the Product Owner's live rows. TASK-CON-011 (SPEC-rznf, planned 2026-12-10)
lets the Orchestration Agent start the Console. It adds a caller `class` to `nogg api caller`
(`orchestrator`, `session`, `operator`, `unknown`, proven from the session record) and an audit file
`<console_state_dir>/audit.jsonl`.

Stage one wrote phases (b) to (e) as an outline (`nogging-console` design, Decisions 5 to 7). The
Product Owner's brief of 2026-12-10 (`console-stage-two-brief.md`) approves stage two and narrows
it:

1. A ticket board and roadmap, read-only first. Beads are the tickets (status columns, priority,
   dependencies, labels). The roadmap comes from the OpenSpec changes and tasks. New read-only
   `nogg api` verbs (`tickets`, `ticket`, `roadmap`) with schemas follow stage one's security
   rules.
2. A ticket can be handed to a planner from the UI. The Console starts the planning session
   through `nogg`, not directly, and the plan appears on the ticket.
3. The Product Owner releases a plan in the UI with an explicit, CSRF-safe and logged action. Only
   then are Leads launched, through the existing supervised path, at most five at once, with their
   progress shown on the ticket.
4. Results appear on the ticket: pull request link, CI state, summary, and screenshots where a UI
   changed. Screenshots are stored as files in the state directory, served only to a logged-in
   browser, with size and type limits.

Constraints from the brief: the Console never launches or edits anything itself except by calling
`nogg`. Every write verb is gated to the operator or goes through an explicit, logged release action.
CON-011's files must not collide with this change. Security tasks are marked. Tests stay cheap, since
the whole CI suite has a budget of about two minutes.

Facts verified for this design (2026-12-10, delivery host):

- Beads holds 756 issues: 705 closed, 38 open, 8 in progress, 3 blocked, 2 deferred.
  `bd --readonly --sandbox` with `BEADS_DOLT_AUTO_START=0` reads without starting Dolt or writing.
  The dashboard already reads Beads this way.
- `bd update` has `--add-label`, `--remove-label`, `--append-notes` and `--set-metadata key=value`.
  Beads holds person-name and address fields (`owner`, `created_by`, `assignee`). Free text may
  hold an address, because history once did (Beads memory `beads-private-remote`).
- `nogg session launch` already does everything a launch needs. It chooses the agent from the
  role's routing list (`configurable-agent-routing`), then `session_agent`. It applies usage
  admission unless `--ignore-usage-gate` is given. It takes `--planning-id`, `--description` and an
  optional `--bead` for a planner. `--full-access` selects the trusted profile and the autonomous
  prompt. `nogg session kickoff <name> [--message] [--change]` sends the first message.
- A Lead ends its run with `nogg session signal done "PR #<n> open"` (AGENTS.md hard rule 6) and
  lists every commit SHA in its Bead note. `nogg api session` already returns the latest signal.
- The Console has exactly one process-starting module, `console/server/nogg-client.js`, which runs
  only `scripts/nogg api <verb>`. `console/server/policy.js` accepts only `GET` and `HEAD`, plus
  `POST` on the login path.
- Every launch profile is a static file under `.nogging/launch-profiles/` (`restricted.json`,
  `trusted.json` and their Codex, Pi and Antigravity counterparts). Pi and Antigravity enforce
  per-tool rules in guard code (`.pi/extensions/nogging-guard.ts`, `scripts/hooks/agy-guard`). Codex
  enforces only command-prefix rules and its sandbox. A restricted Codex has no network and writes
  only inside its worktree.
- `AGENTS.md` freezes dispatch, loops, session wake and Antigravity support (2026-11-16).

## Goals / Non-Goals

**Goals**

- A board and a roadmap that the Product Owner reads on desktop and phone, with no terminal.
- Three human acts from the UI: hand a ticket to a planner, release its plan, and start the next
  ready tasks of a released plan. Each act is explicit, confirmed, logged and idempotent.
- A ticket that shows its plan, the progress of its Leads, and their results with evidence.
- No new authority anywhere. The Console proves a human act; `nogg` launches through the existing
  supervised path; agents stay refused.
- Releasable groups, and tasks of 450 to 850 production lines with one branch type each.

**Non-Goals**

- Creating, editing, ranking or dragging tickets in the UI. The board is read-only apart from the
  three acts above. Creating tickets stays `bd create` for now.
- Accepting or sending back a result in the UI (the outline's Decision 7 accept and send-back).
  Results are shown; acceptance stays where it is today.
- Automation without a click: no reconciler in the minutely tick, no automatic next wave, no change
  to dispatch, loops or session wake.
- Editing agent routing in the UI.
- Changes to `nogging-console` files that CON-011 owns, or to the dashboard.

## Decisions

### Decision 1: Beads are the tickets; the board shows them by status

**Board model.** Every Bead is a ticket on the board. Its columns are the Beads statuses: Open, In
progress, Blocked, Deferred, and Closed (closed in the last 14 days, at most 100). A card shows the
ID, title, priority, type, labels, the number of open blockers and dependents, a "ready" mark when
`bd ready` lists it, its change, and its ticket stage (below) when it has one.

**Two kinds.** A Bead with an `openspec:task:` or `openspec:followup` label is an **execution** Bead:
it carries a planned task. Every other Bead is a **human ticket**: an epic, feature, bug or idea that
nobody has planned yet. The board filters by kind (human tickets, the default; execution; all), by
change, label, priority and type, and by text. Only a human ticket that is not closed offers "Hand to
planner".

**Ticket stage, derived on read.** `nogg api` computes the stage of a human ticket every time it
reads, from facts that already exist. It stores no stage label:

| Stage | When |
|---|---|
| `none` | no planner session record for the ticket, no link |
| `planning` | a planner session for the ticket is live, no link yet |
| `planner-ended` | planner records exist, none is live, no link |
| `plan-review` | linked to a change that exists on local `develop` and has at least one Bead; no release record |
| `in-work` | a release record exists and some Bead of the change is not closed |
| `review` | a release record exists and every Bead of the change is closed |
| `done` | the ticket Bead is closed |

The facts behind the stage:

- the **link**: label `nogg:change:<change>`, written only by `nogg ticket link`;
- the **release record**: metadata `nogg_release` (time, plan commit, who) plus a note line,
  written only by `nogg ticket release`;
- **planner records**: session records with role `planning` and the planning id
  `ticket-<id>` or `ticket-<id>-r<N>` (the Bead ID in lower case).

A ticket never carries an `openspec:` label, so the mapping audit ignores it, as `nogging-console`
Decision 5 intended. A stage computed on read cannot drift from the facts, and no process has to
keep it up to date.

**Privacy.** No answer carries a field that names a person (`owner`, `created_by`, `assignee`,
`closed_by` or any actor). Every free-text field goes through `redact`, `scrub_secrets` and
control-character removal, as in stage one. Multi-line text keeps its line breaks. Every email
address in text is replaced by `<address>`. The repository is public and stays free of surnames;
because no person-name field is emitted, nothing on the board names a person except what a human
typed into a title or description.

**Rejected:**

- *Only `feature` Beads labelled `nogg:ticket`, in stage columns (`nogging-console` Decision 5).* The
  brief asks for Beads as tickets in status columns. A ticket label would hide the existing epics
  until someone adopted them.
- *Stage labels written by a reconciler.* A label that a process must keep current can drift. It
  also needs the tick, which is frozen (Decision 10).
- *A separate ticket store.* Rejected in stage one for the same reasons (two sources of truth, no
  multi-machine sync).

### Decision 2: The roadmap comes from OpenSpec

`nogg api roadmap` reads `openspec/changes/*/` in the canonical checkout, without `archive/`. Each
change entry carries:

- its name;
- a summary: the first sentence of the proposal's `## Why`, at most 300 characters;
- its tasks from `tasks.md`: ID, done mark, the first sentence of the task text (at most 200
  characters), and the tier, `[security]` and size tags;
- each task's Bead (by its `openspec:task:` label) and that Bead's status;
- counts of done and total tasks;
- its state: `open`, or `done` when every mapped Bead is closed;
- the human tickets linked to it.

Changes with open tasks come first, ordered by their latest planning commit, newest first. Done
changes come last. The answer also lists the ten most recently archived changes by name and date.
Repository text is scrubbed and rendered as text like every other string. A Gantt or timeline view is
not planned.

### Decision 3: The read-only verbs and their cost

- **Verbs:** `nogg api tickets`, `nogg api ticket <id>`, `nogg api roadmap` and, in group B3,
  `nogg api evidence <bead> <sha256>` (Decision 9). They have stage one's envelope, exit codes and
  "never changes state" rule. The `evidence` verb is the only one that returns file bytes.
- **`tickets`** returns the board: allow-listed entries for every Bead that is not closed, plus the
  closed set of Decision 1, each with kind, change, task ID, ready mark and stage. It also returns
  the planning lock (`held`, owner session name) and the launch settings of Decision 8, so the
  Console can show them in a confirmation.
- **`ticket <id>`** returns one Bead in full: description and notes, scrubbed, at most 16 KiB each,
  and for notes the last 16 KiB. It also returns its dependencies and dependents with title and
  status, its parent and children, and its stage. A human ticket also has `plan` and `progress`
  sections:
  - `plan`: the linked change, its tasks as in the roadmap, the planner sessions with their live
    status, and the release record;
  - `progress`: per Bead of the change, its status, its Lead sessions with live status from
    stage one's classification, and the latest signal.

  Group B3 adds `results` (Decision 9). An unknown or malformed ID is `unknown_ticket`.
- **Reading Beads:** `bd --readonly --sandbox` with `BEADS_DOLT_AUTO_START=0`, one `list --status all
  --limit 0 --json` and one `ready --json` per call, with a timeout. A Dolt server that is down is the
  error `beads_unavailable`, never a started server. The module has its own allow-list and reader.
  It does not import the dashboard modules, which are to be retired.
- **Cost on the Pi:** the Console reads `tickets` from one refresher, at most every 30 s while a
  browser looked at the board in the last five minutes, and `roadmap` at most every 60 s. A
  `ticket` read happens when a detail view opens or refreshes, behind an in-flight cap like stage
  one's session detail. No browser request starts a `tickets` or `roadmap` process.
- **Schemas:** `schemas/console-api/v1/{tickets,ticket,roadmap,evidence}.schema.json` with examples.
  B1 writes `tickets`, `ticket` (with `plan` and `progress`) and `roadmap`. B3 adds `results` and
  `evidence`; a field added within version 1 is allowed.
- **Modules:** `scripts/lib/console_api_tickets.py` (the three B1 verbs, readers injected) and
  `scripts/lib/console_api_evidence.py` (B3). `scripts/nogg` gets dispatch lines next to the
  stage-one verbs.

### Decision 4: The action frame on the Console side

Stage one's frame (`nogging-console` Decision 4) becomes concrete:

- **Named actions only.** `POST /api/v1/actions/<name>`, where stage two's names are `ticket.plan`
  and `ticket.release`. There is no generic "run" or "send keys". `policy.js` accepts `POST` only
  on the login path and on an action path. Every action needs a logged-in session, a JSON body, an
  `Origin` that matches, and the header `X-Nogg-Csrf`.
- **CSRF token.** `GET /api/v1/csrf` returns `HMAC-SHA256(secret, "csrf\0" + session id)`, encoded
  base64url. The server compares it in constant time. Rotating the secret invalidates it along with
  the cookie. With `SameSite=Strict`, the `Origin` check and the JSON content type, the token is
  defence in depth.
- **Idempotency.** The body carries `idempotency_key`, a UUID that the browser makes once per
  confirmed dialog. A repeated key within ten minutes returns the existing action and calls nothing.
  The `nogg` verbs are idempotent on top of that (Decisions 7 and 8), so a Console restart cannot
  start anything twice either.
- **Asynchronous.** A launch can take a minute. The action answers `202` with an action ID. `GET
  /api/v1/actions/<id>` returns `running`, `done`, `refused` or `failed`, with a code, a message and
  the result. The server runs at most one action per ticket and two in total; more answer `429`. It
  keeps the last 100 actions in memory.
- **The call.** `nogg-client.js` gains one write call that runs only `scripts/nogg ticket <verb>`
  with an allow-listed verb (`plan`, `release`), an argument vector, a 300 s timeout and a 256 KiB
  output cap. The contract test still finds `node:child_process` only in that module. It now also
  checks that the module starts no other command word than `api` and `ticket`.
- **The grant.** Before the call the server writes a grant file (Decision 5) and passes its ID with
  `--grant`.
- **Audit.** Each action appends one line to `<console_state_dir>/audit.jsonl` through the audit
  module that CON-011 creates. It writes one line when it starts and one with the result. A line
  holds the time, the action, the ticket, a hash of the session ID, the result code and the session
  names that were launched. It never holds the grant ID, the CSRF token, a cookie or the secret.
  `nogg` also appends a note on the ticket Bead, so the record survives in Beads and across
  machines.
- **Confirmation.** The browser shows what will start before it sends anything:
  - the role, and the routing order for that role (from `nogg api routing`);
  - the access level (Decision 8);
  - for a planner, the planning lock holder if the lock is held;
  - for a release, the number of ready Beads and the room left under the Lead cap.

  The result names the sessions that actually started.
- **An orchestrator-opened Console may serve actions.** CON-011 asked this planning session to
  decide whether it may. **Decided: yes, for every logged-in browser session.** The link reaches only
  the Product Owner, and the phone path through the Orchestration Agent is the main way the Product
  Owner reaches the Console. Refusing actions there would defeat the goal. The orchestrator already
  holds full launch authority without the Console, so serving actions adds none. Every action is
  audited with its session hash. The Product Owner can veto this (open question 2).

**Rejected:**

- *A synchronous action that holds the request open until the launch ends.* It exceeds the request
  time limit, and a phone that drops the connection would not learn the result.
- *Server-side sessions or a CSRF cookie (double submit).* A token derived from the session needs no
  storage, and rotation kills it.

### Decision 5: Grants and the write gate on the `nogg` side

`nogg ticket` and `nogg evidence` are the only write verbs this change adds. Their gate is one module,
`scripts/lib/console_ticket_grants.py`, pure with injected facts. It checks the caller's class first,
using the same computation as CON-011's `nogg api caller`:

| Class | `ticket plan`, `ticket release` | `ticket link <id>` | `evidence add --bead <b>` |
|---|---|---|---|
| `operator` (login terminal) | allowed | allowed | allowed |
| `unknown` (for example the Console service) | only with a valid grant | refused | refused |
| `session` | refused | only the planning session whose record's planning id is this ticket's | only the Lead session whose record's Bead is `<b>` |
| `orchestrator` | refused | refused | refused |
| missing or unrecognised | refused | refused | refused |

- **The grant** is a file `<console_state_dir>/grants/<id>.json`, where the ID is 32 lower-case hex
  characters from 16 random bytes. The Console creates it exclusively with mode `0600` in a `0700`
  directory. It holds the action, the ticket, the plan commit for a release, the creation and expiry
  times (120 s), the action ID and the session hash. `nogg` resolves it only inside the canonical
  Console state directory. It refuses a symlink, a file owned by another user, a wider mode or a
  malformed ID. It claims the file by an atomic rename, so a second use fails, then checks that
  every field matches its own arguments and the clock, and deletes the file. The Console removes
  expired grants when it starts and every ten minutes.
- **Why a grant.** The Console service is neither a terminal nor a session, so its class is
  `unknown`. That class also covers a process that escaped its session's ancestry. The grant proves
  a human act: only the Console writes into its state directory, and agents are kept out of it
  (below).
- **Narrow agent exceptions.** A planner launched for a ticket must link its change, and a ticket's
  Lead must attach evidence. Each exception is proven from the caller's own session record by the
  ancestry proof Nogging already uses for authority. A name in the environment never counts. Each
  exception covers exactly one ticket or one Bead.
- **The orchestrator stays refused.** Planning and releasing a ticket are the Product Owner's acts.
  The orchestrator keeps its existing session commands. Open question 3 asks whether it should also
  be allowed here.
- **Keeping agents out of the Console state.** Stage one required this before the first action, and
  this change does it for every non-orchestrator launch profile:

  | Runtime | What is enforced |
  |---|---|
  | Claude Code | `deny` rules for `Read`, `Edit` and `Write` on `**/.nogging/state/console/**` in `restricted.json` and `trusted.json` |
  | Pi | the guard extension refuses read, write and edit tool calls whose path resolves into a `.nogging/state/console` directory, and shell commands that name it |
  | Antigravity | the same rule in `agy-guard` |
  | Codex | no path rule exists. A restricted Codex writes only in its worktree and has no network, so it can neither write a grant nor reach the Console. A trusted Codex is not fenced: residual risk |
  | Orchestrator | unchanged (floor lifted, Decision 12 of `nogging-console`) |

- **Residual risk, stated.** A process running as the operator's user, outside every fence, can still
  read the secret or write a grant. Stage one already states this risk. What stops such a process is
  the class check: every supervised session is refused even when it holds a grant. To get through, a
  process must escape its session's ancestry and also forge a file. Every action is visible in the
  audit file, in the ticket note and on the board.

**Rejected:**

- *An HMAC token from the Console that `nogg` verifies with the Console secret.* `nogg` would read the
  secret, and the secret file is the same same-user target as the grant directory. A grant is
  simpler and single use.
- *Letting the Console service's `unknown` class write without a grant.* Any process that escaped
  its session's ancestry would then write too.
- *A control socket in the Console.* Node has no peer-credential check (stage one Decision 4).

### Decision 6: `nogg ticket` verbs and their output

- `nogg ticket plan <id> [--grant <g>]` and `nogg ticket release <id> [--plan-commit <sha>] [--grant
  <g>]` print one JSON document like `nogg api` (`data` or `error`, exit 0, 1 or 2). The Console reads
  the answer with the same envelope parser. They write only through `bd` and `nogg session
  launch|kickoff`.
- `nogg ticket link <id> --change <name>` prints the same envelope. It refuses an unknown change
  directory or a change name that is not kebab case, and replaces any earlier `nogg:change:` label.
- `scripts/lib/console_ticket.py` holds the decisions as pure functions (facts and the clock passed
  in). `scripts/nogg` holds only the wiring.
- Error codes: `not_allowed` (with the class), `bad_grant`, `unknown_ticket`, `not_a_ticket` (an
  execution Bead), `ticket_closed`, `planning_lock_held` (with the owner), `usage_denied` (with the
  reset when known), `not_planned`, `plan_not_on_develop`, `plan_changed`, `no_beads`,
  `lead_cap_reached`, `beads_unavailable`, `launch_failed`. `nogg evidence add` adds `bad_type`,
  `too_large` and `too_many`; `nogg api evidence` answers `unknown_evidence`.

### Decision 7: Hand a ticket to a planner

`nogg ticket plan <id>`, after the gate:

1. Refuses an execution Bead, a closed ticket, or a ticket that already has a link.
2. If a planner session for the ticket is live, it answers with that session and launches nothing
   (idempotent by session records).
3. If the canonical planning lock is held, it answers `planning_lock_held` naming the owner and
   launches nothing. It never waits, retries or forces. The Product Owner presses the button again
   later.
4. It launches `nogg session launch --role planning --planning-id ticket-<id> --description
   <kebab title> --bead <id>`. The description is the title in kebab case, at most 40 characters,
   or `ticket` when the title has no letters. A retry after a planner ended without a link uses
   `ticket-<id>-r<N>`, where N counts the earlier planner records plus one. Routing and usage
   admission are `session launch`'s own. A usage denial answers `usage_denied` and records nothing.
5. It sends `nogg session kickoff <name> --message <text>`. The text names the ticket ID and title,
   says to read the ticket with `bd show <id>`, to plan it as a change by the usual planning steps,
   and to run `nogg ticket link <id> --change <change>` after committing and before `plan-end`.
6. It appends a note on the ticket ("handed to planner <session> from the Console at <time>", or
   "by the operator").

The ticket's stage becomes `planning`, then `plan-review` once the link exists and the change is on
`develop` with Beads. If the planner ends without a link, the stage is `planner-ended` and "Hand to
planner" is offered again. The planner's own prompt does not change, because the kickoff carries the
ticket instruction. An operator can link by hand at a terminal.

### Decision 8: Release a plan and launch Leads

`nogg ticket release <id> [--plan-commit <sha>]`, after the gate:

1. Requires a link (`not_planned`). Requires the change directory on local `develop`
   (`plan_not_on_develop`) and at least one Bead with its `openspec:change:` label (`no_beads`).
2. **First release:** it records `nogg_release` metadata (time, the latest `develop` commit that
   touched the change, `console` or `operator`) and a note. When the Console passes
   `--plan-commit`, the plan commit must equal the one the Product Owner saw in the confirmation,
   or the verb answers `plan_changed` and records nothing. A later call with the same plan commit
   skips the record and goes on to step 3. A call after the plan has changed needs a new
   confirmation, which records a new release.
3. **Launch:** the candidates are the change's Beads that `bd ready` lists and that no live Lead
   session holds. The room is `console.max_leads` minus the live Lead sessions of this checkout,
   whoever launched them. For each candidate, while room is left, it runs `nogg session launch
   --role lead --bead <bead>` (plus `--full-access` when `console.lead_access` is `full-access`),
   then `nogg session kickoff <name> --message <text>`. The text is the default Bead kickoff plus
   one line naming the ticket (and in B3 the evidence instruction, Decision 9). Routing and usage
   admission are `session launch`'s own. One Bead's failure or usage denial is reported for that
   Bead and does not stop the others.
4. It answers with the record, the launched sessions, the skipped Beads with reasons, and the room
   left. A full cap with candidates left answers `lead_cap_reached` with that list.

"Release plan" becomes "Start next ready tasks (N)" once a release exists and ready, unheld Beads
remain. Each press is a new confirmed, audited action. That is the only way a next wave starts in
stage two.

**Configuration** (operator-only, in `.nogging/config.json`, read by `nogg`, shown by `nogg api
tickets` and never written by the Console):

- `console.max_leads`: integer 1 to 5, default 5, the brief's "at most five at once";
- `console.lead_access` and `console.planning_access`: `default` (the configured default profile,
  normally restricted) or `full-access`. Default `default`. A restricted Lead cannot push, so its
  ticket gets no pull request until the operator chooses `full-access`. This is deliberate:
  `nogging-console` Decision 4 makes the launch authority per role an operator act.

**Rejected:**

- *One Lead with `session kickoff --change` holding the whole change.* Simple, but it works the
  Beads one at a time, while the brief asks for up to five at once.
- *Automatic next waves from the minutely tick (`nogging-console` Decision 6).* It needs the frozen
  tick (Decision 10). One click per wave also keeps every launch tied to a human act.

### Decision 9: Results and evidence

- **`nogg evidence add --bead <b> [--summary-file <f>] [--screenshot <f>]…`**, gated as in
  Decision 5 (the Lead on that Bead, or the operator). It stores items under
  `.nogging/state/evidence/<bead>/<sha256>.<ext>` in the canonical checkout, with a `manifest.json`
  holding kind, size, type, time and file name. Directories are `0700`, files `0600`, and every
  write is atomic.
- **Limits.** A summary is UTF-8 text of at most 16 KiB. A screenshot is PNG, JPEG or WebP, checked
  by magic bytes (never by file name), at most 5 MiB. SVG and anything else is refused. A Bead keeps
  at most 10 screenshots and one summary; a new summary replaces the old one. A refused item writes
  nothing. The verb appends one note line per call on the Bead.
- **Kickoff.** A ticket Lead's kickoff (Decision 8) asks it to run `nogg evidence add` with a summary
  before `signal done`, and with screenshots only when it changed a user interface. How the Lead
  takes a screenshot is its own concern.
- **`results` in `nogg api ticket`.** For each Bead of the change:
  - the pull request number, from the Lead's latest `done` signal (`PR #<n>`) or else the last
    `PR #<n>` in the Bead's notes;
  - its URL, state (open, merged, closed, draft) and CI state (passing, failing, pending, none), from
    one `gh pr view <n> --json` call with a 10 s timeout, cached for 120 s in `nogg`'s own cache;
  - the summary, scrubbed;
  - the screenshot list (hash, type, size, time).

  A missing `gh`, a failing call or no network gives CI state `unknown` and no URL, never an error.
  A URL is passed on only when it is `https://`.
- **`nogg api evidence <bead> <sha256>`** returns `{type, size, data}`, with the bytes base64
  encoded, for a hash listed in that Bead's manifest. It re-checks the magic bytes and the size. The
  Console client allows 8 MiB of output for this one verb.
- **Serving.** `GET /api/v1/evidence/<bead>/<sha256>` sits behind the session check. It checks the
  name pattern before any process starts. It re-checks the magic bytes, then answers with a fixed
  `Content-Type` from the checked type, `X-Content-Type-Options: nosniff`, `Content-Security-Policy:
  sandbox`, `Content-Disposition: inline` and `Cache-Control: no-store`. At most two evidence reads
  run at once. The ticket view shows the PR link (`rel="noopener noreferrer"`), the CI state, the
  summary as text and the screenshots as images.

### Decision 10: The feature freeze needs no exception

Nothing here changes dispatch, loops, session wake, the minutely tick or Antigravity support. The
`nogg ticket` verbs call `session launch` and `session kickoff`, the supervised path that operators
and the Orchestration Agent use today, and only on an explicit human act. **This replaces
`nogging-console` Decision 6** (a reconciler in the tick) for stages (c) and (d). The freeze
exception that Decision 6 assumed is not needed and is not taken. `AGENTS.md` keeps its freeze text
unchanged. The Pi and Antigravity guard edits of Decision 5 are a security fix, not a feature of the
frozen Antigravity support.

### Decision 11: Tests within the CI budget

The policy is `docs/testing-policy.md`. The whole CI suite has a budget of about two minutes, so:

- Almost every scenario is a **small** test: pure Python functions with Beads answers, records, the
  clock and the grant directory passed in, and pure Console modules under `node --test`.
- Each task has at most a few **medium** tests: `scripts/nogg api …` or `scripts/nogg ticket …` in
  a temporary repository with a stub `bd`, a stub `gh` and stub `session launch|kickoff` answers, or
  the real Console server on `127.0.0.1` port 0 with stub `scripts/nogg`. No real agent, Dolt, tmux,
  herdr, systemd, `gh` or network. Nothing sleeps; clocks are injected.
- The only **large** test is the packed-install check of TASK-TKT-007, which extends
  `scripts/packed-console.test.sh` with one `nogg api tickets` call against a stub `bd`.
- New Python tests for the write side are named `scripts/lib/console_ticket*_test.py` and run
  through a new `scripts/console-tickets.test.sh`. API tests keep the `console_api*_test.py` glob of
  `scripts/console-api.test.sh`. Console tests stay under `console/test/`.
- Contract tests extend stage one's: the HTML-sink scan covers the new views; the child-process
  check also pins the two command words; a new check finds that no Console module writes outside
  its state directory.

### Decision 12: File ownership, parallel lanes and CON-011

| Task | Python side | Console side | Shared entries |
|---|---|---|---|
| TKT-001 | `console_api_tickets.py` | none | `api` dispatch lines, schemas and examples for `tickets`, `ticket`, `roadmap`, installer and package lists, docs/console-api.md headings |
| TKT-002 | none | `server/tickets-source.js`, routes `tickets.js`, `roadmap.js`, `ticket.js`, views `board.*`, `roadmap.*`, `ticket.*` | `routes/index.js`, `index.html`, navigation, docs/console.md headings Board, Roadmap, Ticket |
| TKT-003 | `console_ticket_grants.py`, the `ticket` group skeleton | `server/csrf.js`, `server/grants.js`, `server/actions.js`, `routes/actions.js`, `web/actions.js` | `policy.js`, `nogg-client.js`, launch profiles and guards, `scripts/console-tickets.test.sh`, docs/security-model.md subsection "Console actions" |
| TKT-004 | `console_ticket.py` (plan, link) | `server/actions/plan.js`, the plan panel in `views/ticket.*` | docs/console.md heading Planning a ticket |
| TKT-005 | `console_ticket.py` (release), configuration keys | `server/actions/release.js`, the progress panel | docs/configuration.md, docs/console.md heading Releasing a plan |
| TKT-006 | `console_ticket_evidence.py`, `console_api_evidence.py` | `routes/evidence.js`, the results panel | docs/console.md heading Results |
| TKT-007 | none | none | `scripts/packed-console.test.sh`, README and docs index links, the acceptance report |

- TKT-001 and TKT-003 run in parallel. They meet only in `scripts/nogg` (the `api` dispatch versus
  the new `ticket` group), the installer lists, `docs/console.md` and `CHANGELOG.md`, at different
  places. The second to merge rebases and keeps both.
- TKT-004 to 006 edit `console_ticket.py`, `console_api_tickets.py` and `views/ticket.*` one after
  another, along their dependency chain, so they never edit those files at the same time.
- **CON-011's files are used, not edited:** `console/bin/nogg-console.js`, `login-codes.js`,
  `bind.js`, `service.js`, the audit module, the caller computation, the caller schema,
  `.nogging/launch-prompts/orchestrator.md`, `.claude/commands/orchestrate.md`, and the Console
  section of `docs/security-model.md`. TKT-003 depends on CON-011, calls its caller computation and
  its audit module, and adds its own subsection after CON-011's Console section. If either does not
  fit, the Lead records a discovery instead of editing it.
- `CHANGELOG.md` takes one line per task; resolve conflicts by keeping both lines.

## Release groups and parallel lanes

| Group | Tasks | What the user gets |
|---|---|---|
| B1 See the work (first release) | TKT-001, TKT-002 | Board, Roadmap and ticket detail, read-only |
| B2 Plan and release | TKT-003, TKT-004, TKT-005 | Hand a ticket to a planner, see the plan, release it, Leads start (at most five), progress on the ticket |
| B3 Results | TKT-006, TKT-007 | PR link, CI state, summary and screenshots on the ticket; packed install; unsigned live acceptance |

Explicit edges (`A <- B` means A depends on B): 002<-001; 003<-CON-011 (SPEC-rznf); 004<-001;
004<-002; 004<-003; 005<-004; 006<-005; 007<-006.

- Wave 1: TKT-001 (Python) and TKT-003 (security frame, once CON-011 is integrated) in parallel.
- Wave 2: TKT-002 once TKT-001 is integrated.
- Wave 3 onwards: TKT-004, TKT-005, TKT-006 and TKT-007 one after another.
- The Orchestration Agent cuts a minor release after each group's last task is integrated. B1 can
  ship before B2 is started.

## Risks / Trade-offs

- **Launch authority behind a web page.** This is the largest new risk. Mitigations: named actions,
  CSRF, `Origin`, idempotency, confirmation, the grant, the class check that refuses every session,
  the audit file, a note on the ticket, the Lead cap, and launches through `session launch` with
  its own routing and usage admission. The Console process itself still starts nothing but `nogg`.
- **Same-user residual risk.** This is stage one's risk, now with action authority. A trusted Codex
  is not fenced from the Console state. Decision 5 states the risk; the class check still refuses
  every session.
- **The planner forgets to link.** The ticket shows `planner-ended`, and the operator can link by
  hand. The kickoff text puts the instruction last, just before `plan-end`.
- **A restricted Lead opens no pull request.** The results then show no PR. `console.lead_access`
  is the operator's switch, and its documentation says so.
- **`gh` is slow or offline.** Its result is cached for 120 s and falls back to `unknown`. The board
  never waits for it, because only the detail view reads `results`.
- **The board reads all of Beads every 30 s.** That costs one `bd` list plus one `bd ready`, and
  only while someone is looking.
- **Archive order.** This change modifies a `console` requirement that exists only inside the
  unarchived `nogging-console`. `nogging-console` must be archived first. The archiving planner
  checks that order.

## Migration Plan

New files, new verbs and new configuration keys with safe defaults. A Console without stage two
keeps working, because the new routes and views are additive. Rolling back removes the new files,
the `ticket` and `evidence` groups, the action path in `policy.js` and the profile rules. Tickets
keep their `nogg:change:` labels and `nogg_release` metadata, which are harmless without the
Console. Evidence files stay in the gitignored state directory until removed by hand.

## Open Questions for the Product Owner

Each has a default that this plan uses. A veto changes later tasks only where stated.

1. **Tickets are all Beads, in status columns.** The default kind filter is "human tickets", which
   hides execution Beads. Stage labels are derived, not stored.
2. **Actions from an orchestrator-opened Console.** Default: allowed for every logged-in browser
   session (Decision 4). A veto adds a refusal for sessions whose code the orchestrator created
   (TKT-003).
3. **Orchestrator and ticket verbs.** Default: the Orchestration Agent cannot plan or release a
   ticket; these are the Product Owner's acts. A veto adds it to the gate (TKT-003).
4. **Next waves need a click.** Default: "Start next ready tasks" per wave, with no tick automation
   and no freeze exception (Decisions 8 and 10).
5. **Lead cap.** Default: `console.max_leads` = 5, counting every live Lead of the checkout.
6. **Access level of Console-launched sessions.** Default: the configured default profile
   (restricted). `full-access` is the operator's choice in configuration.
7. **No ticket creation, drag or accept and send-back in stage two.** Default: left for stage three.
