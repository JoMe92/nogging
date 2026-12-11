## 1. Group S1 "Settings"

- [ ] TASK-CSP-001 [standard] [~450 loc] A project chooses the model as well as the effort for a tier and agent; launches, `models`, the session record and the routing view use it and show where it comes from.
  Per design Decisions 1 and 6 and the `model-selection` requirement on overriding the tier model and effort, plus the `console-api` requirement on `nogg api routing` (the model source). In `scripts/nogg`: `tier_overrides` entries for `claude` and `codex` accept `model`, `effort` or both (at least one), with the model string rule and every refusal naming its key; `models check` counts overridden entries; `models` prints `model=<m> (project; table <t>)`; `session launch --tier` applies the precedence explicit `--model` > project override > table > profile > runtime default and records the tier model source (`table` or `project`) beside the effort source; Antigravity and Pi stay refused. In scripts/lib/console_api_routing.py each harness and tier cell gains `model_source` and, when overridden, `table_model`, with the routing schema and example. Docs: docs/model-selection.md (the override and the precedence table), the `tier_overrides` block of docs/configuration.md, the tracked-work paragraph of docs/operating-model.md (a model preference is recorded the same way as an effort), a CHANGELOG.md line.
  Tests: small (Python, pure): "Valid override is accepted" with a model and an effort, "Invalid overrides are refused" for each named key (tier, agent `antigravity`, unknown key, empty entry, model with a space, model with a leading `-`, bad effort), the model precedence order, "Override never changes the table"; small (API, pure): "A model override is reported with its source", the example satisfies its schema; medium (temporary repository, stub agent CLI on `PATH`, one case): "A model override is used at launch" and "An explicit model wins over the override" through `scripts/nogg session launch --tier standard` with the model argument recorded.
  Check: scripts/lib/console_api_routing_test.py; scripts/agent-routing.test.sh; scripts/session-routing.test.sh. Branch feat/console-settings-models.

- [ ] TASK-CSP-002 [standard] [~450 loc] The Console has a Settings area with the sub-pages "Models per tier", "Routing" and "Defaults"; the old Agents page moves there and the Overview stays light.
  Per design Decision 2 and the `console` requirement on the Settings area. In console/web/router.js the routes `#/settings`, `#/settings/models`, `#/settings/routing` and `#/settings/defaults`, with `#/agents` rendering the Routing sub-page; the navigation in console/web/app.js becomes Overview, Board, Roadmap, Settings, with Settings marked current on every Settings route. Replace console/web/views/agents.js and agents.css by Settings views: a submenu (tabs on desktop, a stacked list on a phone), "Models per tier" (a table per harness, a cell per tier with model, effort and the source wording "table" or "project, table: …"), "Routing" (the present routing order, file status and running-sessions table), "Defaults" (default harness and backend, `console.max_leads` and `console.lead_access` with where each is set, read from the answers the Console already has). Every empty sub-page says in words what is in force and where it is set. All text goes in as text. Docs: rename the Agents heading of docs/console.md to "Settings" and describe the three sub-pages, update the README and docs index link texts, a CHANGELOG.md line.
  Tests: small (Console, pure): the route table (each Settings address, `#/agents` to Routing, an unknown sub-page is not found), the navigation marks Settings current, "A project override is marked", "No override is said in words", "Routing is visible" and "An invalid routing file is shown" on the Routing model, the Defaults rows.
  Check: console/test/routing.test.js; console/test/web.test.js; scripts/console.test.sh. Branch refactor/console-settings-area.

- [ ] TASK-CSP-003 [complex] [security] [~800 loc] The Product Owner requests a model or effort change for one tier and harness from "Models per tier"; it becomes one tracked settings Bead and, when asked, one Lead starts on it within the cap.
  Per design Decisions 3, 6 and 7, the `console-tickets` requirements on named actions, allow-listed verbs, the write gate, a settings change becoming one tracked Bead and a settings request starting one Lead, the `console` requirement on requesting a settings change, and the `console-api` requirement on `nogg api routing` (pending requests). Python side: a new scripts/lib/console_ticket_settings.py with the request decision (field rules shared with the `tier_overrides` validation of TASK-CSP-001, `table` to remove a key, `unchanged`, the same-value reuse and `settings_pending`, the Bead fields, label, metadata, fixed description and note of Decision 3, no person named) and the Lead start reusing the rework launch and kickoff helpers (release lock, cap, routing, access, `lead_cap_reached`, `usage_denied`, live Lead answered); the gate rows for `settings` in scripts/lib/console_ticket_grants.py; `nogg ticket settings --tier --agent [--model] [--effort] [--start-lead] [--key] [--grant]` in scripts/nogg with the stage-two envelope; `pending_settings` in scripts/lib/console_api_routing.py with the schema and example. Console side: the `ticket.settings` body rule in console/server/actions.js, console/server/actions/settings.js, `settings` in the verb list of console/server/nogg-client.js and its contract test; on "Models per tier" the request form (harness, tier, model from the table's models, other or table default, effort or table default, "Start a Lead now"), its confirmation (exact key and value, lands through a pull request, the Lead cap when a Lead starts), disabled while running, and the pending list with Bead and live Lead. Docs: a "Changing a setting" heading in docs/console.md, the `ticket settings` entry and its error codes in docs/commands.md, `pending_settings` in docs/console-api.md, one paragraph in the "Console actions" section of docs/security-model.md, a CHANGELOG.md line.
  Tests: small (Python, pure, `bd` and launch recorded by fakes): "A settings request is created" (Bead fields, label, metadata, description key and value, config bytes unchanged), "A repeated request returns the same Bead", "A conflicting request is refused", "Antigravity cannot be overridden", `unchanged`, `table` removes a key, "The orchestrator cannot request a settings change", a Lead refused, "A Lead starts on a settings request", "A full cap keeps the request", a usage denial keeps the Bead, a live Lead answered; small (API, pure): "Pending settings requests are listed"; small (Console, pure): "A settings request takes only its own keys", the form's choices and confirmation ("A request is confirmed first"), "A pending request is listed"; contract: only allow-listed ticket verbs are started; medium (temporary repository, stub `bd` and stub launch on `PATH`, one case): `scripts/nogg ticket settings --grant <g> --start-lead` creates one Bead and launches one Lead, and a repeat creates and launches nothing new.
  Check: scripts/lib/console_ticket_settings_test.py; scripts/lib/console_ticket_grants_test.py; scripts/lib/console_api_routing_test.py; scripts/console-tickets.test.sh; scripts/console.test.sh. Branch feat/console-settings-requests.

## 2. Group S2 "Session page"

- [ ] TASK-CSP-004 [standard] [~550 loc] The session page shows the live state first, readable times, a compact lifecycle and the output in its own scrolling pane, and refreshes itself while the session runs.
  Per design Decisions 4 and 5, the `console` requirement on the session detail view and the `console-api` requirement on live status. Python side: in scripts/lib/console_api.py a `done` or `blocked` signal decides the status only when it is not older than the live evidence, and a `running` or `idle` session is never `done` from the record alone; in scripts/lib/console_api_detail.py `signal_is_current`, with the session schema and example. Check the SPEC-yxro case (a running Lead with only turn starts listed `done`) against the rule and note the cause on the Bead. Console side: in console/web/format.js pure helpers for local time with the date when not today, age, and lifecycle collapsing (consecutive equal states in one line with count and first and last time, the last 20 lines with "Show all"); in console/web/views/session.js and session.css the fixed-height output pane that starts at the bottom and keeps the reader's place, `<time>` elements with `datetime` and `title`, the headline with the live status and the "Latest signal" block with its age and the "before the current state" mark, auto-refresh every 10 s while active and visible with one read in flight, Pause and Refresh, stopping once ended. Docs: the session view in docs/console.md, `signal_is_current` and the status rule in docs/console-api.md, a CHANGELOG.md line.
  Tests: small (Python, pure, injected times): "A resumed Lead is not blocked", "A fresh signal still decides", "A running Lead without a done signal is not done", the existing status scenarios unchanged; small (Console, pure, injected clock): "Times are readable" (local time, date on another day, age, full value), lifecycle collapsing and the 20-line cut, the stick-to-bottom decision ("The reader keeps their place"), the refresh scheduler ("A running session refreshes itself", paused, ended, hidden, one read in flight), "An old signal does not head the page", "No input control".
  Check: scripts/lib/console_api_test.py; scripts/lib/console_api_detail_test.py; console/test/session.test.js; console/test/live-state.test.js; scripts/console-api.test.sh. Branch fix/console-session-page.

## 3. Ship

- [ ] TASK-CSP-005 [complex] [~120 loc: live acceptance report and doc links, deliberately small] The Settings area and the session page are complete in the docs, and a live acceptance on the delivery host and a phone is recorded in an unsigned report.
  Per design Decisions 2 to 5 and 7 and every requirement of this change. Complete docs/console.md (no empty heading), docs/console-api.md, docs/commands.md and docs/model-selection.md links from README.md and the docs index; finalise the CHANGELOG.md entry. Then on the delivery host with the Product Owner, on desktop and phone: open Settings and each sub-page and `#/agents`; request a throwaway effort change for tier `routine` and harness `claude` with "Start a Lead now", see the pending entry and the Lead, let the Lead's pull request show the one changed key and a passing `models check`, then drop or close the request without merging unless the Product Owner wants it; request a conflicting value (refused) and an Antigravity change (refused); check the audit lines (no person) and that `.nogging/config.json` in the canonical checkout did not change through the Console; open a running Lead's session page, scroll the output up and wait for a refresh, pause it, check the times and the headline after a signal. Write docs/acceptance/<date>-console-settings-and-polish.md from the template with every step's result and an empty `Signed-off-by:` line. Do not sign; enable no service and bind no address the operator did not set up.
  Tests: none (documentation and a manual live acceptance; the automated scenarios belong to 001 to 004).
  Check: scripts/console.test.sh; scripts/docs-site.test.sh. Branch test/console-settings-and-polish.

## Dependency contract

Explicit Beads edges, not task order, govern execution (`A <- B` means A depends on B):
003<-001; 003<-002; 005<-003; 005<-004.

- 001, 002 and 004 start at once and in parallel.
- 003 follows 001 (the override it requests) and 002 (the page it extends).
- 005 follows 003 and 004.
- Release groups: **S2 "Session page" (004)** may ship as soon as it is integrated; **S1 "Settings"
  (001 to 003)** with 005. The Orchestration Agent cuts a minor release at each point.

Branches are named per task (feat/console-settings-models 001, refactor/console-settings-area 002,
feat/console-settings-requests 003, fix/console-session-page 004, test/console-settings-and-polish
005), so no two tasks share a branch. Before allocating a dependent worktree, verify that every
prerequisite execution commit is integrated into develop. A closed Bead alone is not enough.

## Execution contract

**Scope.** Each Lead claims its one Bead and works only in its own allocated worktree. It reads the
task line, the design Decisions it names and the named requirements. Files belong to the task that
design Decision 8 assigns them to; a needed change to another task's file outside the dependency
chain is a discovery, not an edit. 001 and 003 meet in `scripts/nogg` and
`scripts/lib/console_api_routing.py`; 003 starts after 001 is integrated. `CHANGELOG.md` gets one
line per task under [Unreleased]; resolve conflicts there by keeping both lines.

**Boundaries.** The Console learns Nogging state only through `nogg api` and changes it only through
the allow-listed `nogg ticket` verbs with a grant, through `POST /api/v1/actions/<name>`; no new route
writes anything. `nogg api` never mutates anything. No `nogg ticket` verb writes
`.nogging/config.json`, the model table, Git or docs/acceptance/; a settings change lands only through
a Lead's pull request. No change to dispatch, loops, session wake, the minutely tick, tmux, herdr, the
bind, the service, the Orchestration Agent's prompt or the dashboard, and no new Antigravity behaviour
(feature freeze; a task that would need one records a blocking discovery). Nothing launches an agent
except `nogg session launch`, called by `nogg ticket plan|release|rework|settings`.

**Testing.** Suites are offline: no real agent, Dolt server, shared tmux or herdr server, systemd,
`gh` or network; `bd`, `session launch|kickoff` and `scripts/nogg` (on the Console side) are stubs,
clocks are injected, nothing sleeps. Add no packed install and no new `*.test.sh` that runs another
test file (test-slimming). Test in stages: `./scripts/nogg test changed` while working,
`./scripts/nogg test commit` before each commit, plus the files the task's `Check:` names;
`./scripts/nogg test bead` is left to CI. The full suite is CI's job. Run a long command as one
blocking call with a timeout that covers it (`./scripts/nogg run-quiet -- <command>`), never polled.

**Review.** TASK-CSP-003 (`[security]`) gets a review pass before merge: the `code-reviewer` subagent
under Claude Code, otherwise the Orchestration Agent's pull request review.

**Closing.** Commit in several steps within the configured commit range, each with the `[<id>]` token
and the tests for the code it changes. Push the branch and open the pull request against develop.
After CI is green, run `bd close`, then `./scripts/nogg task-done <id>`, and append every commit SHA
and the evidence to the Bead. Signal `done "PR #<n> open"` or `blocked "<why>"`.

**Limits.**
- Agents never hand-edit OpenSpec.
- Discoveries carry the discovery label and prose.
- Prompts, fixtures, screenshots and docs contain no email address, no surname, no real token and no
  credential.
- No test or task enables a service, binds a non-loopback address or launches a real agent.
- Nobody signs human acceptance; the Console never writes a `Signed-off-by:` line.
