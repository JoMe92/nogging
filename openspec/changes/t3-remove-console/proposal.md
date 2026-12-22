# Remove the Console and the dashboard

## Why

The Product Owner decided on 2026-12-22 (epic SPEC-9nrk5) to rebuild Nogging on T3 Code as
release 4.0.0, a breaking change. Stage 1 (`t3-foundation`) passed its live rerun the same day
(`docs/acceptance/2026-12-22-t3-foundation-rerun.md`, unsigned). After the rebuild T3 is where
agents run and are watched, so the Console (the web app, its planning chat, the Board and its
tickets) and the retired dashboard have no place left. This change is stage 2: it removes them
completely, without breaking what stays.

Read in the source on 2026-12-22 (the stage-1 design table was a starting point; the corrections
are in `design.md`):

- `console/` holds about 43,000 production and 41,500 test lines of Node.js with no npm
  dependency; `nogg console` only starts it.
- About 70 Python modules under `scripts/lib/` serve only the Console: the read API (`nogg api`,
  `api_cli.py`, `console_api*.py`, `console_watch_*.py`, `console_chat_*.py`), the Board and ticket
  writes (`nogg ticket`, `ticket_cli.py`, `console_ticket*.py`, `console_send_cli.py`,
  `release_scope.py`, `automation_key.py`), the Roadmap and evidence (`nogg roadmap`,
  `nogg evidence`, `evidence_roadmap_cli.py`), the planning chat (`nogg planner`,
  `console_planner_cli.py`, `planner_*.py`), the long-lived reader (`nogg_reader.py` and the
  launcher's `--reader` mode) and the dashboard remnant (`nogg dashboard`, `dashboard_*.py`).
- Kept code still imports some of them: `nogg bead checks` reads the pull request, the acceptance
  report state and the ticket verdict through Console modules, and `session launch` and
  `worktree implement` check the task mapping through `planner_integration.py`.
- The Pi planner's `web_search` asks the Console for the owner's approval of each query; without
  the Console it has no consent authority.
- `update` and `remove` today only tell the operator to run `nogg dashboard service disable`; an
  installed Console unit `nogg-console-<slug>.service`, its secret, login codes, grants and push
  keys are not handled at all.
- Twenty specs (seventeen `console-*`, `dashboard`, `workspace-delivery-trust`,
  `planner-evidence-hardening`) describe only removed behaviour, and nine other specs mention the
  Console, `nogg api` or tickets in a requirement.

## What Changes

- **BREAKING** `console/`, `nogg console`, `nogg api`, `nogg ticket`, `nogg planner`,
  `nogg roadmap`, `nogg evidence` and `nogg dashboard` are removed, with their modules, tests,
  goldens, schemas, manifest and package entries, docs pages and specs.
- **BREAKING** The Pi planner's `web_search` and its host broker are removed; the read-only
  analysis of a public GitHub repository stays.
- **BREAKING** `nogg bead checks` no longer reports a ticket verdict.
- `update` and `remove` retire an installed Console or dashboard service on a consumer host: the
  unit is stopped, disabled and deleted, the secrets and service records go, other files stay and
  are listed. `doctor` reports a leftover.
- What kept code needs moves into kept modules first.
- The agent guards on `.nogging/state/console/` stay, for hosts not yet updated.
- Three small fixes from the stage-1 rerun: the T3 guide is installed, `init` names the payload
  commit, and `materialize` takes a wrapped task summary whole.
- The active `console-*`, `nogging-console`, `dashboard-phone-access` and `plr-consent` changes
  are withdrawn (archived without their spec deltas); two of their deltas that describe kept
  behaviour move into this change.

Loops, session wake, dispatch, sessions and routing stay until stages 3 and 4. There is no
release task, and no 3.x release is cut from `develop` once the first removal lands.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `installer`: retirement of an installed Console or dashboard service and payload, the `doctor`
  leftover report, the T3 guide in the reference docs, the payload commit in the next steps; the
  Node.js minimum no longer names `nogg console`.
- `beads-sync`: a wrapped task summary becomes the whole Bead title; the discovery index no longer
  compares itself with `nogg api`.
- `launch-profiles`: the agent guards on the Console state stay for a retired state (carried from
  the withdrawn `console-tickets`).
- `model-selection`: the project model override (carried unchanged from the withdrawn
  `console-settings-and-polish`, whose code stays).
- `cli-bootstrap`: the reader and the `api` and `ticket` loading requirements are removed; three
  cache requirements use a kept command as their example.
- `test-control`: the Console test runner rule is removed.
- `test-isolation`, `tool-agnostic-write-boundary`, `orchestration-agent`, `token-accounting`,
  `run-recovery`, `cli-modules`: a mention of tickets, the Console or `nogg api` is dropped.
- Removed in full: `console-board-usability`, `console-chat`, `console-chat-complete-transcript`,
  `console-chat-error-recovery`, `console-chat-optimistic-send`, `console-chat-presentation-seam`,
  `console-chat-unread-reach`, `console-chat-voice-direct`, `console-identifier-boundaries`,
  `console-live-build-refresh`, `console-mobile-experience`, `console-notifications`,
  `console-observability`, `console-owner-journey`, `console-resilience`, `console-simple-flows`,
  `console-usability`, `dashboard`, `workspace-delivery-trust`, `planner-evidence-hardening`.

## Impact

- Code: `console/`, about 70 modules under `scripts/lib/`, `scripts/nogg`, `scripts/session-launch`,
  `scripts/lib/nogg_launch.py`, `scripts/test`, the session backends' Console-unit branch,
  `bin/lib/` (install, remove, next steps, systemd, manifest), `package.json`, `schemas/console-api/`,
  `templates/systemd/nogg-console.service.tmpl`, `.pi/nogging/extensions/web-fetch/`.
- Docs: the four Console and dashboard pages, `README.md`, `docs/` (security model, operating model,
  architecture, commands, configuration and guides), the guide diagrams, the orchestrator prompts.
  Acceptance reports, release notes and `CHANGELOG.md` history stay.
- Hosts: consumer installs (supply-doc, VeloKine, loadcompass, moviemakery2k) lose the Console on
  their next `update`, which retires its service. On this delivery host the Product Owner's running
  Console stops working once the removals reach the canonical checkout; no agent touches it.
