## Context

The dashboard (`scripts/lib/dashboard_*.py`, `scripts/dashboard/`, `docs/dashboard.md`) is a
Python server with five in-memory sources (beads, sessions, tests, git, tokens). It has three views
(Overview with eleven panels, the Bead table, the graph) and a detail panel. Its access model is
separate: a token in the URL fragment, a 30-day cookie, pairing links minted over a control socket,
a consent file, an audit trail and a user unit `nogg-dashboard-<slug>.service`.

The Console (`console/`, Node.js, no dependencies) learns everything through `nogg api <verb>`. It
has one login (one-time codes from the operator or the Orchestration Agent), one bind policy and one
service. Its navigation (`console-product-workspace`, TASK-NCW-002) has six parent sections:
Overview, Features, Queue and Roadmap, Agents, Delivery and usage, and Settings. Its rule (from
`console-flow-and-graph`) is that each page has one job and no list or count appears on two pages.

## Goals / Non-Goals

**Goals**

- One web app. Everything the dashboard shows that the Console lacks lands in the Console, built
  from its design system. Nothing the Console already shows is built a second time.
- One login, one bind, one service. The change adds no listener, socket, secret or login path.
- A safe retirement: an existing dashboard exposure on a host can always be ended, doctor says so
  until it is, and a consumer's `update` removes the old files.
- The dashboard's honesty rules survive the move: gaps shown and never zeroed, allow-listed fields,
  no person, text as text, and a token read that does not disturb usage collection.

**Non-Goals**

- Removing the `nogg dashboard` shim. It stays at least one minor release, so an operator who
  upgrades can still end an old exposure. A later change removes it (see Open decisions).
- Porting the dashboard's Bead table or graph (Decision 2).
- Any change to dispatch, loops, session wake or Antigravity support (feature freeze).

## What the dashboard shows and where it lands

| Dashboard today | Console today | Lands in |
|---|---|---|
| Beads by status | Board columns, Graph cluster counts | Dashboard › Work: one tile per status, linking to the Board (`kind` all) |
| Project age | — | Dashboard › Work |
| Closed over time | Roadmap: tasks closed in the last 7 days | Dashboard › Work, 30 d / 90 d / all |
| Closed by change | Roadmap progress of open changes | Dashboard › Work (every change, archived ones too) |
| Cycle and lead time | — | Dashboard › Work |
| Activity (created, closed, commits, sessions, test runs) | — | Dashboard › Work |
| Agent-hours | Agents: live sessions; Health: ended in 24 h | Dashboard › Usage history |
| Agents, models and tiers (requested and observed) | Usage: tokens per runtime and model, today and 7 d; Settings: configured models | Dashboard › Usage history |
| Token usage per runtime and day | Usage: today and 7 d totals | Dashboard › Usage history (series, 30 d / 90 d / all) |
| Commits and changed lines | Delivery: pull requests | Dashboard › Usage history |
| Test cost per stage | Delivery: runs and failures, last 7 days | Dashboard › Usage history (30 d / 90 d / all) |
| Bead table with facets | Board kind filter (human, execution, all); Graph list view (every Bead) | not ported (Decision 2) |
| Bead detail: header, text, dependencies, labels | Ticket page `#/ticket/<id>` | already there |
| Bead detail: commits, sessions, tokens, test cost | — | Ticket page, "Work record" section |
| Graph: ready frontier, neighbourhood, change flow, longest chain | Roadmap frontier and flow; Graph with history and `#/graph/<id>` | not ported (Decision 2) |
| Freshness chip and source states | Per-section freshness line, stale marking | Console pattern |
| Themes, tokens, fonts | Console design system | Console pattern |
| Token link, pairing, control socket, consent, secret, port 8742, user unit | Console login, `--bind`, `console service` | retired (Decisions 6 and 7) |

## Decisions

### 1. The Dashboard is its own section, with history as its one job

The Product Owner asked for a Dashboard page. It becomes a seventh parent section, **Dashboard**,
between "Delivery and usage" and "Settings". It has two sub-pages in the shared tabs: **Work**
(`#/dashboard`) and **Usage history** (`#/dashboard/usage`). On a phone it sits in the More drawer,
since the bottom bar keeps Home, Work and More. `aria-current` follows the navigation rules that are
already in place.

Its one job in the page table is "how the work has gone over time". It does not show the present.
To keep a figure off two pages, the ranges are **30 days, 90 days and all**, by day or by week. There
is no 7-day range, because the Cockpit's Usage and Delivery pages and the Roadmap own the last
7 days. Status counts and project age describe the present, like on the dashboard. They are the one
exception, and each tile links to where those Beads are listed.

*Alternatives:* a sub-page of "Delivery and usage" would mix present and history in one section.
Splitting the panels across Usage, Delivery and Roadmap would scatter what the Product Owner asked
to see in one place.

### 2. The Bead table and the dashboard graph are not ported

The Board already lists every Bead with filters for kind, change, label, priority, type and text.
The Graph's list view lists every Bead with its creation and close time. The Roadmap shows the ready
frontier and the flow, and `#/graph/<id>` opens a Bead's change. A third list or graph would break
the one-job rule.

Two dashboard features have no exact successor: the neighbourhood of one Bead up to five steps
deep, and the longest chain. A Bead's ticket page lists its dependencies and dependents as links,
which covers one step. Deeper views and the longest chain are left out. They are listed as an open
decision.

### 3. Two read verbs, one call per page

`nogg api insights` returns the whole Dashboard in one document, with a `work` section and a
`usage_history` section. Every series runs by UTC day from its own floor. The client groups weeks
and cuts the range, and the medians and p90 are computed for each of the three ranges. So one read
serves every range and grouping, and the Console keeps one refresher. Changing the range starts no
process.

`nogg api work-record <id>` returns one Bead's commits, sessions on this host, known tokens and test
time. The ticket page reads it separately. `nogg api ticket` stays fast and keeps its promise not to
read the token store.

Both verbs use the stage-one envelope, a schema and an example under `schemas/console-api/v1/`, and
a minor version bump. A source that cannot be read gives its own section a state and a reason (the
dashboard's `fresh`, `stale`, `unavailable` and `absent`, and `partial` for an incomplete commit
count). The rest of the answer stays intact.

### 4. The dashboard's rules move with its code

The metric rules move from `dashboard_metrics.py` into `console_api_insights.py`, together with
their tests. That covers floors, hatched gaps, UTC days, the median and nearest-rank p90, cycle and
lead time, agent-hours without the orchestrator, requested against observed models, "Known: N"
tokens with "+?", and commits counted once across rebases. The readers move from
`dashboard_sources.py` and `dashboard_slow_sources.py`: `bd --readonly --sandbox` with Dolt
auto-start off, session and test records, `git log` over branches, remotes and tags without author
fields, and the token store under the shared non-blocking read lease on `collector.lock`.

Free text no longer passes the dashboard's own scrubber. It passes the Console's ticket text
cleaning (redactor, secret scrubber, `<address>`). So the Console has one cleaning rule. The field
allow-lists stay as they were: never `owner`, `created_by` or `assignee`, and none of a session's
command, prompt, working directory, log path, host, process identifiers or grants.

### 5. Slow sources are cached and budgeted, because `nogg api` is one-shot

The dashboard kept git line counts and the token reduction in memory, in a long-lived server. A
`nogg api` call lives for one read, and the Console allows it 20 seconds. So:

- **Git.** Line counts per commit never change. They go into a private cache file under
  `$XDG_CACHE_HOME/nogging/console-insights/<checkout key>/`, with the same folder and file rules as
  the pull request cache (`0700` and `0600`). It holds the SHA, the scrubbed subject, the Bead token
  and the production and test lines, and never an author. One read counts new commits for at most
  6 seconds. A commit it has not reached yet leaves the commit figures `partial`: "counted 1,200 of
  3,400 commits". The next read goes on from there. A new ref set is detected by hashing
  `git for-each-ref`, as the dashboard did.
- **Tokens.** The reduced figures (per Bead, per runtime and UTC day, per model, floors, partial
  runtimes, pending batches) are cached with the collector's `last_success_at` and read again only
  when it moves. The read takes the shared non-blocking lease. While the collector holds the lock,
  the cached figures are served as `stale` with reason `busy`, and the store is not touched. The read
  stops after 6 seconds and then counts as failed.
- **Beads, sessions and tests** are read on every call, like the other verbs.

The cache directory is the only place the verbs write. It sits under `nogg`'s cache directory,
which the Console unit's confinement (SPEC-h2xp) keeps writable. Deleting the cache loses nothing:
the next reads fill it again.

The Console reads `nogg api insights` at most once every 5 minutes, from one refresher shared by
every browser, and only while a browser looked within the last 5 minutes. A failed read keeps the
last good answer, marked stale with its age. `work-record` is read when a ticket page opens and when
Refresh is pressed. The id is checked against the Bead pattern before any process starts, and at
most four reads run at once, like `ticket`.

### 6. One login, one bind, no new surface

The Dashboard routes (`GET /api/v1/insights` and `GET /api/v1/tickets/<id>/work-record`) are GET
and HEAD only. They sit behind the existing session check and answer `401` without a cookie. They
are added to the read-verb list of `console/server/nogg-client.js`, which a contract test pins. The
change adds no port, socket, secret, cookie, login path, action or grant. Every value is shown as a
text node.

On a phone, the Console's own login (`nogg console login --bind`, or a link from the Orchestration
Agent) replaces the dashboard's pairing link. This change adds nothing to that flow.

### 7. Retirement: refuse everything that exposes, keep the one way out

`nogg dashboard` becomes a shim for at least one minor release:

- The foreground server, `--bind`, `--list-binds`, `--rotate-token`, `pair` and `service enable`
  refuse. Each prints one line saying the dashboard is now the Console's Dashboard page, with
  `nogg console` and `#/dashboard`. Each exits 2, and none opens a socket, creates a secret or
  connects to a control socket.
- `service run` refuses with exit 78, which the old unit does not restart. An old unit therefore
  ends at its next restart, not only after an operator act.
- `service disable` stays the one retirement command, for the operator at a terminal or the
  Orchestration Agent, as today. It stops, disables and deletes the unit and deletes the consent, as
  it does today. It now also deletes the dashboard secret and a stale control socket, and appends
  `revoked` to the audit trail. An old server that is still running refuses every session once its
  secret is gone, which is the existing rule. It succeeds without a unit, so it also cleans up after
  a terminal-only user, and running it twice changes nothing. The audit trail is kept, and the docs
  say it may be deleted by hand.
- `status` stays read-only and open to every caller.

`doctor` prints a WARN while the unit file exists or the control socket answers, and a NOTE while
only the secret or the consent remains. Both name `nogg dashboard service disable`. It stays silent
when nothing but the audit trail remains. The installer's `retired` list removes the dashboard files
on `update`. A file that the consumer modified is kept and reported, as the list already does.
`update` gets the same first next step that `remove` has today while the unit is enabled.

*Alternative:* keep the dashboard serving for one release with a warning. Refused: it would keep two
security models alive, and the Product Owner asked for no separate app.

### 8. Move the shared security helpers before deleting anything

`operator_terminal_refusal` in `scripts/nogg` calls `terminal_refusal`, `systemd_cgroup` and
`mode_problem` from `dashboard_security.py`. The Console's caller class (`nogg api caller`), its
binds, its login and its service all depend on them. They move into a neutral module
(`scripts/lib/operator_terminal.py`), with their tests and unchanged behaviour, in a task of their
own. Deleting dashboard code depends on that task.

### 9. Tiers and order

The API and pages are `complex` where they hold the security or data-integrity rules (the
allow-lists and cache, the token lease) and `standard` otherwise. The tasks flagged `[security]` are
001, where the allow-list, cache and routes open new data to the browser; 004, the operator-terminal
move; 005, the retirement; and 006, the orchestrator's authority wording.

Explicit edges (`A <- B`: A depends on B):

- 002 <- 001
- 003 <- 002
- 005 <- 001, 002, 003, 004
- 006 <- 005
- 007 <- 005, 006

001 and 004 can start in parallel. The archive of `dashboard-phone-access` comes before the archive
of this change, not before any task.

## Risks / Trade-offs

- **The first git count is slow on a large history.** The budget makes it partial instead of
  failed, and the page says how far it got. The cache makes later reads cheap.
- **The token read and the collector.** Same lease, same cap logic as the dashboard. A `busy`
  collector means stale figures, never a quarantined batch caused by the Dashboard.
- **An old dashboard process keeps running after `update`.** Python loaded its modules at start, so
  the process keeps serving until its unit restarts or the operator disables it. Doctor warns,
  `update` names the step first, and the Orchestration Agent can disable it on request. Deleting
  the secret through `disable` ends every browser session at once.
- **Lost depth.** The neighbourhood view and the longest chain go away (Decision 2, open decision).
- **Navigation conflict with `console-product-workspace`.** Both changes edit the router and shell.
  The conflict is recorded on the Roadmap so the two are not put in one step.

## Migration Plan

1. 001 to 003 ship the Dashboard pages beside the old dashboard. Both work for a short time,
   because nothing is removed yet.
2. 004 moves the shared helpers.
3. 005 retires the dashboard: shim, doctor and installer. From this release on, the release notes
   state the deprecation and the command `nogg dashboard service disable`.
4. 006 updates the docs and the orchestrator guidance. 007 proves it on a packed install and on the
   delivery host, including ending the host's real dashboard service with `service disable`.
5. A later change removes the shim once a release has carried the deprecation.

Rollback: revert the release. The dashboard's state files are deleted only by `service disable`,
which needs an operator act, so a rollback before that point finds them intact.

## Open Questions (Product Owner decisions)

1. Name and place: a Dashboard section with Work and Usage history (recommended), or a sub-page of
   "Delivery and usage".
2. Drop the 7-day range so no figure appears twice (recommended), or keep it.
3. Drop the neighbourhood graph and the longest chain (recommended), or plan them for the Console
   Graph later.
4. Supersede TASK-DPA-005, the live phone acceptance of the dashboard (recommended: close it as
   superseded and archive `dashboard-phone-access`), or run it before retirement.
5. Remove the `nogg dashboard` shim in the release after next (recommended), or keep it longer.
