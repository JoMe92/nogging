> **Withdrawn 2026-12-22 by change `t3-remove-console`** (stage 2 of the T3 rebuild, epic SPEC-9nrk5). Every task was delivered, but the Product Owner ordered the Console and the dashboard removed, so this change is archived without applying its spec deltas. A delta that still describes kept behaviour is carried into `t3-remove-console`.

## Why

The Console (stages one to five: `nogging-console`, `console-tickets`, `console-board-actions`,
`console-settings-and-polish`, `console-observability`) shows the agents, the Board, the Roadmap and
the settings, and is gaining a Cockpit. On 2026-12-11 the Product Owner reviewed the live Console and
reported five points:

1. **Overview against Agents.** It is unclear what each page is for. Each page needs one clear job and
   nothing shown twice.
2. **Routing tables on the Agents page.** The routing and model tables still sit on top of an
   "Agents" page, although they belong in Settings. A check of the host shows this is only partly a
   stale build. The service runs `develop` at 5084e1e, restarted at 18:51 CET, and the navigation has
   no Agents entry any more. But the old address `#/agents` still opens Settings › Routing. That page
   starts with the routing tables and ends with "What each running session uses", a second list of
   sessions.
3. **Contradicting counts.** The Agents page says 7 running sessions while Overview cards say
   "Done · record". Both answers are correct, but each uses its own words. Settings counts session
   records whose lifecycle is `starting`, `running` or `idle`. The cards show the status a fresh `done`
   signal set while the session is still up. Running, idle and ended need one vocabulary and one count.
4. **A flow chart of the Roadmap.** Next to the Roadmap's list the Product Owner wants a chart of
   order and parallelism, without durations: A and B together, then C and D, then the next. They want
   to set priorities and drag items together. The Console refuses, with a reason, when two items must
   not run in parallel because of a recorded dependency or conflict. The move runs through the ticket
   action machinery.
5. **A Beads graph.** A menu entry of its own with a clean 2D map of the whole graph and its history
   (3D only if justified). It needs a recommended renderer, judged on bundle size, offline use and the
   phone, and tasks sized to build it.

## What Changes

- **One job per page.** Cockpit: what needs the Product Owner, and the system's health (stage five).
  **Agents**, the former Overview, now at `#/agents`: the only page that lists sessions and counts
  them. Board: human tickets. Roadmap: the changes and the order of work. **Graph**: the whole Beads
  graph and its history. Settings: configuration only. Its "What each running session uses" table and
  the `sessions` part of `nogg api routing` go, because the Agents cards already show model and tier.
  `#/overview` and `#/agents` both open Agents.
- **One session vocabulary.** `nogg api sessions`, `nogg api session` and the live stream give every
  session one `state`: `running`, `idle` or `ended`. One rule derives it from the record and the live
  classification. A `done` or `blocked` signal, a usage limit or a wait for input becomes a separate
  note, such as "idle · signalled done 12 min ago", and never replaces the state word. Every count in
  the Console comes from that one field. This covers the Agents groups, the navigation, the Board's
  live Lead and the Cockpit's health panel.
- **Order of work on the Roadmap.** Beside the list of changes, a chart lays the open changes out in
  numbered steps. The changes in one step run in parallel, and the steps run in order. The chart has no
  dates and no lengths. A change the Product Owner has not placed gets the earliest step its recorded
  dependencies allow, marked "suggested". `nogg api roadmap` gains an `order` section: the steps, the
  dependencies between changes with their Bead evidence, recorded conflicts and the plan's version.
- **Moving work by drag or menu.** The Product Owner drags a change into another step (run in
  parallel) or between steps (a new step). On a phone or by keyboard, a "Move" menu does the same. The
  named action `ticket.roadmap` runs `nogg ticket roadmap` with a single-use grant. The verb rechecks
  the move against the Beads of that moment. It refuses with `must_not_run_in_parallel` or
  `would_run_before_prerequisite` and names both changes and the evidence. The Console shows that
  reason. The order is kept in one Beads record of the plan, so no Bead of a change is rewritten.
- **Recorded conflicts.** `nogg roadmap conflict add|remove|list` lets the operator or a planning
  session record that two changes must not run in parallel, for example when both rewrite the same
  files, together with a reason. Leads are refused. The Console shows conflicts and does not edit them.
- **The Graph page.** A new navigation entry "Graph". The new read-only verb `nogg api graph` returns
  every Bead (id, kind, change, task id, status, type, priority, short title, created and closed time;
  never a person), every edge by type, and a layered 2D layout. The server computes the layout once
  per refresh, so a browser computes nothing. The page draws the graph as SVG with no library. By
  default each change is one cluster, and a click opens it into its Beads. Pan, zoom and pinch work,
  a node opens its ticket page, and a list view gives the same content without the picture.
- **Graph history.** A timeline slider shows the graph as it stood on any day since the first Bead.
  Nodes not yet created are hidden, and closed nodes are marked closed. Filters choose open only, all,
  or one change.
- **Ship and check.** The docs are completed. The packed install serves `nogg api graph` and the Graph
  page. A live acceptance on desktop and phone goes into an unsigned report.

## Capabilities

### New Capabilities

None. The behaviour extends `console`, `console-api`, `console-tickets` and `console-observability`.

### Modified Capabilities

- `console`: the Overview becomes the Agents page; Settings shows no sessions; a Graph page is added.
- `console-api`: one session state; `nogg api roadmap` gains the order of work; `nogg api routing`
  loses its session list; the new verb `nogg api graph`.
- `console-tickets`: the order chart; the named action `ticket.roadmap` and the verb `roadmap` join
  the allow-lists and the write gate; recorded conflicts.
- `console-observability`: the navigation names Agents and Graph; the health panel counts sessions by
  the one state.

## Impact

- `scripts/nogg` (`api graph`, `ticket roadmap`, `roadmap conflict`), `scripts/lib/console_api.py`,
  `scripts/lib/console_api_watch.py`, `scripts/lib/console_api_routing.py`,
  `scripts/lib/console_api_tickets.py`, a new `scripts/lib/console_roadmap_plan.py`, a new
  `scripts/lib/console_api_graph.py`, `scripts/lib/console_ticket_grants.py`. The schemas and
  examples of `sessions`, `session`, `routing`, `roadmap` and a new `graph`.
- `console/server/nogg-client.js`, `console/server/actions.js`, a new
  `console/server/actions/roadmap.js`, a new `console/server/routes/graph.js`,
  `console/web/router.js`, `console/web/app.js`, `console/web/format.js`, `console/web/dom.js` (an
  SVG element helper), `console/web/views/overview.*` renamed to `agents.*`,
  `console/web/views/settings.js`, `console/web/views/roadmap.*`, a new `console/web/views/graph.*`
  and its pure models. Everything uses the shared components of the design system
  (`console-settings-and-polish` Decision 9).
- Docs: `docs/console.md`, `docs/console-api.md`, `docs/commands.md`, `docs/security-model.md`,
  `docs/operating-model.md` (recording a conflict while planning), `CHANGELOG.md`.
- No third-party library, no build step, no CDN. No change to dispatch, loops, session wake, tmux,
  herdr, the bind, the service, the Orchestration Agent's prompt or the dashboard. Feature freeze: the
  order of work is recorded and shown, but the Orchestration Agent does not yet act on it.
- Archive order: after `nogging-console`, `console-tickets`, `console-board-actions`,
  `console-settings-and-polish` and `console-observability`, because the deltas modify requirements
  that exist only in those changes.
