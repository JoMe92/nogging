## Context

The Console is a separate Node component with no runtime dependency and no build step
(`console/package.json`). It learns state only through `nogg api` and changes state only through
allow-listed `nogg ticket` verbs that carry a single-use grant (`console-tickets` Decisions 5 and 6,
`console-board-actions` Decision 2). Its pages use the shared tokens and components of the design
system (`console-settings-and-polish` Decision 9; TASK-CSP-006 to 008 are integrated). Stage five
(`console-observability`) adds a Cockpit as the start page and moves the Overview to `#/overview`
(TASK-CKP-001 is closed, and its pull request is waiting to merge). It also adds the Roadmap's ready
frontier and the throughput "flow line" (TASK-CKP-006, open).

What was checked on the host on 2026-12-11 for the Product Owner's five points:

- The Console service (`nogg-console-nogging.service`) runs from the main checkout at `develop`
  5084e1e and was restarted at 18:51 CET. The navigation has Overview, Board, Roadmap and Settings,
  with no Agents entry. `#/agents` opens Settings › Routing. That page shows the routing tables first
  and then "What each running session uses". It reads the session list from `nogg api routing`, which
  counts session records whose lifecycle is `starting`, `running` or `idle`.
- An Overview card's status line is `statusText()`: the status label, then the source. A Lead that has
  sent a fresh `done` signal but whose session is still up shows "Done · record". The same session
  counts as running in Settings. Both pages are right by their own words, and the words differ.
- Beads: 803 records, 555 edges (533 `blocks`, 12 `parent-child`, 9 `discovered-from`, 1 `related`),
  the first one created 2026-08-31. No change has an epic, and no open change has a linked human
  ticket. The Roadmap's items are therefore the changes themselves.
- `bd list --json` carries `owner` and `created_by`. These are private and must never leave
  `nogg api`.

## Goals / Non-Goals

**Goals**

- One job per page, and no list or count shown on two pages.
- One session vocabulary (`running`, `idle`, `ended`) and counts that agree everywhere.
- A chart of the order of work beside the Roadmap's list. The Product Owner can reorder it by drag
  or menu, and a refusal comes with its reason.
- A Graph page: the whole Beads graph and its history in 2D, usable offline and on a phone.

**Non-Goals**

- Durations, dates, estimates or a Gantt chart.
- Making the Orchestration Agent start work in the recorded order. That is a dispatch feature and is
  frozen (Decision 11).
- Editing dependencies or conflicts from the Console. Adding or removing a Beads dependency stays a
  planning act.
- A 3D view, a third-party graph library, or a canvas renderer.
- Changing Beads data from the Graph page. It is read-only.

## Decisions

### Decision 1: One job per page

| Page | Address | Its one job | It does not show |
| --- | --- | --- | --- |
| Cockpit | `#/`, `#/cockpit/…` | What needs the Product Owner now, and the system's health | single sessions, configuration |
| Agents | `#/agents` (`#/overview` too) | Every session, live, grouped by role, with the session counts | configuration |
| Board | `#/board` | Human tickets and their stages | execution Beads |
| Roadmap | `#/roadmap` | The changes, their progress and the order of work | sessions |
| Graph | `#/graph` | The whole Beads graph and its history | anything editable |
| Settings | `#/settings/…` | Configuration: models per tier, routing, defaults | sessions |

The Overview is renamed **Agents**, because "Overview" next to a Cockpit says nothing. It keeps its
content: the groups, the specialists under their Lead, and the ended sessions collapsed. It moves to
`#/agents`, and `#/overview` stays an alias, so stage five's address keeps working. Settings › Routing
loses its session table. The model, effort and tier of a session are already on its Agents card and
on its session page. `nogg api routing` drops its `sessions` part and bumps its schema's minor
version. The navigation becomes Cockpit, Agents, Board, Roadmap, Graph, Settings.

Point 2 of the review was only partly a stale build: a tab opened before the merge at 16:03 still
showed the old Agents entry. The old address leading to Routing and the session table under it are
real, and this decision removes both.

### Decision 2: One session state, derived once

Every session entry of `nogg api sessions`, `nogg api session` and `nogg api watch` gains `state`.
One pure rule in `scripts/lib/console_api.py` derives it:

- `ended` when the record has an end time, its lifecycle is terminal (`stopped`, `failed`, `ended`,
  `exited`, `done`, `completed`, `killed`), or the live classification proves the process gone.
- `running` when not ended and a turn is in progress: the live status is `working` (including
  waiting on background work), or the lifecycle is `starting`.
- `idle` otherwise, while the session is not ended: no turn in progress, waiting for input, at a usage
  limit, after a `done` or `blocked` signal, or with an unknown live status.

The existing `status` and `status_source` stay as they are, so no client breaks. They become the
**note**, shown after the state word: "idle · signalled done 12 min ago", "idle · needs input",
"idle · usage limit, resets 14:30", "running · working". The state word comes first on every card,
headline and table, and a note never replaces it.

Counts: a group's badge on Agents shows the open sessions as "3 running · 4 idle". Ended sessions are
counted apart, as "ended in the last 24 hours". The Board's "live Lead", the ticket page and the
Cockpit's health line all use the same field. `ACTIVE_STATES` in the routing, tickets and watch readers
is replaced by the one rule, so no reader counts lifecycle states of its own. The Cockpit's health
panel (TASK-CKP-002, not started) counts sessions per role by this state. Its Bead depends on this
change's first task and carries a note saying so.

A record that still says `running` while its process is gone becomes `ended`, with the note "record
not closed". A Lead that has signalled `done` but is still up is `idle · signalled done`. That is
the case the Product Owner saw, and from now on it reads the same on every page.

### Decision 3: The order of work is steps, kept in one plan record

The items are the open changes on the Roadmap. A change that is done or archived leaves the chart. The
**plan** gives some changes a step number. Changes in the same step run in parallel, and step 1 comes
before step 2. Steps have no dates and no lengths.

The plan is kept in Beads, so it is shared across machines (`multi_machine`) and has a history. It
lives in **one** Beads record with the label `nogging:roadmap-plan`, of type `chore`, created on
first use. Its metadata key `nogg_roadmap` holds `version` (an integer), `steps` (change name to
step), `conflicts` (Decision 5) and `updated_at`. No person is ever stored there. The Board, the
Roadmap's ticket lists, `bd ready` dispatch and the Graph's change clusters leave this record out by
its label. No Bead of a change is written when the order changes.

The **displayed step** of a change is its recorded step. A change with no recorded step gets the
earliest step after every change it depends on, marked "suggested". Displayed steps are numbered from
1 with no gaps. A recorded step that a newer dependency contradicts is shown with a warning ("now
waits on X; move it") and is never changed silently.

A dependency between changes is derived on every read: change X depends on change Y when an open Bead
of X depends, by a `blocks` edge, directly or through other open Beads, on an open Bead of Y. Closed
Beads do not count. The evidence is the first such edge, as Bead ids with their task ids.

`nogg api roadmap` gains `order`: the plan version, the steps with their changes (recorded or
suggested), the dependencies between changes with evidence, the conflicts, and the warnings. Its
existing fields and TASK-CKP-006's new fields stay unchanged.

The chart sits beside the list on a wide screen and above it on a phone. On a phone it becomes a
vertical list of steps.

### Decision 4: A move is checked by the verb, refused with a reason

Moves are "join step N" (run in parallel with it) and "new step before N" or "after N". A pointer drag
onto a step joins it, and a drag onto the gap between two steps makes a new step. A "Move" menu on
every chart item offers the same moves for a phone and for the keyboard. There is no drag-only path.

`nogg ticket roadmap --change <c> --join <n> | --before <n> | --after <n> --version <v>` refuses:

- `must_not_run_in_parallel` when the change would share a step with a change it depends on, a change
  that depends on it, or a change it has a recorded conflict with;
- `would_run_before_prerequisite` when the change would come before a change it depends on, or after
  a change that depends on it;
- `plan_changed` when `--version` is not the current plan version. The Console reads again and shows
  the newer plan;
- `unknown_change` when the change is not open on the Roadmap.

A refusal names both changes and the evidence: the two Bead ids and task ids for a dependency, or the
recorded reason for a conflict. The Console shows that text as the reason. While a drag is under
way, the browser checks the target against the `order` evidence it already holds. A forbidden target
is marked with the reason before the drop. The verb is still the authority, and it checks again
against the Beads of that moment.

A move that is allowed writes the new `steps` and `version + 1` to the plan record in one Beads
update. When the plan record is missing, the verb creates it first. A move that changes nothing
answers `unchanged` and writes nothing.

### Decision 5: Conflicts are recorded by the operator or a planner

A conflict says two changes must not run in parallel without depending on each other, for example
because both rewrite `console/web/router.js`. `nogg roadmap conflict add <a> <b> --reason <text>`,
`remove <a> <b>` and `list` read and write the plan record's `conflicts`. A reason has at most 200
characters, is stored and shown as text, and never names a person. They are allowed for the operator
and for a planning session, and refused for Leads, specialists and the Orchestration Agent with
`not_allowed`. They are not Console actions: the Console shows conflicts on the chart and does not
change them. `docs/operating-model.md` tells a planner to record a conflict when two changes it plans
will meet in the same files.

### Decision 6: `ticket.roadmap` runs through the stage-two action frame

The named action `ticket.roadmap` uses `POST /api/v1/actions/ticket.roadmap`, with the session,
`Origin`, CSRF and idempotency checks, a single-use grant whose `params` are `change`, `placement`
(`join`, `before`, `after`), `step` and `version`, the audit line, and the stage-two envelope. The
verb `roadmap` joins the Console's allow-listed ticket verbs and the write gate's table. It allows the
operator class and the `unknown` class with a valid grant. It refuses the `session` and
`orchestrator` classes, even with a grant. A Beads event, an audit line or the plan record holds no
person. The grant has no `ticket` field (like `create`). The act needs no confirmation dialog,
because it launches nothing and is undone by the next move.

### Decision 7: The graph is drawn as SVG with no library, laid out on the server

The renderer options, judged on the Console's constraints (no runtime dependency, no build step,
local assets only under a strict CSP, offline, phone):

| Option | Weight added | Offline / CSP | Phone | Accessible text | Verdict |
| --- | --- | --- | --- | --- | --- |
| Hand-written SVG, server layout | ~0 KB library, ~25 KB own code | yes | yes, crisp, pinch | yes, real elements | **chosen** |
| Cytoscape.js | ~370 KB minified | vendored file to maintain | heavy at 800+ nodes | canvas, no | rejected |
| sigma.js + graphology (WebGL) | ~200 KB | vendored | WebGL varies on phones | canvas, no | rejected |
| d3 (force or dag modules) | 30–90 KB, needs bundling | vendored, several files | ok | yes (SVG) | rejected: it lays out in the browser, which Python does once |
| ELK.js | ~1.4 MB | vendored | slow | n/a | rejected |
| vis-network | ~500 KB | vendored | slow | canvas, no | rejected |
| 3D (three.js, 3d-force-graph) | 600 KB+ | vendored | poor | no | rejected |

3D is not justified. The graph is a directed graph whose meaning is order. A third axis carries no
data, hides nodes behind each other, needs WebGL, and is hard to use on a phone or with a keyboard.
Canvas is not needed either. The default cluster view shows about 30 nodes, and an opened change
rarely more than 20 Beads. The whole graph is about 800 nodes and 550 edges today, which SVG draws
fine. If a later count passes about 3000 visible nodes, a canvas layer is a later decision.

The SVG elements are built through the Console's one DOM helper, with a namespace-aware element
function, so every label still enters as text. There are no inline styles: the colours come from the
design tokens by class.

### Decision 8: `nogg api graph` returns the graph and its layout

`nogg api graph` is read-only. It reads Beads once and answers the stage-one envelope with:

- `nodes`: id, kind (`execution`, `ticket`, `other`), change, task id, status, issue type, priority,
  title cut to 120 characters, `created_at` and `closed_at`. Never `owner`, `assignee`, `created_by`,
  a description or a note. Titles pass the existing redaction and scrubbing.
- `edges`: from, to, and type (`blocks`, `parent-child`, `discovered-from`, `related` and the others
  Beads knows).
- `clusters`: one per change, plus "Tickets" for human tickets and "Other" by issue type, each with
  counts per status and the first and last time a node was created.
- `layout`: x and y for every node and every cluster. Clusters are ordered left to right by the
  creation time of their first node, so reading across the map follows the history. Inside a cluster,
  a layered layout puts each Bead one layer after the deepest Bead it depends on, and two barycentre
  sweeps order each layer to cut crossings. The rule is deterministic: the same Beads give the same
  coordinates.
- `truncated` and `total` when the graph passes 5000 nodes. Open nodes are kept first, then the
  newest.

The Console serves it from one refresher every 60 seconds, so many browsers cause one read. The
layout is pure and tested in-process on small fixtures.

### Decision 9: History is replayed from creation and close times

The page has a timeline slider from the first Bead's day to today, with "a week back", "a week
forward" and "Today". At a time `t` a node is shown when it was created at or before `t`, and it is
marked closed when it was closed at or before `t`. Edges are shown when both ends are shown. Beads
does not keep each status change in `bd list`, so between creation and closing a node is shown as
"open". The page says so in words. The layout stays fixed while the slider moves, so the map does not
jump. Filters: "Open only" (the default on a phone), "All", and one change. The list view under the
map lists the same nodes with the same filters, as text.

### Decision 10: The Graph page on a phone and by keyboard

By default the map shows each change as one cluster with its open and closed counts. A tap or Enter
opens the change into its Beads, and a second "Back to all changes" closes it. Pan by drag, zoom by
wheel, pinch or the "+", "−" and "Fit" buttons. Each node is focusable and named by its id and title.
Enter on a node opens a side panel (a sheet on a phone) with its fields, its edges as links, and a
link to its ticket page. The list view is the equal alternative to the picture.

### Decision 11: Read-only Graph, a recorded order, and the feature freeze

The Graph page and `nogg api graph` change nothing. The order of work is the only new write. It
touches only the plan record, through `nogg ticket roadmap`. The Orchestration Agent does not read
the order to pick work, because that would be a new dispatch feature during the freeze. Until the
Product Owner lifts the freeze, the order is the Product Owner's recorded intent, shown to everyone
who reads the Roadmap. Nothing here changes dispatch, loops, session wake, tmux, herdr, the bind, the
service, the Orchestration Agent's prompt or the dashboard.

### Decision 12: Task order and file ownership

| Task | Owns |
| --- | --- |
| 001 Pages and states | `scripts/lib/console_api.py` (the state rule), `console_api_watch.py`, `console_api_routing.py` (drop `sessions`), the `sessions`/`session`/`routing` schemas, `console/web/router.js`, `console/web/app.js`, `console/web/views/overview.*` → `agents.*`, `console/web/format.js` (state and note text), `console/web/views/settings.js` (Routing without sessions), the live Lead count in `scripts/lib/console_api_tickets.py` |
| 002 Order chart | `scripts/lib/console_roadmap_plan.py` (plan record, derivation, conflicts), the `order` section in `console_api_tickets.py` and the roadmap schema, `nogg roadmap conflict` in `scripts/nogg`, `console/web/views/roadmap.*`, a new pure `console/web/roadmap-order.js` |
| 003 Moving work | the move decision in `console_roadmap_plan.py`, `nogg ticket roadmap` in `scripts/nogg`, `console_ticket_grants.py`, `console/server/actions.js`, `console/server/actions/roadmap.js`, `console/server/nogg-client.js` (verb list), the drag and menu in `roadmap.*` and `roadmap-order.js` |
| 004 Graph map | `scripts/lib/console_api_graph.py`, `nogg api graph`, its schema and example, `console/server/routes/graph.js`, `graph` in the read verbs, the `Graph` route and navigation entry, the SVG helper in `console/web/dom.js`, `console/web/views/graph.*`, a pure `console/web/graph-model.js` |
| 005 Graph history | the timeline, filters, list view and node panel in `graph.*` and `graph-model.js` |
| 006 Ship | docs completion, the packed path in `scripts/cli.test.sh`, the acceptance report |

001 and TASK-CSP-003 meet in `console/web/views/settings.js` and `console_api_routing.py`, and 002 and
TASK-CKP-006 meet in `console_api_tickets.py` and `roadmap.*`. 002 starts after CKP-006 is
integrated. 003 and TASK-CSP-003 both add a verb to the same allow-lists, so 003 starts after CSP-003
is integrated. 001 and 004 both touch the router and the navigation, so 004 starts after 001. Whoever
merges second integrates with `./scripts/nogg worktree rebase` and keeps both sides.

## Risks / Trade-offs

- **An order nobody acts on.** Until the freeze lifts, the order does not steer dispatch. Mitigation:
  the chart says so in one line, and the Open Questions ask the Product Owner.
- **A plan in one Beads record.** Two moves at the same moment would race. Mitigation: the version
  check (`plan_changed`), and the verb takes the ticket write lock.
- **Derived dependencies are only as good as the edges.** A planner who forgets an edge allows a
  parallel move that should be refused. Mitigation: conflicts can be recorded (Decision 5), and the
  refusal names evidence, so a missing edge is noticed.
- **SVG at scale.** Past about 3000 visible nodes SVG slows down. Mitigation: the cluster view by
  default, the cap of 5000 with `truncated`, and canvas as a later decision.
- **Renaming Overview.** Bookmarks of `#/overview` and `#/agents` keep working as aliases.

## Open Questions

- Should the Orchestration Agent pick ready Beads in the recorded order once the freeze is lifted?
  This needs a Product Owner decision after the `impact-benchmark` baseline.
- Should the Product Owner add or remove conflicts from the Console? It is left out for now. Planners
  record them, and the chart shows them.
