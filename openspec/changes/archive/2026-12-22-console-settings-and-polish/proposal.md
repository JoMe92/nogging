> **Withdrawn 2026-12-22 by change `t3-remove-console`** (stage 2 of the T3 rebuild, epic SPEC-9nrk5). Every task was delivered, but the Product Owner ordered the Console and the dashboard removed, so this change is archived without applying its spec deltas. A delta that still describes kept behaviour is carried into `t3-remove-console`.

## Why

The Console (stages one to three: `nogging-console`, `console-tickets`, `console-board-actions`)
shows the agents, the Board and the roadmap, and lets the Product Owner create, move, plan, release,
accept and reject tickets. On 2026-12-11 the Product Owner reported two gaps (SPEC-qj24, SPEC-inns):

- **Settings.** The "Agent routing" page holds the table "Model and effort per tier", the routing
  order and the defaults. It looks empty and is the wrong place: these are settings. The Product
  Owner wants a Settings area with a submenu, and wants to choose there which model runs which tier.
  Today the project can override only the effort of a tier (`tier_overrides`), never the model, and
  changing it takes a terminal and a hand-filed Bead.
- **The session page.** "Recent output" runs the whole page instead of sitting in a scrollable pane,
  timestamps are raw ISO strings, the headline shows "Blocked · record" from an old signal after the
  Lead has resumed, and the page reads only when Refresh is pressed. A host read during TASK-CON-009
  (SPEC-yxro) also found a working Lead listed as `done`.

## What Changes

- **Model per tier.** A project's `tier_overrides` entry for Claude or Codex may set `model` as well
  as `effort`. `models`, `models check`, `session launch --tier`, the session record and `nogg api
  routing` use and show it with its source. The shipped table stays untouched; Antigravity and Pi stay
  out (feature freeze, no table).
- **A Settings area.** The navigation gets "Settings" with three sub-pages: "Models per tier",
  "Routing" and "Defaults". The old Agents page moves there; `#/agents` leads to the Settings area.
  The Overview stays a light list of agents and gains no settings.
- **Change a setting from the Console as tracked work.** On "Models per tier" the Product Owner picks
  a model and an effort for one tier and harness and presses "Request change". The named action
  `ticket.settings` runs `nogg ticket settings`, which creates one Bead naming the exact
  `tier_overrides` key and value. When the Product Owner asks for it, one Lead is started on it within
  the Lead cap. The Lead applies the change, runs `nogg models check` and opens a pull request. The
  Console never edits `.nogging/config.json` or the model table itself. Pending requests are listed
  on the page.
- **Session page polish.** The output sits in a fixed-height pane that starts at the bottom and keeps
  the reader's place on refresh. Times show local time and age, with the full value on hover. The
  lifecycle list is compact. A running session refreshes itself, with a pause control. The headline
  shows the live state first and the latest signal as history.
- **Live state over a stale signal.** `nogg api sessions` and `nogg api session` let a `done` or
  `blocked` signal decide the status only when no newer live evidence exists, and never report a
  running session as `done` from the record alone.
- **One design system.** Every Console page, the Settings area and the session page included, uses
  shared tokens (colour roles, spacing, type, radius, elevation, focus, motion) and shared components
  (button, field, chip, card, table, tabs, notice, and the empty, loading and error states) with
  every interaction state defined in both themes. View stylesheets keep only layout, a contract test
  holds them to it, and a reference page `#/design` shows every component in every state. It lands
  after the Settings area and the session page, and before the settings request form and the live
  check (Product Owner decision, 2026-12-11).
- **Ship and check.** Docs are completed, and a live acceptance on desktop and phone is recorded in
  an unsigned report.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `model-selection`: `tier_overrides` accepts a model, with precedence and display.
- `console`: the Settings area replaces the Agents page; the session detail view is reworked; every
  page uses one design system.
- `console-api`: live status wins over an older signal; the routing answer names the model source and
  the pending settings requests.
- `console-tickets`: the named action and the verb `settings` join the allow-lists; a settings
  request creates one tracked Bead and may start one Lead.

## Impact

- `scripts/nogg` (model selection, `tier_overrides`, `ticket settings`), `scripts/lib/console_api.py`,
  `scripts/lib/console_api_detail.py`, `scripts/lib/console_api_routing.py`, a new
  `scripts/lib/console_ticket_settings.py`, `scripts/lib/console_ticket_grants.py`.
- `console/server/actions.js`, `console/server/nogg-client.js`, a new
  `console/server/actions/settings.js`, `console/web/router.js`, `console/web/app.js`, the Settings
  views replacing `console/web/views/agents.js`, `console/web/views/session.js` and their CSS; the
  design system: `console/web/css/tokens.css`, new `console/web/css/components.css` and
  `console/web/components.js`, and every view and its stylesheet under `console/web/`.
- Docs: `docs/model-selection.md`, `docs/configuration.md`, `docs/console.md`, `docs/console-api.md`,
  `docs/commands.md`, `docs/security-model.md`, `docs/operating-model.md`, a new
  `docs/console-design-system.md`, `CHANGELOG.md`.
- No change to dispatch, loops, session wake, tmux, herdr, the Orchestration Agent's prompt or the
  dashboard. Antigravity gets no model override (feature freeze).
- Archive order: this change archives after `nogging-console`, `console-tickets` and
  `console-board-actions`, because its deltas modify their requirements.
