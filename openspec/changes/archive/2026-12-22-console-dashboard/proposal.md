> **Withdrawn 2026-12-22 by change `t3-remove-console`** (stage 2 of the T3 rebuild, epic SPEC-9nrk5). The Product Owner ordered the Console and the dashboard removed, so the remaining tasks are void and this change is archived without applying its spec deltas. Its open Beads are named in `t3-remove-console/design.md` for the operator to close.

## Why

Nogging has two web views today. The Console (`nogg console`, port 7480) is where the Product Owner
works: Cockpit, Agents, Board, Roadmap, Graph, tickets and Settings, with one login, one private
bind and one user service. The older dashboard (`nogg dashboard`, port 8742, changes
`beads-dashboard` and `dashboard-phone-access`, `docs/dashboard.md`) is a second, read-only app with
its own token, pairing links, control socket, consent file, audit trail and user unit. Two apps mean
two logins, two binds, two services and two security models to keep right. A phone needs two links.

On 2026-12-12 the Product Owner decided: the dashboard becomes part of the Console. There is no
separate app any more. Inside the Console a **Dashboard** page gives details and insights. It uses
the Console's design system, navigation, login and service.

Most of what the dashboard shows already has a home in the Console. What is left is the history:
how the work has gone over weeks and months, and where agent time, tokens, commits and test time
went. No Console page shows that today.

## What Changes

- **A Dashboard section in the Console navigation** (`#/dashboard`). It has two sub-pages: **Work**
  (`#/dashboard`) and **Usage history** (`#/dashboard/usage`). Its job is history: 30 days, 90 days
  or all, by day or by week. The present (what needs you, live sessions, quota now, the last 7 days)
  stays on the Cockpit. No figure is shown on two pages.
- **Work** shows the dashboard's statistics from metadata. It has Beads by status (each tile opens
  the Board or Graph with that filter), project age, closed Beads over time, closed by change, and
  cycle and lead time (median, p90, histogram). It also has activity: Beads created and closed,
  commits, sessions started and test runs.
- **Usage history** shows agent-hours, agents with their requested and observed models and tiers,
  known tokens per runtime and day, commits with production and test lines, and test time per stage.
  The Cockpit's Usage and Delivery pages link to it, and it links back to them for the present.
- **A Bead's work record on its ticket page.** Every ticket page (`#/ticket/<id>`), for an execution
  Bead too, gets a "Work record" section. It shows the Bead's commits, its sessions on this host,
  its known tokens and its test time. The section loads on its own, so the ticket opens as fast as
  today.
- **Two read-only API verbs.** `nogg api insights` and `nogg api work-record <id>`, with schemas
  and examples. They reuse the dashboard's metric rules and readers: allow-listed fields, no person,
  gaps shown and never zeroed, UTC days, the token read lease. Their only write is a private cache
  under `nogg`'s cache directory, like `nogg api delivery`.
- **A shared chart component** in the design system. It draws bars, a histogram and the gap band
  "No data before {date}" as SVG from tokens, with a **Table** button showing the same numbers.
  It is listed on `#/design`.
- **Not carried over, on purpose.** The dashboard's Bead table is covered by the Board's kind
  filter and the Graph's list view. Its graph (ready frontier, neighbourhood, change flow) is covered
  by the Roadmap frontier and flow and the Console Graph. Its token links, pairing links, control
  socket, consent, separate secret and port 8742 have no successor: the Console's login, bind and
  service replace them.
- **Retiring `nogg dashboard`.** Every verb that serves or exposes it (the foreground server,
  `--bind`, `--list-binds`, `--rotate-token`, `pair`, `service enable`, `service run`) refuses
  and points to the Console's Dashboard page. `service run` exits 78, so systemd does not restart an
  old unit. `nogg dashboard service disable` stays as the one way to end an old exposure. It now
  also deletes the old secret and control socket, which signs out every browser of an old server
  that is still running. `nogg dashboard status` stays read-only.
- **Doctor and installer.** `nogg doctor` warns while an old dashboard unit exists or an old server
  answers, and notes a leftover secret or consent. It names `nogg dashboard service disable` both
  times, and says nothing once they are gone. `update` removes the retired dashboard files from a
  consumer through the manifest's `retired` list. Both `update` and `remove` put the disable step
  first while the unit is enabled.
- **Shared security code moves first.** The operator-terminal test and the secret file-mode check
  live in the dashboard's security module today, and the Console's caller class uses them. They move
  into a neutral module, unchanged in behaviour, before any dashboard code is deleted.
- **Orchestration Agent guidance.** The section on handing over a dashboard link is replaced. When
  the Product Owner asks for the dashboard, the orchestrator gives a Console login link (existing
  rules) and names `#/dashboard`. On request it disables a retired dashboard service.
- **Docs.** `docs/dashboard.md` becomes a short page about the move: what moved where, and how to
  end an old exposure. `docs/console.md` gets a Dashboard heading, `docs/console-api.md` the two
  verbs, and `docs/security-model.md` drops the dashboard model. The README, the guides index,
  `docs/commands.md`, the docs-site navigation and the CHANGELOG follow.

## Capabilities

### New Capabilities

- `console-dashboard`: the Console's Dashboard section, the Work and Usage history pages, a Bead's
  work record on its ticket page, the shared chart component, and how the Dashboard shares its
  reads.

### Modified Capabilities

- `console-api`: `nogg api insights` and `nogg api work-record`, and the operator-terminal test as a
  rule that no longer belongs to the dashboard.
- `dashboard`: every requirement of the separate app is removed. What remains is the retirement:
  the shim refuses, `service disable` ends an exposure, and doctor, `update` and `remove` name it.
- `orchestration-agent`: the dashboard-link requirement of `dashboard-phone-access` is replaced
  by answering a dashboard request with a Console link.

## Impact

- Code: `scripts/lib/console_api_insights*.py` (new, built from `dashboard_metrics.py`,
  `dashboard_sources.py` and `dashboard_slow_sources.py`), a neutral operator-terminal module,
  `scripts/nogg` (`api insights`, `api work-record`, the `dashboard` shim, doctor). The Console
  side: `console/server` (two read routes, the verb list) and `console/web` (router, shell, chart
  component, Dashboard views, the ticket page). Also `bin/lib/manifest.js` and
  `bin/lib/nextsteps.js`, plus the orchestrator launch prompt and the `/orchestrate` files.
- Deleted: `scripts/lib/dashboard_{server,service,cache,graph,model,security,metrics,sources,slow_sources}.py`
  and their tests, `scripts/dashboard/`, and the `scripts/dashboard*.test.sh` suites. Each one is
  removed only after its rules have moved or are retired.
- Network: none added. The Dashboard pages are GET and HEAD routes of the existing Console server,
  behind its session check. Port 8742, the dashboard token, its pairing links and its control socket
  go away.
- Feature freeze (`AGENTS.md`): no change to dispatch, loops, session wake or Antigravity support.
  The Usage history page shows the existing session and token records of every runtime as data. It
  adds no Antigravity probe, control or setting.
- Order with other changes: `dashboard-phone-access` is archived before this change. This change
  removes requirements that only its delta adds. TASK-DPA-005, the live phone acceptance of the
  dashboard, is superseded by this change's own acceptance (a Product Owner decision, see
  design.md). This change and `console-product-workspace` both edit the Console's navigation
  (`console/web/router.js`, `console/web/shell.js`). The conflict is recorded on the Roadmap.
