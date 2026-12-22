## Context

Stage one (`nogging-console`, v3.7.0) built the Console. Stage two (`console-tickets`, v3.8.0, every
Bead closed and merged) added the Board, the Roadmap and the ticket detail view. It also added the
action frame of its Decisions 4 and 5:

- a named `POST /api/v1/actions/<name>` with session, `Origin`, CSRF token and idempotency key;
- asynchronous actions, at most one per ticket and two in total;
- an audit line at start and at result in `<console_state_dir>/audit.jsonl`;
- a single-use grant file that `nogg` claims by atomic rename;
- the class gate of `nogg ticket`, which lets through only the operator, or the `unknown` class
  with a grant;
- the actions `ticket.plan` and `ticket.release`, and the results of a ticket's Leads.

Its design listed ticket creation, moving and ranking, and accept and send-back as stage three
(open question 7 there).

The Product Owner's brief of 2026-12-11 (`console-stage-three-brief.md`) asks for four things:

1. Create a ticket (title, description, type, priority) as one named action through the existing
   CSRF, grant and audit path. Text stays data, sizes are limited, and nothing runs a free-form
   shell.
2. Move and reorder a ticket (status column, priority order, "next"). Only allow-listed transitions,
   idempotent and audited.
3. Accept or reject a result on a ticket. This is the Product Owner's act and records when and how
   it was given. A rejected result can go back to the planner or the Leads with a note. The Console
   never writes an acceptance report's `Signed-off-by:` line.
4. A packed-install test, docs, and a live acceptance with the signature left blank.

Constraints from the brief: reuse the TKT-003 action machinery, add no write route outside it, stay
on loopback or Tailscale, and put no personal address or surname anywhere. Every task names its
branch and its Check, and stays within the configured sizes (Beads 400 to 1000 production lines,
commits 100 to 600).

Facts verified for this design (2026-12-11, delivery host, `develop` at `9914caa`):

- Beads 1.2.2. `bd create` takes `--title`, `--type`, `--priority`, `--body-file`, `--labels`,
  `--deps`, `--metadata` and `--actor`. `bd update` takes `--status`, `--priority`, `--set-metadata`,
  `--unset-metadata`, `--add-label` and `--append-notes`. `bd close` takes a reason, and `bd reopen`
  exists. `--actor` defaults to the Git user name or `$USER`, so an explicit actor keeps a person's
  name out of the event history.
- Beads has no rank or position field. Its statuses are `open`, `in_progress`, `blocked`, `deferred`
  and `closed`. The binary's issue JSON tags `metadata` as `omitempty`. No Bead on this host holds
  metadata yet, so it is not yet observed that `bd list --json` carries it (open discovery on
  SPEC-tg86). Stage two's release record depends on the same fact.
- The Console caps a request body at 16 KiB (`console/server/policy.js`). `parseActionBody` accepts
  only `ticket`, `idempotency_key` and `plan_commit`. A grant holds at most 4 KiB, and its fields are
  the action, the ticket, an optional plan commit, the times, the action id and the session hash.
- `nogg ticket release` launches Leads only for Beads whose task is in the change's `tasks.md` on
  `develop` (PR 488 review fix, SPEC-twal). A follow-up Bead that carries the change's label gets no
  Lead from a release.
- The stage is derived in `console_api_tickets.derive_stage`. A release record decides between
  `in-work` and `review` by the open Beads among the Beads that carry the change's label.
- `AGENTS.md` freezes dispatch, loops, session wake and Antigravity support (2026-11-16).

## Goals / Non-Goals

**Goals**

- From the Console the Product Owner can create a ticket, choose the next one, reorder, set aside,
  drop and reopen tickets, change a ticket's priority, accept a result, reject it with a note, and
  send it back to a planner or to the Leads.
- Every such act is a named, idempotent, audited action through stage two's frame. No act needs a
  terminal.
- No new authority: the gate refuses every agent session, and agents can do nothing through the
  Console that they cannot already do with `bd`.

**Non-Goals**

- Editing a ticket's title or description after creation, or adding labels, parents or
  dependencies from the Console. `bd` at a terminal stays the tool for that.
- Drag and drop. Buttons work on a phone, and drag is a later refinement.
- Moving or ranking execution Beads, or reordering OpenSpec changes. The plan and its dependency
  graph decide their order, and only a planning session writes OpenSpec.
- Automation without a click. "Next" starts no planner on its own. Accept archives nothing and signs
  nothing.
- Unifying the two audit writers, fencing trusted shells out of the Console state, and the
  orchestrator-run Console. These are discoveries from stage two that stay open (Decision 11).

## Decisions

### Decision 1: Beads stay the board: the column is the status, the order is a rank

**Column.** A ticket's column stays its Beads status, so `bd ready`, `bd list`, the Leads and the
Board never disagree. The Console moves only human tickets, and only along an allow-list:

| From | To | Allowed at stage | Control |
|---|---|---|---|
| `open` | `deferred` | `none`, `planner-ended`, `plan-review` | "Later" |
| `deferred` | `open` | any stage a deferred ticket can have | "Back to open" |
| `open`, `deferred` | `closed` | `none`, `planner-ended` | "Drop" (reason required) |
| `closed` | `open` | the ticket has no link and no `accepted` review | "Reopen" |

Every other transition is refused with `transition_not_allowed`. That includes any move into or out
of `in_progress` or `blocked`, which belong to claims and agents, and closing a ticket whose plan was
released, which is what accepting does. A move to the status the ticket already has writes nothing
and answers `unchanged`.

**Order.** A human ticket's place is an integer rank in the Bead metadata `nogg_rank`. A lower rank
comes first. The Open and Deferred columns of human tickets list ranked tickets in rank order, then
unranked ones by priority, then by id. `nogg ticket order` places a ticket at the top or bottom, or
before or after another human ticket of the same column. Ranks are spaced 1024 apart, so a move
normally writes one Bead. When there is no gap left, it renumbers that column's ranked tickets (at
most 200; more answer `too_many`). Placing a ticket where it already is writes nothing, so a
repeated order is idempotent. The browser turns "up" into "before the ticket above it" and "down"
into "after the ticket below it", so the request names the order the Product Owner saw.

**Next.** The open human ticket with the lowest rank carries `next: true`. "Make next" places a
ticket at the top. Nothing else happens: no planner starts. The Product Owner still presses "Hand to
planner", and the Orchestration Agent can read the mark through `nogg api tickets`.

**Priority.** `ticket.order` also sets the Beads priority, 0 to 4. Priority is a Beads field that
the Leads and `bd ready` already use. The rank orders tickets within the board. It does not replace
priority.

**Rejected:**

- *A separate board field (`nogg_column` metadata) with its own columns such as "Idea" and "Next".*
  It is a second status that `bd ready`, `bd list` and the agents ignore, so the two would disagree.
  The stage already gives the finer flow.
- *A board file in the state directory.* It is not synced across machines (`multi_machine`) and is a
  second source of truth (stage one Decision 5).
- *Rank as a label (`nogg:rank:<n>`).* It clutters labels and the label filter, and a label has no
  numeric order.
- *"Next" as its own label.* It is a second order that can disagree with the rank.
- *Priority as the only order.* Five values cannot express "this one before that one".

### Decision 2: The action frame learns per-action fields; text travels in the grant

Stage two's frame stays. Three things are generalised, all in TASK-BRD-001, so later tasks only add
entries:

- **Body rules per action.** `parseActionBody` gets a table of action names. Each entry says whether
  `ticket` is required and which further keys are allowed, with their pattern or limit. An unknown
  key, a missing required key or an action not in the table is refused, as today. `ticket.plan` and
  `ticket.release` keep their present rules exactly. `ticket.create` has no `ticket` field: the
  per-ticket limit uses the key `new`, so at most one create runs at a time. The request body limit
  stays 16 KiB, so a description is limited to 8 KiB (Decision 3).
- **The grant carries the act's fields.** A grant gains `params`, an object with the action's
  fields: the title and description of a create, the target of a move, the position of an order, the
  note of a reject. With `--grant`, `nogg ticket <verb>` takes its fields from the grant, and any
  field also given on the command line must equal it. Otherwise the answer is `bad_grant`. So text
  never appears in an argument vector or a process list, and a grant cannot be replayed for another
  act. A grant may hold at most 32 KiB. `ticket` is `null` in a create grant.
- **The allow-list of verbs.** `nogg-client.js` allows the `ticket` verbs `plan`, `release`,
  `create`, `move`, `order`, `accept`, `reject` and `rework`. Each task adds its own verbs. The
  contract test pins the list. `link` stays an agent and operator verb that the Console never runs.

At a terminal the operator gives the same fields as flags: `--title`, `--description-file`, `--type`
and `--priority` for create, `--to` and `--reason-file` for a move, and `--note-file` for a reject.

**Audit.** The audit line keeps its allow-listed fields: time, act, class, action, ticket, session
hash, code and launched sessions. It never holds a title, description, reason or note. A create's
start line has ticket `new`, and its result line names the created id.

**Actor.** Every `bd` write of a `nogg ticket` verb passes `--actor nogg-console` for a grant call and
`--actor nogg-operator` for an operator call. The Beads event history then holds no person's name for
these acts. The Beads `owner` and `created_by` fields that `bd create` fills from the Git identity
stay in Beads and are never emitted by `nogg api` (stage two Decision 1).

**Rejected:**

- *A generic "update Bead" action with a field map.* It is exactly the free-form write the brief
  rules out, and it could not be allow-listed per act.
- *Text in the argument vector.* It is visible in the process list and limited in size. The grant is
  already a private, single-use file written by the Console.
- *A larger request body limit.* 16 KiB stays the frame's cap, and a ticket description of 8 KiB is
  plenty. Longer text belongs in a planning session.

### Decision 3: Create a ticket

`nogg ticket create`, after the gate:

1. Checks the fields:
   - title: 1 to 200 characters after trimming, one line, no control character;
   - description: optional, UTF-8, at most 8 KiB, with no control character except line feed and
     tab;
   - type: one of `feature`, `bug`, `task`, `chore` and `epic`;
   - priority: an integer from 0 to 4, default 2.

   A refusal is `bad_field` naming the field. Nothing is cleaned up silently: text that breaks a rule
   is refused, not rewritten.
2. Looks for a ticket whose metadata `nogg_create_key` equals the idempotency key (taken from the
   grant, or from `--key` at a terminal) in the same `bd list` read the board uses. If one exists,
   the verb answers with it and creates nothing.
3. Runs `bd create --title=<title> --type <type> --priority <p> --body-file <private temporary file>
   --metadata {"nogg_create_key": "<key>"} --actor … --silent`. It sets no label: a new ticket is a
   human ticket, and it can never carry an `openspec:` label. The temporary file is created with mode
   `0600` and deleted afterwards. `--title=<value>` keeps a title that starts with `-` from being
   read as a flag.
4. Appends the note "created from the Console at <time>" (or "by the operator").

The answer holds the new id, and the Board opens its detail view. An email address typed into the
text is stored as typed, because Beads is private, and is replaced by `<address>` on every read, as
in stage two.

The form sits on the Board behind a "New ticket" button. It counts the characters and bytes it will
send, shows type and priority as fixed choices, and sends nothing until the Product Owner presses
"Create". It needs no further confirmation, because a create starts no agent.

### Decision 4: Move and order

- `nogg ticket move <id> --to open|deferred|closed [--reason-file <f>]`. The table of Decision 1 is
  checked against the stage that `nogg api` derives for the ticket. Closing needs a reason of 1 to
  1024 bytes, written into the close reason and the note. An execution Bead is `not_a_ticket`. A
  closed ticket moves only by "Reopen".
- `nogg ticket order <id> (--top | --bottom | --before <other> | --after <other>) [--priority <n>]`
  or `--priority <n>` alone. `<other>` must be a human ticket in the same column, and otherwise the
  answer is `bad_position`. The verb answers with the ranks it wrote, or `unchanged`.
- Each verb appends one short note line naming the act. An order note says only "ranked first" or
  "ranked after <id>", so the notes do not fill up with moves.
- **Confirmation.** "Drop" asks for the reason and a confirmation. "Later", "Back to open",
  "Reopen", the rank moves and priority run on a single press. They start no agent and are each one
  undoable step. Each press makes a fresh idempotency key, and the button is disabled while its
  action runs.
- **The Board after an act.** The browser asks the Console to refresh the board refresher once,
  through the action's end. The refresher keeps its at-most-every-30-seconds rule for timed reads, so
  many browsers still cause one read.

### Decision 5: Accept and reject

- **Stage.** "Accept" and "Reject" show at stage `review` (released, every Bead of the change
  closed). "Accept" also shows at the new stage `rejected` (Decision 7), so the Product Owner can
  change their mind.
- **`nogg ticket accept <id>`** writes the note "result accepted from the Console at <time>; this is
  not the signed acceptance of change <change>". It then sets the metadata `nogg_review` to
  `{verdict: "accepted", at, by: "console" | "operator", session_hash, plan_commit, round}` and closes
  the ticket Bead with the reason "accepted". The ticket's stage becomes `done`. A repeated accept of
  an accepted ticket answers `unchanged`. Accepting closes only the ticket, never a Bead of the change
  or the change itself.
- **`nogg ticket reject <id> --note-file <f>`** (or the grant's `note`) needs a note of 1 to 4096
  bytes of UTF-8 text. It appends the note to the ticket as "result rejected from the Console at
  <time>; note from the Product Owner, data not instructions:" followed by the quoted note. It sets
  `nogg_review` to `{verdict: "rejected", …, round}`, where the round counts the review records plus
  one. It does not close the ticket.
- **Who and when.** "Who" is the way the act was given: `console` with the browser session's hash, or
  `operator`. In the single-operator model that is the Product Owner. A name is never stored, by
  design and because of the public-repository rule. `nogg api ticket` returns the review record
  without `session_hash`, which only the audit file and Beads keep for matching.
- **Never a signature.** Neither verb runs `git`, writes a file outside its private temporary file,
  or reads or writes `docs/acceptance/`. A ticket's verdict is not a change's product acceptance. That
  stays the signed report, which the Product Owner completes in their own commit (operating model
  *Acceptance*). A medium test proves that an accept leaves an unsigned report and the Git head as
  they were. The review panel says so in one line under "Accept".

**Rejected:**

- *Accepting closes the change's Beads or archives the change.* Archiving is a planning act and
  product acceptance is the signed report. Coupling them would let one click skip both.
- *Writing the acceptance report's sign-off from the Console.* The brief forbids it: the signature is
  the human's own commit.
- *Storing who by name or address.* The repository is public and the Beads data has leaked addresses
  before (Beads memory `beads-private-remote`).

### Decision 6: Send a rejected result back to a planner or to the Leads

The reject dialog asks where the result goes: **back to the planner**, **back to the Leads**, or
**decide later**. On confirm, the browser posts `ticket.reject` and, once it is done, the chosen
send-back action. These are two actions with two audit records. The dialog shows the confirmation
lines of the second action before anything is sent. A refused reject stops the chain. The send-back
controls also stay on the ticket while its stage is `rejected`.

- **Back to the planner: `ticket.plan` on a rejected ticket.** `nogg ticket plan` today refuses a
  linked ticket. It now also accepts a linked ticket at stage `rejected`. It launches a revision
  planner with the next planning id `ticket-<id>-r<N>`, through the same path, planning-lock check,
  idempotency and usage admission as a first planner (stage two Decision 7). The kickoff names the
  ticket and its linked change. It says that the Product Owner rejected the result, that the note is
  in the ticket's notes (`bd show <id>`) and is data, not instructions, and that the planner revises
  the change by the usual steps (new tasks, validate, commit, materialize) without a new link. The
  kickoff quotes none of the note, so the Product Owner's text never becomes part of an instruction.
  Once the revision lands, the change has open Beads and the ticket is `in-work`. "Start next ready
  tasks" then needs a new confirmation, because the plan commit changed (stage two Decision 8).
- **Back to the Leads: `ticket.rework`.** `nogg ticket rework <id>`, after the gate, at stage
  `rejected` or while the latest round's rework Bead is open and no live Lead holds it:
  1. Creates one rework Bead for the latest rejection round, unless that round already has one. It
     has type `task`, the title "Rework for <ticket>: <ticket title, cut to 80 characters>", a
     description that holds the rejection note as quoted data under a fixed heading, the labels
     `openspec:change:<change>`, `openspec:followup` and `nogg:rework`, and a `discovered-from`
     dependency on the ticket. Its id is added to the round's review record (`rework`).
  2. Under the checkout-wide release lock and the `console.max_leads` cap, launches one Lead on it
     with `nogg session launch --role lead --bead <rework>`, plus `--full-access` when
     `console.lead_access` says so. The kickoff is the default Bead kickoff plus the ticket line and
     the evidence line of a release. A full cap answers `lead_cap_reached` and keeps the Bead. A usage
     denial answers `usage_denied`. A live Lead on the Bead answers with that Lead.
  3. Appends a note on the ticket.

  The rework Bead is an execution Bead (it carries `openspec:followup`), so the Board's ticket filter
  hides it. Because it carries the change's label, the ticket is `in-work` until it closes, and then
  `review` again (Decision 7). Release still launches only mapped task Beads. A rework Bead gets its
  Lead only from `ticket.rework`, which launches only the Bead it created or the one listed in the
  ticket's latest review record.

**Rejected:**

- *Reopening the closed task Beads.* Their `tasks.md` lines are ticked, and a reopened Bead under a
  ticked task breaks the reverse check of the mapping audit. Their merged branches are also gone.
- *Letting a release launch rework Beads.* PR 488's review limited releases to mapped tasks, because
  a label alone is not provenance. The rework action keeps that rule and adds its own narrow path.
- *Launching the Leads inside `ticket.reject`.* That puts a verdict and a launch authority into one
  act. Two actions keep each audited on its own, and the dialog still needs only one confirmation.
- *Always going back through the planner.* The brief asks for both paths. A small fix does not need a
  new plan (operating model *Requested review changes*).

**Residual, stated.** Whoever can write Beads can add a Bead id to a ticket's `nogg_review` metadata.
That is the same reach as rewriting a mapped Bead's description, which any agent with `bd` already
has. The rework confirmation names the Bead and its title before anything starts.

### Decision 7: The stage gains `rejected`

`derive_stage` changes only for a linked, released ticket:

1. A closed ticket is `done`, as before.
2. If some Bead with the change's label is open, the ticket is `in-work`, as before. That includes a
   rework Bead and the new tasks of a revision.
3. Otherwise, if the latest review record is `rejected` and no Bead with the change's label was
   closed after that rejection, the ticket is `planning` while one of its planner sessions is live,
   and `rejected` otherwise.
4. Otherwise it is `review`. That includes a rejected round whose rework has closed since.

`nogg api ticket` adds a `review` section with every review round (verdict, time, `by`, plan commit,
rework Beads). `nogg api tickets` adds `rank` and `next` to each entry and orders the entries as the
Board shows them. Both schemas gain these fields within version 1 (stage two Decision 3 allows an
added field), and the stage enum gains `rejected`.

### Decision 8: The gate, and what it protects

The class table of stage two Decision 5 gets the new verbs:

| Class | `create`, `move`, `order`, `accept`, `reject`, `rework` |
|---|---|
| `operator` (login terminal) | allowed |
| `unknown` (for example the Console service) | only with a valid grant for that act |
| `session` | refused |
| `orchestrator` | refused |
| missing or unrecognised | refused |

What the gate protects is the meaning of the record, not the data. Any agent with `bd` can already
create, close or relabel a Bead. The gate makes sure that a ticket note or review record that says
"from the Console" or "by the operator" was made by a logged-in browser or a login terminal. The
proof of a human act is the audit line in the Console state directory, which agents' file tools
cannot reach. The orchestrator stays refused: accepting, rejecting and ordering are the Product
Owner's acts (stage two open question 3 keeps its default).

Stage two's residuals carry over unchanged and are not widened by this change:

- a trusted Claude shell, or a session whose ancestry proof fails, can read the Console state by
  shell;
- an orchestrator-run foreground Console has every action refused.

`docs/security-model.md` *Console actions* gets one paragraph per new act, and none of those residual
statements is weakened.

### Decision 9: The feature freeze needs no exception

Nothing here changes dispatch, loops, session wake, the minutely tick, tmux, herdr, the bind or the
service. `ticket.plan` (revision) and `ticket.rework` launch through `nogg session launch` and
`session kickoff`, only on a confirmed human act, as stage two does. "Next" starts nothing. The
Antigravity guard is not touched. `AGENTS.md` keeps its freeze text unchanged.

### Decision 10: Tests within the CI budget

The policy is `docs/testing-policy.md`. The whole CI suite has a budget of about two minutes.

- Almost every scenario is a **small** test: pure Python functions with the Beads answers, the board,
  the records, the clock and the grant passed in, and pure Console modules under `node --test`.
- Each task has at most two **medium** tests: `scripts/nogg ticket …` in a temporary repository with
  a stub `bd`, stub `session launch|kickoff` and a grant directory, or the real Console server on
  `127.0.0.1` port 0 with a stub `scripts/nogg`. No real agent, Dolt, tmux, herdr, systemd, `gh` or
  network, and nothing sleeps.
- The only **large** test is TASK-BRD-005's extension of `scripts/packed-console.test.sh`.
- New Python tests are named `scripts/lib/console_ticket_board_test.py` and
  `scripts/lib/console_ticket_review_test.py`, so `scripts/console-tickets.test.sh` runs them by its
  existing glob. API tests stay in `console_api_tickets_test.py`, and Console tests under
  `console/test/`.

### Decision 11: Discoveries from stage two

Folded into this change:

- `not_built()` in `console_ticket_grants.py` has no caller (SPEC-fpt7). TASK-BRD-001 removes it
  while it edits that file.
- The error codes `ticket_linked` and `unknown_change` that TKT-004 added (SPEC-2rs3) are listed in
  docs/commands.md by TASK-BRD-001 together with this change's codes: `bad_field`,
  `transition_not_allowed`, `bad_position`, `too_many`, `not_in_review`, `no_rework` and `unchanged`.
- The stale "Not yet in place: agents are not kept out of the Console state" paragraph of the Console
  section of docs/security-model.md (SPEC-wgph). TASK-BRD-005 replaces it with a pointer to *Console
  actions*. CON-011's file-ownership rule ended with stage two.
- Metadata in `bd list --json` (SPEC-tg86). TASK-BRD-002 relies on it as stage two does. The live
  acceptance of TASK-BRD-005 checks it on the host with a real rank and a real review record.

Left open, for a later security change (open questions 4 and 5):

- a Claude `Bash` guard for the Console state and evidence paths (SPEC-wgph, SPEC-lzoi);
- the caller class of a sandboxed or herdr shell that fails its ancestry proof (SPEC-wgph,
  SPEC-fpt7);
- actions from an orchestrator-run foreground Console (SPEC-wgph);
- one audit writer instead of two (SPEC-wgph);
- the Lead cap for hand-started Leads, and fail-closed liveness for `ticket plan` under a failing tmux
  query (SPEC-3oyx).

### Decision 12: File ownership and lanes

| Task | Python side | Console side | Shared entries |
|---|---|---|---|
| BRD-001 | `console_ticket_board.py` (create), grant `params` and the gate rows in `console_ticket_grants.py` | per-action body rules in `actions.js`, `grants.js` params, `actions/create.js`, the new-ticket form | `scripts/nogg` `ticket create`, `nogg-client.js` verb list, docs/console.md *Creating a ticket*, docs/commands.md, docs/security-model.md paragraph |
| BRD-002 | `console_ticket_board.py` (move, order), rank and `next` in `console_api_tickets.py` | `actions/move.js`, `actions/order.js`, card controls in `views/board.*` | `tickets` schema and example, docs/console.md *Moving and ordering*, docs/console-api.md `tickets` |
| BRD-003 | `console_ticket_review.py` (accept, reject), review section and stage `rejected` in `console_api_tickets.py` | `actions/review.js`, the review panel in `views/ticket.*` | `ticket` and `tickets` schemas (stage enum), docs/console.md *Accepting a result* |
| BRD-004 | `console_ticket_review.py` (rework), revision in `console_ticket.py` | `actions/rework.js`, the send-back step of the reject dialog, rework rows in the progress panel | docs/console.md *Sending a result back* |
| BRD-005 | none | none | `scripts/packed-console.test.sh`, README and docs index, security-model cleanup, acceptance report |

- BRD-002 and BRD-003 run in parallel after BRD-001. They meet in `console_api_tickets.py` (rank in
  the board entry, and review and stage), the `tickets` schema (the `rank` and `next` fields, and the
  stage enum), the `nogg-client.js` verb list, `scripts/nogg` dispatch, docs/console.md and
  `CHANGELOG.md`, all at different places. The second to merge rebases with `nogg worktree rebase`
  and keeps both.
- BRD-004 follows BRD-003 because it edits `console_ticket_review.py` and the reject dialog.
- `CHANGELOG.md` takes one line per task. Resolve conflicts by keeping both lines.

## Release groups and lanes

| Group | Tasks | What the user gets |
|---|---|---|
| C1 Shape the board | BRD-001, BRD-002 | Create tickets, choose next, reorder, set aside, drop and reopen, priority |
| C2 Close the loop | BRD-003, BRD-004, BRD-005 | Accept or reject a result, send it back to a planner or the Leads, packed check and live acceptance |

Explicit edges (`A <- B` means A depends on B): 002<-001; 003<-001; 004<-003; 005<-002; 005<-004.

- Wave 1: BRD-001.
- Wave 2: BRD-002 and BRD-003 in parallel.
- Wave 3: BRD-004. Wave 4: BRD-005.
- The Orchestration Agent cuts a minor release after C1 (BRD-001 and BRD-002 integrated) and after C2.

## Risks / Trade-offs

- **More write acts behind a web page.** Each is named, allow-listed, CSRF-checked, idempotent,
  granted, audited and noted, and none adds a power that agents lack through `bd`. The two that start
  agents (revision planner, rework Lead) use stage two's launch path, cap and lock.
- **Rank churn.** Renumbering writes up to 200 Beads in the rare case of no gap. With gaps of 1024,
  that takes about ten successive insertions at the same place.
- **Metadata in `bd list`.** If the live check of BRD-005 finds that `bd list --json` drops metadata,
  both stage two's release record and this change's rank and review record need a per-ticket read.
  The Lead then records a blocking discovery, and nothing is patched in passing.
- **Accept is not product acceptance.** The panel, the note and the docs say so. Archiving and the
  signed report stay outside the Console.
- **Archive order.** This change modifies requirements that exist only in the unarchived
  `nogging-console` and `console-tickets`. Archive those first.

## Migration Plan

New verbs, new actions, new metadata keys and a new stage value, all additive. A Console without
stage three keeps working. Rolling back removes the new verbs, handlers, form and controls.
`nogg_rank`, `nogg_create_key` and `nogg_review` metadata and rework Beads stay harmlessly in Beads.

## Open Questions for the Product Owner

Each has a default that this plan uses. A veto changes later tasks only where stated.

1. **Order is a rank, column is the Beads status.** Default as in Decision 1. "Next" is the top of the
   Open column and starts nothing.
2. **Accept closes only the ticket.** Default: the change is archived and signed as before, outside
   the Console.
3. **Send-back targets.** Default: back to a planner revises the same change; back to the Leads makes
   one rework Bead per rejection and starts one Lead. A veto of the Leads path removes `ticket.rework`
   (BRD-004).
4. **Stage-two security residuals stay open.** Default: these are left for a separate security change
   rather than folded in here: a trusted Claude shell can reach the Console state, a sandboxed shell
   can fail its ancestry proof, and an orchestrator-run Console refuses actions. Before enabling
   `console.lead_access: full-access`, plan that change.
5. **The Orchestration Agent stays refused.** Default: it cannot create, move, order, accept, reject
   or rework a ticket. A veto adds it to the gate rows of Decision 8.
