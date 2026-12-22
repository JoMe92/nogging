# Design: t3-remove-console

## Context

Stage 2 of Nogging 4.0 (epic SPEC-9nrk5), after `t3-foundation` passed its live rerun
(`docs/acceptance/2026-12-22-t3-foundation-rerun.md`, unsigned, held for the Product Owner). The
Product Owner ordered the rebuild. This change removes the Console and the dashboard completely.
Loops, session wake, dispatch, the `orchestrator` command, sessions, backends and routing stay
until stages 3 and 4; stage 5 rewrites the docs, writes the 3.x to 4.0 migration guide and
releases 4.0.0.

## Goals and non-goals

Goals: no Console or dashboard code, command, test, golden, schema, manifest or package entry,
docs page or spec remains; every kept command works as before, apart from the ticket verdict that
`bead checks` drops; a consumer's `update` or `remove` retires an installed Console or dashboard
service with its secrets and keeps the user's files; `develop` stays green after every task.

Non-goals: removing loops, wake, dispatch, the orchestrator, sessions, backends, routing or usage
(stages 3 and 4); the migration guide and the release (stage 5); any new feature for dispatch,
loops, session wake or Antigravity (feature freeze; this change only deletes there); touching the
Console or dashboard service, unit, state or secrets of this delivery host.

## The stage-1 table checked against the code

The `t3-foundation` design listed `console/`, `scripts/lib/console_*.py`, `dashboard_*.py`,
`planner_*.py`, `ticket_cli.py`, `docs/console*.md` and `docs/dashboard.md`. Read on 2026-12-22:

- **Kept code imports Console modules.** `nogg bead checks` (`scripts/lib/bead_cli.py`) reads the
  pull request through `console_api_evidence.py` and the pull-request cache in
  `console_sources_cli.py`, the acceptance report's name and signature through
  `console_api_attention.py` and `console_api_release.py`, and the ticket verdict through
  `console_api_tickets.py`. `session launch` and `worktree implement` check the task mapping at the
  base through `planner_integration.py`. `session_signals.py` copies the pull-request reference
  grammar from `console_api_evidence.py`, and `bead_id.py` refers to `console_ids.py`. These move
  first (Decision 1).
- **Not in the table, Console-only:** `api_cli.py`, `evidence_roadmap_cli.py`, `release_scope.py`,
  `automation_key.py`, `nogg_reader.py` with the launcher's `--reader` mode in
  `scripts/lib/nogg_launch.py`, `schemas/console-api/`, the goldens under `scripts/lib/testdata/`,
  the commands `nogg roadmap`, `nogg evidence` and `nogg dashboard`, the Console unit template
  `templates/systemd/nogg-console.service.tmpl` with its rendered stub, the Console-unit branch of
  the tmux and herdr backends, the Console runner rule in `scripts/test` and
  `scripts/lib/testing_stages.py`, and the font notices in `THIRD_PARTY_NOTICES.md`.
- **The Pi planner's web search depends on the Console.** `scripts/lib/pi_planner_research.py`
  asks the Console (`console/server/pi-search.js`) for the owner's approval of each query and
  imports `planner_web_search.py`. Without the Console it has no consent authority, so it goes
  (Decision 4).
- **No npm dev dependency and no CI step is the Console's.** `console/package.json` has no
  dependencies; the root `devDependencies` hold only OpenSpec. CI runs the Console suite only
  through `scripts/test`, which loses its Console runner rule.
- **Not Console-only, kept:** `hidden_chars.py`, `spec_ids.py`, `operator_terminal.py`,
  `bead_checks.py`, `tier_overrides.py`, the skills `templates/skills/planner-handoff`,
  `templates/skills/source-review` and `.agents/skills/planning-interview` (offered by `/plan`),
  and the GitHub repository analysis of `.pi/nogging/extensions/web-fetch/`.

## Decisions

### Decision 1: Move first, then delete importers before what they import

The modules form a graph in which the write verbs import the read modules
(`console_api_tickets.py` is imported by most ticket modules, `console_chat_send.py` by the chat
readers). Each removal task deletes a group whose importers are already gone, and keeps a module a
later group still imports until that group's task:

1. TASK-T3R-004 moves into kept modules what kept code needs: the pull-request reference grammar,
   the pull-request lookup with its cache, the acceptance report's name and signature state, and
   the task-mapping check at a base. `bead checks` stops reading tickets. After it, no kept command
   imports a Console, ticket or planner module.
2. TASK-T3R-006 deletes `console/` and `nogg console`; nothing else imports them.
3. TASK-T3R-007 deletes the planning chat and the Pi web search.
4. TASK-T3R-008 deletes the ticket, Board, Roadmap, evidence, automation and chat-send writes and
   `nogg dashboard`.
5. TASK-T3R-009 deletes the read API, its readers and the launcher's reader.

### Decision 2: `update` and `remove` retire the service on a consumer host

The 4.0 installer carries the retirement itself, because the `nogg console` and
`nogg dashboard` commands that could stop the services are gone. For the target checkout it looks
for `nogg-console-<slug>.service` and `nogg-dashboard-<slug>.service` in the user unit directory
and retires one only when its working directory names this checkout: a checkout with the same
directory name elsewhere has the same slug. Retiring stops and disables the unit
(`systemctl --user disable --now`), deletes the unit file and reloads the user manager. Only then
are the secrets and service records deleted. Everything else under the retired state stays and is
listed, because it may be the user's (the audit log, chat images, planning conversations, voice
settings). A unit that cannot be stopped keeps its file and secrets, and the command exits
non-zero naming the exact command, so a still-running Console is never left with its file gone
and the failure is not silent. A Tailscale Serve mapping is the operator's host configuration: the
installer prints the exact `tailscale serve … off` command and never runs `tailscale`. Links are
not followed. `doctor` reports a leftover and changes nothing. Rendered or installed Console files
leave through the installer's retired-file rule, which removes an unmodified file and keeps and
reports a modified one. Disabling a service and deleting its secrets only lower exposure, so no
operator-terminal proof is asked for.

The Pi search key the operator stored (`~/.config/nogging/pi-search.key` by default) is the user's
provider credential, not a Nogging secret: nothing reads or deletes it, and the Pi guide says it is
no longer used.

### Decision 3: This delivery host is the Product Owner's step

The Product Owner's own Console runs on this host from the canonical checkout. No planner, Lead or
specialist starts, stops, restarts or reads it, its unit, its state or its secrets, and no test
reaches them: every retirement test runs with a temporary `HOME` and `XDG_CONFIG_HOME` and a stub
`systemctl`, and never calls `tailscale`. The running Console stops working when TASK-T3R-006 and
later tasks reach the canonical checkout (its pages need `nogg api`, which TASK-T3R-009 removes).
The Product Owner retires it by hand, before or after, with the commands
`docs/installation.md` names for this case (TASK-T3R-005); the Orchestration Agent tells the
Product Owner before TASK-T3R-006 merges.

### Decision 4: The Pi web search goes, the repository analysis stays

`web_search` exists only with the Console's approval of the exact query. TASK-T3R-007 removes the
search tool, the host broker, the broker start in `scripts/session-launch` and their tests. A Pi
planning session keeps `web_fetch` and the GitHub repository analysis, which do not use the
Console. The `pi-planner-research` change stays active with a note: a later planning session drops
its search requirements and re-plans TASK-PLR-003 for repository analysis only.

### Decision 5: What stays on purpose

- The agent guards on `.nogging/state/console/` (Claude profiles, Pi guard, Antigravity guard),
  because a host not yet updated, this one included, still holds the Console secret there. The
  carried `launch-profiles` requirements describe them. They leave with stage 4.
- Acceptance reports under `docs/acceptance/`, `release-notes/` and `CHANGELOG.md`: they are
  history. `docs/research/console-chat-hub-speech-benchmark.md` goes with the Console docs.
- Files already left in `.nogging/state/automation/`, `.nogging/state/evidence/` and Console state
  on a host: user data, never deleted by a Lead.
- The orchestrator's old `via: console` value stays readable in existing records; the orchestrator
  itself leaves in stage 3.

### Decision 6: Withdrawn changes and void Beads

Archived on 2026-12-22 with `--skip-specs` and a note in each proposal: `console-agent-chat`,
`console-agentic-ux`, `console-board-actions`, `console-chat-send-and-voice`, `console-chat-ux`,
`console-dashboard`, `console-flow-and-graph`, `console-product-workspace`,
`console-settings-and-polish`, `console-tickets`, `dashboard-phone-access`, `nogging-console`,
`plr-consent`. Their spec deltas describe removed behaviour, except two that this change carries:
the `model-selection` override (from `console-settings-and-polish`, code kept) and the
`launch-profiles` guards (from `console-tickets`, adapted to a retired state).

Open Beads that become void, for the operator or the Orchestration Agent to close (the planner
closes none):

| Bead | Status | Why void |
| --- | --- | --- |
| SPEC-nyyjj | open | TASK-CAG-003, live acceptance of Console agent chat |
| SPEC-n10d8 | open | TASK-CAX-010, live phone acceptance of the Console owner journey |
| SPEC-ehkzy | open | TASK-CVS-004, live acceptance of Console phone sending and voice |
| SPEC-etzhl | open | TASK-CCU-002, live acceptance of the Console chat send path |
| SPEC-gdjf | in_progress | TASK-CDB-007, packed install of the Console Dashboard |
| SPEC-zhds | in_progress | Claude planner test fix (Console planning chat) |
| SPEC-9pvs | blocked | TASK-NCW-028, Console work through the orchestrator |
| SPEC-985z | open | TASK-NCW-030, Console mobile owner journey |
| SPEC-te1i | open | TASK-NCW-031, upgrade of an installed Console workspace |
| SPEC-ngcb | open | TASK-NCW-032, live acceptance of the Console product journey |
| SPEC-gh7v | in_progress | TASK-DPA-005, dashboard on the phone |
| SPEC-yxro | in_progress | TASK-CON-009, packed install and live acceptance of the Console |
| SPEC-rjt0j | blocked | TASK-ACN-002, Console read routes (archived `architecture-improvement-console`) |
| SPEC-3ogln | blocked | TASK-ACN-007, Console Agents page tests |
| SPEC-tens | open | TASK-PLC-001, Console approval of Pi search |
| SPEC-7syk | open | TASK-PLC-002, host-approved Pi search |
| SPEC-khsg | blocked | TASK-PLR-003, live acceptance with Console-approved search (void as written) |
| SPEC-bukk | in_progress | repair of Pi web-search tests |
| SPEC-pxx1 | in_progress | install of the planner web search module |
| SPEC-6puu | open | epic: read-only web dashboard |
| SPEC-hg53 | open | epic: roadmap views in the dashboard |
| SPEC-7vnh | deferred | the Roadmap plan's order of work and conflicts |
| SPEC-sgh62 | open | flaky `session-console-confinement` test, deleted by TASK-T3R-006 |
| SPEC-n13e | deferred | TASK-PPR-006, a Pi orchestrator reached from a phone through the Console |

Affected but not void, for a later planning session: SPEC-3q04 (protects Console answer receipts
among other fixes; check what remains), SPEC-bksn and SPEC-kz1p (the public tour and the roadmap
epic name the Console).

### Decision 7: Order, size and a green `develop`

Every task deletes its group's tests, goldens, fixtures, manifest and `package.json` entries, the
help goldens and the `docs/commands.md` entry of a command it removes, and the spec delta it
fulfils, in the same pull request, so `develop` stays green after each. Almost every task touches
`scripts/nogg`, `bin/lib/manifest.js` or `package.json`, so the tasks form one chain with
explicit Beads dependencies; the three small fixes run first in parallel because their files do
not overlap. The large removals are tagged as pure deletions: their estimate counts the lines a
Lead edits, not the lines deleted. A Lead commits a deletion in several coherent commits (for
example source, then tests and goldens, then entries), each within the commit range when edits
are counted.

### Decision 8: No release

There is no release task. Once the first removal (TASK-T3R-004) is on `develop`, no 3.x release
is cut from `develop`; a 3.x fix is branched from the last 3.x tag (`v3.69.0`). Release 4.0.0 is
stage 5.

## Risks

- A Console module is imported somewhere this read missed: each removal task first lists every
  importer of its group with `git grep` and moves or keeps what a kept file needs, recording a
  discovery for anything that changes behaviour.
- A consumer's Console unit cannot be stopped during `update`: the secrets stay, the command fails
  loudly with the exact command, and `doctor` keeps warning.
- The Product Owner loses phone access through the Console: T3 is the replacement the Product Owner
  chose; Decision 3 makes the hand-over explicit.
- Docs drift between the removal tasks and TASK-T3R-010: a removal task updates only the docs a test
  checks; TASK-T3R-010 does the rest.
