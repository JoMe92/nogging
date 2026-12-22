> **Withdrawn 2026-12-22 by change `t3-remove-console`** (stage 2 of the T3 rebuild, epic SPEC-9nrk5). Every task was delivered, but the Product Owner ordered the Console and the dashboard removed, so this change is archived without applying its spec deltas. A delta that still describes kept behaviour is carried into `t3-remove-console`.

## Why

Stage one of the Nogging Console (`nogging-console`, release v3.7.0) shows every agent session:
login, the overview grouped by role, live updates, session detail, the Agents page, a private bind
and an always-on service. The Product Owner's goal of 2026-12-08 asks for more: a board of tickets
for humans, handing a ticket to a planner, releasing the finished plan to agents, and the result
coming back onto the ticket with a pull request, CI state and screenshots. After the first
installation the user should not need the terminal.

The Product Owner approved stage two on 2026-12-10 (brief `console-stage-two-brief.md`): a read-only
ticket board and roadmap first, then a ticket handed to a planner from the UI, then an explicit,
logged release that launches Leads (at most five at once), then the results on the ticket. The
Console never launches or edits anything itself. It only calls `nogg` commands, and every write is
either gated to the operator or passes through an explicit, logged Console action.

## What Changes

- **Read-only ticket board and roadmap (group B1).** New read-only verbs `nogg api tickets`,
  `nogg api ticket <id>` and `nogg api roadmap`, with JSON Schemas and examples. Beads are the
  tickets: status columns, priority, type, labels, dependencies and a "ready" mark. The roadmap is
  built from the OpenSpec changes and their tasks, with each task's Bead status. The Console gets a
  Board page, a Roadmap page and a ticket detail view. The stage-one security rules apply
  unchanged: login cookie, text-only rendering, redaction, and no email address or person-name
  field in any answer.
- **The action frame (group B2, `[security]`).** The first state-changing requests. Each action
  is named (`POST /api/v1/actions/<name>`) and carries a JSON body, a matching `Origin`, a
  per-session CSRF token and an idempotency key. Every action is appended to the Console audit
  file. The Console proves a human action to `nogg` with a single-use grant file in its own state
  directory. New `nogg ticket …` write verbs refuse every supervised session and accept only the
  operator at a terminal or a valid Console grant. Every non-orchestrator launch profile stops
  agents from reading or writing the Console state where its runtime can enforce that.
- **Hand a ticket to a planner (B2).** `nogg ticket plan <id>` launches a planning session through
  the existing supervised path (`session launch --role planning`, then a kickoff naming the ticket).
  It waits for nothing and forces nothing: a held planning lock or a usage denial is reported. The
  planner records its change on the ticket with `nogg ticket link`. Only that ticket's own planner
  may do this. The ticket shows the plan: change, tasks, status.
- **Release a plan (B2).** The Product Owner presses "Release plan" and confirms. `nogg ticket
  release <id>` records the release on the ticket and launches one Lead per ready Bead of the
  linked change, through the existing supervised path, with at most `console.max_leads` (default
  and maximum 5) Leads running at once. Pressing it again later starts the next ready Beads. The
  ticket shows each Bead's Lead and live status.
- **Results on the ticket (group B3).** `nogg evidence add` lets a ticket's Lead attach a summary
  and screenshots. The files are stored under `.nogging/state/evidence/`, checked by type and size,
  and served only to a logged-in browser. The ticket shows each Bead's pull request link and CI
  state, the summary and the screenshots. Then come a packed-install check and an unsigned live
  acceptance.

No tick, dispatch, loop or session-wake code changes. The automation of `nogging-console`
Decision 6 (a reconciler in the minutely tick) is replaced by explicit human actions, so the
feature freeze needs no exception.

## Capabilities

### New Capabilities

- `console-tickets`: the ticket workflow of the Console and of `nogg`. It covers the board and
  roadmap views, the action frame, `nogg ticket plan|link|release`, `nogg evidence add`, and the
  plan, progress and results shown on a ticket.

### Modified Capabilities

- `console-api`: new read-only verbs `tickets`, `ticket`, `roadmap` and `evidence`.
- `console`: requests may also be named action `POST`s, and the navigation gains Board and
  Roadmap.
- `launch-profiles`: non-orchestrator profiles keep agents out of the Console state directory.

## Impact

- New: `scripts/lib/console_api_tickets.py`, `scripts/lib/console_api_evidence.py`,
  `scripts/lib/console_grants.py`, `scripts/lib/console_ticket.py`, `scripts/lib/evidence.py` and
  their tests; `schemas/console-api/v1/{tickets,ticket,roadmap,evidence}.schema.json` with
  examples; Console files under `console/server/` (ticket and roadmap sources, the action route,
  CSRF, grants, evidence route) and `console/web/views/` (board, roadmap, ticket);
  `docs/acceptance/<date>-console-tickets.md`.
- Wiring: `scripts/nogg` (`api` verbs, the `ticket` and `evidence` groups),
  `console/server/policy.js` (the action `POST`), `console/server/nogg-client.js` (one write call
  for `nogg ticket`), `console/server/routes/index.js`, `console/web/index.html`, the launch
  profiles and guard extensions, `bin/lib/manifest.js`, `package.json`, `docs/console.md`,
  `docs/console-api.md`, `docs/commands.md`, `docs/configuration.md`, `docs/security-model.md` (a
  new subsection) and `CHANGELOG.md`.
- Depends on `nogging-console` TASK-CON-011 (SPEC-rznf: the caller `class` and the audit file). Its
  files (`console/bin/nogg-console.js`, `login-codes.js`, `bind.js`, `service.js`, the audit module,
  the orchestrator prompt and the Console section of `docs/security-model.md`) are used but not
  edited here.
- Related epics: SPEC-hg53 (board views) and SPEC-kz1p (roadmap layer) are delivered by group B1.
