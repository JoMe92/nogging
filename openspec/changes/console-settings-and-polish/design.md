## Context

Stage four of the Nogging Console. Inputs: SPEC-qj24 (Settings area, model and effort per tier,
routing and defaults, Overview and Agents page cleanup), SPEC-inns (session page polish), the
Product Owner's briefs `console-brief.md` and `console-stage-three-brief.md` (local, gitignored), and
the host-read discovery on SPEC-yxro (a working Lead listed as `done`).

What exists:

- `nogg api routing` (`scripts/lib/console_api_routing.py`) answers the routing order per role, the
  defaults and, per harness and tier, the model and effort with `effort_source` (`table` or
  `project`). The Console shows it on the read-only Agents page (`console/web/views/agents.js`,
  route `#/agents`, title "Agent routing").
- `tier_overrides` in `.nogging/config.json` changes only the effort of one tier and agent (Claude,
  Codex). A model key is refused by name. The operating model says a Product Owner preference is
  recorded "through tracked work: file a `routine` Bead naming the exact key and value, and a Lead
  applies it". The Orchestration Agent edits neither the table nor the config.
- The Console's write path (console-tickets Decision 4, console-board-actions Decision 2): a named
  `POST /api/v1/actions/<name>` with session, `Origin`, CSRF and idempotency checks, a single-use grant
  that carries the act's fields, the audit file, and `scripts/nogg ticket <verb>` with an allow-listed
  verb. `ticket.rework` already creates one Bead and launches one Lead under the release lock and
  `console.max_leads`.
- The session view (`console/web/views/session.js`) reads `/api/v1/sessions/<name>` and `/output` on
  arrival and on Refresh. Its output block has `max-height: 70vh`; times are printed as ISO strings.
  `_status()` in `scripts/lib/console_api.py` lets any latest `done` or `blocked` signal override the
  live classification, however old.

## Goals / Non-Goals

**Goals:**

- The Product Owner chooses the model and effort per tier and harness from the Console, and the
  change lands as tracked, reviewed work.
- Settings live in one Settings area with a submenu; the Overview stays light.
- The session page is readable on desktop and phone and shows the live state first.

**Non-Goals:**

- No editing of the routing file from the Console (shown read-only; see Open Questions).
- No change to the researched model table, to dispatch, loops, session wake, tmux, herdr, the
  Orchestration Agent's prompt or the dashboard. No model override for Antigravity (feature freeze) or
  Pi (no table).
- No input to a session from the Console.

## Decisions

### Decision 1: The model override lives in `tier_overrides`, next to the effort

`tier_overrides.<tier>.<agent>` (agent `claude` or `codex`) accepts `model`, `effort` or both, at
least one. A model follows the table's string rule: non-empty, at most 120 characters, no whitespace,
no leading `-`. Precedence for a launch with a tier: explicit `--model` > project override > table >
profile `model` > runtime default; effort keeps its order. The session record gains
`selection_tier_model_source` (`table` or `project`), like the existing effort source. `models` prints
`model=<m> (project; table <t>)`; `models check` counts an entry with both keys once. `nogg api
routing` adds `model_source` and `table_model` beside `effort_source` and `table_effort`. Drift NOTEs
are computed from the table, unchanged.

Rejected: editing `.nogging/model-selection.json` (researched data that `update` refreshes, and the
spec forbids a project from changing it); a separate config key (two places to read for one
selection); allowing Antigravity (frozen) or Pi (no table).

### Decision 2: A Settings area with three sub-pages replaces the Agents page

Navigation: Overview, Board, Roadmap, Settings. Routes: `#/settings` shows "Models per tier";
`#/settings/models`, `#/settings/routing`, `#/settings/defaults`; a submenu (tabs on desktop, a
select-like list on a phone) links the three. `#/agents` renders the Routing sub-page and marks
Settings as current, so old links keep working. Content:

- **Models per tier:** one row per harness with a table (Claude, Codex, Antigravity), one cell per tier
  with model, effort and their source ("table" or "project, table: …"); the change form of
  Decision 3; the pending requests.
- **Routing:** the routing order per role and the file status, as today, plus "What each running
  session uses".
- **Defaults:** default harness and backend, the Lead cap and Lead access (`console.max_leads`,
  `console.lead_access`) and where each is set, read-only.

Each sub-page with nothing to show says what is in force and where it is set, in words, never a blank
section. The Overview keeps its role groups and gains no settings. All views stay read-only except the
one form of Decision 3; every string goes in as text.

Rejected: keeping a single long Agents page (the Product Owner's complaint); a modal settings dialog
(no address of its own, poor on a phone).

### Decision 3: A settings change is a Bead, applied by a Lead

"Request change" on "Models per tier" runs the named action `ticket.settings`, body keys `tier`,
`agent`, `model`, `effort`, `start_lead` and `idempotency_key`. It runs `nogg ticket settings --tier
<t> --agent <a> [--model <m>] [--effort <e>] [--start-lead] [--key <k>] [--grant <g>]`, the fields
bound in the grant (console-board-actions Decision 2). `model` and `effort` each take a value or
`table` (remove that key from the override); at least one is given. The form offers the models the
table names for that harness plus "Other" with the string rule of Decision 1, and the agent's effort
set.

The verb (in a new `scripts/lib/console_ticket_settings.py`):

- validates tier, agent (`claude`, `codex`), model and effort against Decision 1; refuses with
  `bad_setting` naming the field;
- answers `unchanged` when the project already has exactly that value;
- looks for an open Bead labelled `nogg:settings` for the same tier and agent: the same value returns
  that Bead (idempotent), another value is refused with `settings_pending` naming it;
- otherwise creates one Bead: type `task`, priority 2, title "Settings: <tier> <agent> → <summary>",
  a fixed description naming the key `tier_overrides.<tier>.<agent>`, the exact JSON value, that the
  Lead edits only that key in `.nogging/config.json`, runs `scripts/nogg models check`, and opens a
  pull request; label `nogg:settings`; metadata `nogg_settings` with tier, agent, model, effort; a
  note naming `console` or `operator` as origin, never a person;
- with `--start-lead`, launches one Lead on the Bead exactly as `ticket.rework` does: under the
  checkout-wide release lock and `console.max_leads`, tier `routine`, `--full-access` only when
  `console.lead_access` says so, the routing order of the `lead` role, a kickoff that names the Bead
  and says its description is the whole task; `lead_cap_reached` and `usage_denied` keep the Bead and
  say so; a live Lead on the Bead is answered instead of a second launch.

The gate is console-board-actions Decision 8: the `operator` class, or `unknown` with a valid grant;
`session` and `orchestrator` are refused. Nothing in the verb writes `.nogging/config.json`, the
model table, Git or docs/acceptance/. `nogg api routing` adds `pending_settings`: the open
`nogg:settings` Beads with id, tier, agent, model, effort, status and the live Lead's name. The Board
shows the Bead as a human ticket, so the Product Owner can drop a request there.

Rejected: the Console writing `.nogging/config.json` (a dirty canonical checkout, no review or
commit, a race with Leads, and against the tracked-work rule); the Orchestration Agent applying it
(it edits no config); a settings store read at launch (a second source of truth beside the config).

### Decision 4: The session page reads itself while the session runs

- **Output pane.** A fixed-height pane (`min(60vh, 32rem)`) that scrolls on its own. On the first read
  it is scrolled to the bottom. On a later read it stays at the bottom when the reader was at the
  bottom, and otherwise keeps the reader's place.
- **Times.** Every time is shown as local time (`HH:MM:SS`, with the date when it is not today) and
  age ("5 min ago"); the full ISO value is in the element's `datetime` and `title`. Pure helpers in
  `console/web/format.js`.
- **Lifecycle.** Consecutive entries with the same state collapse into one line with a count and the
  first and last time; at most the last 20 lines show, with "Show all".
- **Auto-refresh.** While the session is active and the tab is visible, the page reads again every
  10 s, one read in flight at most; it stops once the session has ended and resumes on Refresh. A
  "Pause" control stops it; Refresh stays. The reads go through the server's existing routes and
  their process limits, unchanged.
- **Headline.** The status line shows the live status and its source; the latest signal moves to a
  "Latest signal" block with its time and age, marked "before the current state" when it is older
  than the live evidence.

Rejected: a live stream of the output (needs a new streaming route and a process per viewer); keeping
manual refresh only (the Product Owner's complaint).

### Decision 5: The live state wins over an older signal

`_status()` lets a `done` or `blocked` signal decide the status only when the signal is not older than
the live classification's evidence (its event, rollout, herdr or pane time). An older signal leaves
the live state and source in place. A session whose lifecycle state is `running` or `idle` is never
`done` from the record alone: without a newer `done` signal it shows the live state, or `unknown`
with source `record` when there is none. The detail answer keeps `latest_signal` unchanged and adds
`signal_is_current` (true when the signal decided the status). The Lead checks the SPEC-yxro case (a
running Lead with only `turn_start` events shown `done`) against this rule and records the cause in
the Bead.

Rejected: dropping the signal from the status (a Lead that signals `blocked` and goes idle would show
only `idle`).

### Decision 6: The feature freeze needs no exception

Model selection, `nogg api`, the Console and the ticket verbs are not frozen. `nogg ticket settings`
launches a Lead only through `nogg session launch`, as `ticket.rework` does. Antigravity gets nothing.

### Decision 7: Tests within the CI budget

Test-slimming (Decision 11 there) keeps the suite small. Each task keeps its scenarios small and has
at most one medium case. No task adds a packed install: `packed-console.test.sh` folds into
`cli.test.sh`'s one packed path under TASK-TSL-014, and the Console start there covers this stage.
Suites are offline: stub `bd`, stub `session launch|kickoff`, injected clocks, nothing sleeps.

### Decision 8: File ownership and lanes

| Task | Owns |
| --- | --- |
| 001 | model selection and `tier_overrides` in `scripts/nogg`, `model_source` in `scripts/lib/console_api_routing.py`, `docs/model-selection.md`, the `tier_overrides` block of `docs/configuration.md`, the tracked-work paragraph of `docs/operating-model.md` |
| 002 | `console/web/router.js`, `console/web/app.js`, the Settings views and CSS replacing `console/web/views/agents.*`, the "Agents page" headings of `docs/console.md` |
| 003 | `scripts/lib/console_ticket_settings.py`, `ticket settings` in `scripts/nogg`, `pending_settings` in `scripts/lib/console_api_routing.py`, the settings rows of `console_ticket_grants.py`, `console/server/actions/settings.js`, the `ticket.settings` rule in `console/server/actions.js`, `settings` in `console/server/nogg-client.js`, the form and pending list on the Models page |
| 004 | `scripts/lib/console_api.py` `_status`, `scripts/lib/console_api_detail.py`, `console/web/views/session.*`, the time helpers in `console/web/format.js` |
| 005 | `docs/acceptance/<date>-console-settings-and-polish.md`, final doc links |

001, 002 and 004 run in parallel. 003 needs 001 (the override it requests) and 002 (the page it
extends). 005 needs 003 and 004. `CHANGELOG.md` gets one line per task; keep both sides on conflict.

## Risks / Trade-offs

- **A requested model the runtime rejects.** The model string is checked for shape, not existence. A
  wrong model fails at the next launch on the normal failed-start path; the Lead's `models check`
  and the pull request review are the safeguard, and "table" removes the override.
- **Settings change only after a merge.** The request is tracked work, so it takes effect when the
  Lead's pull request lands. The pending list says so.
- **Auto-refresh load.** Every open session page reads every 10 s. One read in flight, visible tabs
  only, and ended sessions stop.

## Migration Plan

No data migration. `tier_overrides` without `model` means what it meant. `#/agents` keeps working.
Archive after `nogging-console`, `console-tickets` and `console-board-actions`.

## Open Questions for the Product Owner

- Should routing (which harness runs which role) also be changeable from Settings? Default: not now,
  shown read-only.
- Is 10 s the right auto-refresh interval for a running session? Default: 10 s with Pause.
- Should a settings Lead start by default? Default: off; the form has a "Start a Lead now" box.
