> **Withdrawn 2026-12-22 by change `t3-remove-console`** (stage 2 of the T3 rebuild, epic SPEC-9nrk5). The Product Owner ordered the Console and the dashboard removed, so the remaining tasks are void and this change is archived without applying its spec deltas. Its open Beads are named in `t3-remove-console/design.md` for the operator to close.

## Why

The Product Owner wants to run Nogging from a user interface instead of a terminal (goal of
2026-12-08). The main screen shows which agents run in which session, grouped by Orchestrator,
Planning Agent and executing agents, with the harness each one uses (Claude Code, Codex or Pi).
Later the same interface holds a ticket board for humans. Moving a ticket starts a planner. A
released plan starts a Lead. A finished ticket comes back with evidence and screenshots for the
human to accept or send back. herdr manages the sessions in the background. The system must run
stably, and after the first installation the user should not need the terminal.

Today Nogging has a read-only Beads dashboard (`beads-dashboard`, `dashboard-phone-access`) and a
terminal-only session control path (`nogg session …`). herdr 0.9.5 runs on the delivery host with a
socket API and agent status for claude, codex and pi, but Nogging's herdr backend is still
"experimental".

On 2026-12-08 the Product Owner decided that the interface is built inside this repository as a
**new component, decoupled from the existing code**, with a narrow, documented interface to `nogg`
(command line and JSON). It is not an extension of the dashboard modules. Each slice is to be pushed
and released on its own, and the work is cut so that Claude and Codex workers can run in parallel.

## What Changes

Phase (a), planned as executable tasks in this change, in four releasable groups:

- **A versioned JSON interface, `nogg api`.** Read-only verbs (`version`, `sessions`, `watch`,
  `session`, `output`, `routing`) print allow-listed JSON. It is the only way the Console learns
  anything. `nogg` keeps owning session records, herdr, tmux, Beads and configuration; herdr stays
  behind the existing backend seam, so a later herdr-core backend changes `nogg`, not the Console.
- **The Nogging Console**, a new top-level `console/` component: a Node.js server with no runtime
  dependencies and no build step, plus a plain-JavaScript browser app. It runs `scripts/nogg api …`
  and nothing else. `nogg console` starts it on loopback. Every request needs a login, on loopback too.
- **Group A1 "See the sessions":** the interface contract, the secured Console shell and the
  overview grouped by Orchestrator, Planning and Execution, with harness, model, tier, state and
  live status per session, plus herdr agents that no record owns.
- **Group A2 "Live":** `nogg api watch` streams changes (herdr events as re-read signals, lifecycle
  events for every backend), and the Console pushes them to the browser.
- **Group A3 "Look closer":** a session detail view with recent output as plain text, and an Agents
  page that shows the agent routing, default harness and the model per tier, read-only.
- **Group A4 "On the phone":** a private-network bind and an always-on user service, both enabled
  once by the operator at a login terminal, then a packed install and a live acceptance on a phone.

Amendment of 2026-12-10 (Product Owner decision, Decision 12 in `design.md`):

- **Group A5 "The orchestrator starts it":** `nogg api caller` reports a caller class proven from the
  supervised session record, and the Console accepts the `orchestrator` class besides the operator for
  `login`, `login --rotate`, a private `--bind` and `service enable|disable`. Every other session stays
  refused. An orchestrator link is single use, valid for 5 minutes, one at a time, and reaches the
  phone only in the orchestrator's conversation reply. Every gated act is recorded in an audit file.
  The orchestrator prompt, `/orchestrate`, `docs/console.md` and `docs/security-model.md` say so,
  including the accepted trade-off. The dashboard rules are not touched.

Phases (b) ticket board, (c) ticket to planner, (d) release to Lead and (e) review with evidence are
designed as an outline in `design.md` and are planned in their own planning sessions when reached.

Nothing in phase (a) changes dispatch, loops, session wake, tmux or the existing dashboard. The only
change to the Orchestration Agent is the Console permission of group A5.

## Capabilities

### New Capabilities

- `console-api`: the versioned, read-only JSON interface `nogg api` through which the Console (or a
  script) reads sessions, live status, session output and agent routing.
- `console`: the Nogging Console, a separate web component that shows and later drives the delivery
  loop through `nogg api` only.

### Modified Capabilities

- `orchestration-agent`: the orchestrator may start and configure the Console for the Product Owner
  and hands over a Console link only on request (amendment of 2026-12-10).
- The existing `dashboard` capability (still inside the unarchived `beads-dashboard` change)
  is not touched.

## Impact

- New: `console/` (server, browser app, tests), `scripts/lib/console_api.py`, `docs/console.md`,
  `docs/console-api.md`, `schemas/console-api/v1/`, `scripts/console.test.sh`,
  `scripts/console-api.test.sh`.
- Small wiring: `scripts/nogg` (the `api` and `console` verbs), `bin/lib/manifest.js` and
  `package.json` (ship `console/`, the module and the schemas), one rendered systemd user unit
  template, `CHANGELOG.md`, `docs/commands.md`.
- Amendment A5: `scripts/lib/console_api.py` and `scripts/nogg` (`caller` class),
  `schemas/console-api/v1/caller.schema.json`, `console/bin/nogg-console.js`, `console/server/`
  (`bind.js`, `service.js`, `login-codes.js`, new `audit.js`), `.nogging/launch-prompts/orchestrator.md`,
  `.claude/commands/orchestrate.md`, `docs/console.md`, `docs/console-api.md`,
  `docs/security-model.md`, `CHANGELOG.md`.
- Related epics: SPEC-6puu (dashboard) stays as delivered; SPEC-hg53 (board views) and SPEC-kz1p
  (roadmap layer) are folded into phases (b) to (d) of this design; SPEC-jbec (own spec tool) is not
  needed now.
- Feature freeze (`AGENTS.md`, 2026-11-16): phase (a) needs no exception. Phases (c) and (d) need a
  narrow one, recorded in `design.md` for the Product Owner to confirm or veto.
