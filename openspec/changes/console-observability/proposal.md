## Why

The Console (stages one to four: `nogging-console`, `console-tickets`, `console-board-actions`,
`console-settings-and-polish`) shows the agents, their sessions, the Board, the Roadmap and the
settings, and lets the Product Owner create, move, plan, release, accept and reject tickets. On
2026-12-11 the Product Owner asked how the Console can let them **see** what is happening (agents,
sessions, pull requests, CI, the test slot, host load, loops, cost and quota, blocked work,
discoveries) and **plan** what comes next (roadmap, ticket flow, priorities, what is ready or blocked,
release readiness).

A walk through the shipped views shows the dead ends:

- **Nothing says "you are needed here".** A blocked Lead, a session waiting for input, a plan waiting
  for release, a result waiting for review, a failing pull request and a blocking discovery live on
  four different pages or only in the terminal. The Product Owner has to visit each page to find out
  whether anything needs them.
- **The system is invisible.** Host load, who holds the test slots, the loops and their next run, a
  global pause, the nightly run and whether local `develop` has drifted from `origin/develop` are
  terminal-only (`nogg test`, `nogg loop list`, `nogg pause --status`, `git status`). During this very
  planning session local `develop` was 4 commits ahead and 19 behind `origin/develop`, and nothing in
  the Console showed it.
- **Quota and cost are invisible.** `nogg usage` and `nogg token-usage report` know the 5-hour and
  weekly windows and the tokens spent per harness, model and Bead; the Console shows only a usage
  limit's reset time on an agent card.
- **Pull requests and CI are visible only per ticket.** There is no list of open pull requests with
  their checks, no recent merges, no test trend.
- **Discoveries are terminal-only** (`nogg discoveries`), although they are the main input for the
  next planning session: 248 are pending today, two of them blocking.
- **The Roadmap shows progress, not the frontier.** It counts tasks done but does not say which Beads
  are ready now, which wait on others and why, nor how the ticket flow moves.
- **Release readiness is assembled by hand**: the unreleased changelog lines, the changes ready to
  archive, the unsigned acceptance reports, CI on `develop` and the sync state.

## What Changes

Ranked by value for the Product Owner (each a vertical slice; sizes are production lines):

1. **Cockpit and "Needs you"** (~850). A new Cockpit area becomes the start page. Its "Today" page
   lists everything that waits for the Product Owner, act-now items first, each linked to where it is
   handled; the navigation shows the count. New read-only verb `nogg api attention`.
2. **System health** (~650). "Today" gains a health panel: host load and cores, test slots held and
   waiting, loops and their next and last run, a global pause, the nightly run, sessions per role and
   state, and `develop` against `origin/develop`. New verb `nogg api health`.
3. **Usage and quota** (~700). A "Usage" sub-page: per harness the 5-hour and weekly windows, used
   share, reset time and staleness, and tokens for today and the last 7 days per harness, model and top
   Beads. Tokens, not currency. New verb `nogg api usage`; it never runs a provider probe.
4. **Delivery** (~800). A "Delivery" sub-page: open pull requests against `develop` with their checks
   and Bead, recent merges, CI on `develop`, the test-run trend and the slots. A failing pull request
   becomes a "Needs you" item. New verb `nogg api delivery`.
5. **Discoveries** (~500). A "Discoveries" sub-page: pending discoveries, blocking first, with Bead,
   change, age and the latest note as text, and how many wait for the next planning session. New verb
   `nogg api discoveries`. Triage stays with `/discovery-review`.
6. **Roadmap frontier and flow** (~650). The Roadmap shows per change what is ready now, in work,
   blocked and waiting, with each waiting Bead's blockers, and a flow summary on top (human tickets per
   stage, Beads closed in 7 days, the oldest work in progress). `nogg api roadmap` gains these fields.
7. **Release readiness** (~650). A "Release" sub-page with a checklist: last tag and the commits since,
   the unreleased changelog lines, changes ready to archive, unsigned acceptance reports, CI on
   `develop`, sync state. It decides nothing; cutting a release stays a terminal or orchestrator act.
   New verb `nogg api release`.
8. **Ship and check** (~150). Docs complete, a packed install serves the new pages, live acceptance on
   desktop and phone in an unsigned report.

Every addition is **read-only**: no new action, no new write route, no new control that changes state.

Later ideas (design, Decision 12; not planned now): an activity feed "since you last looked", phone
push for "Needs you", discovery triage and "turn into ticket" from the Console, stopping or pausing a
session from the Console, per-ticket cost and lead time, a timeline view, cutting a release from the
Console, and a view across several repositories.

## Capabilities

### New Capabilities

- `console-observability`: the Cockpit area, the "Needs you" list, the health, usage, delivery,
  discoveries and release pages, the roadmap frontier, and the read-only `nogg api` verbs behind them.

### Modified Capabilities

None. The new verbs and pages are added beside the existing requirements of `console` and
`console-api`; the start page moves to the Cockpit and the Overview keeps its content at its own
address.

## Impact

- `scripts/nogg` (`api` verbs `attention`, `health`, `usage`, `delivery`, `discoveries`, `release`),
  new `scripts/lib/console_api_attention.py`, `scripts/lib/console_api_health.py`,
  `scripts/lib/console_api_usage.py`, `scripts/lib/console_api_delivery.py`,
  `scripts/lib/console_api_discoveries.py`, `scripts/lib/console_api_release.py`, and
  `scripts/lib/console_api_tickets.py` (roadmap fields); their schemas and examples.
- `console/server/nogg-client.js` (the read verbs), `console/server/routes/` (the read routes and their
  refreshers), `console/web/router.js`, `console/web/app.js`, new Cockpit views under
  `console/web/views/`, and `console/web/views/roadmap.*`, all built from the shared components of the
  design system (`console-settings-and-polish` Decision 9).
- Docs: `docs/console.md`, `docs/console-api.md`, `docs/security-model.md`, `CHANGELOG.md`.
- No change to dispatch, loops, session wake, tmux, herdr, the Orchestration Agent, the dashboard or
  any write path; loops, pause and test-slot state are only read (feature freeze, design Decision 11).
- Archive order: independent; it adds one new capability and modifies none.
