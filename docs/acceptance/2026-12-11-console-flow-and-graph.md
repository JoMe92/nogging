# Nogging Console flow and graph — delivery host and phone acceptance — 2026-12-11

Unsigned execution evidence for TASK-CFG-006 (`SPEC-xxoa`), change `console-flow-and-graph`, from
the template in `docs/acceptance-report-template.md`.

**Overall: open. Product Owner acceptance is not established yet.** A supervised Lead ran the
automated checks, read-only and refusal checks on the host, and agent-run checks against packed
installs in throwaway scratch repositories. It did not start, restart or log in to the Console
service on port 7480, created no login code for it, bound no address, enabled no service, moved no
change and recorded or removed no conflict on the host's tracker. Every step that needs the Product
Owner in a browser or on the phone is an **open** row below with empty evidence fields. No result is
claimed for an open row, and automated tests do not count as live results.

**The packed install of `develop` as released (v3.10.0) fails:** it lacks 11 Python modules, so 9
`nogg api` verbs, including `graph`, `roadmap` and `tickets`, answer `source_error` in a target
repository (P1). This branch fixes the install lists and adds a guard to the packed-install test.
v3.10.0 as released stays broken for installed targets until a release carries the fix.

## Run metadata

| Field | Value |
| --- | --- |
| Date started | 2026-12-11, about 22:35Z |
| Host | `raspberrypi`, Raspberry Pi 5, Linux aarch64 |
| Operator (Lead part) | Nogging-supervised Claude Lead `sf-lead-spec-xxoa-20261211t223449-28bf` |
| Operator (live part) | _Product Owner: fill in_ |
| Toolkit version | 3.10.0 (`package.json`, `nogg api version`) |
| Git commit | Branch `chore/cfg-006-acceptance` at the commit that adds this report, on top of `develop` `f37800d` (release 3.10.0, which holds TASK-CFG-001 to 005) |
| Runbook | TASK-CFG-006 in `openspec/changes/console-flow-and-graph/tasks.md`; not `docs/acceptance.md` |
| Install path exercised | `npm pack` plus `node bin/cli.js init --no-beads --no-systemd` from the extracted package: in `scripts/cli.test.sh`, and by hand for `develop` `f37800d` and for this branch |
| Node.js / Python | v22.23.2 / 3.13.5 |
| Backend | Host: real `bd` 1.2.2 and Dolt, read-only. Scratch installs: a stub `bd` that serves a read-only snapshot of the host's 840 Beads and refuses every other command |

## Automated, run by the Lead

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| A1 | A packed install answers `nogg api graph` and serves `#/agents` and `#/graph` | pass | `scripts/cli.test.sh` on this branch, about 70 s. New in its one packed Console path: every `scripts/lib` module the installed `nogg` or an installed module imports is installed (this check lists all 11 missing modules against a v3.10.0 install, so it fails there); the installed `nogg api graph` answers a stub `bd` with the nodes, the `blocks` edge and the change cluster, holds no owner or address, and calls `bd` only as `--readonly --sandbox list`; `nogg console --port 0` on `127.0.0.1` serves `/views/agents.js`, `/views/graph.js`, `/graph-model.js` and `/router.js`; the packed router maps `#/agents` and `#/overview` to the Agents view and `#/graph` to the Graph, the navigation holds Agents and Graph, and `/api/v1/graph` answers `401` without a login |
| A2 | Console suites | pass | `scripts/test --only`: `scripts/console.test.sh` (about 11 s, 566 of 566 node tests, among them the router, the Graph model and view, the roadmap order and the `ticket.roadmap` action), `scripts/console-tickets.test.sh` (about 26 s), `scripts/console-api.test.sh` (including `nogg api graph` read-only with no person) |
| A3 | Docs and packaging suites | pass | `scripts/docs-site.test.sh`, `scripts/runtime-guidance-docs.test.sh`, `scripts/package-manifest.test.sh`, `scripts/release-check.test.sh`, `scripts/security-docs.test.sh`, `scripts/public-tree.test.sh` |

## Packed installs in scratch repositories, run by the Lead

Each package was built with `npm pack` from a `git archive` of its commit, extracted, and installed
into a new `git init` repository under the session's scratch directory. Each repository got a copy
of `openspec/changes/` and the stub `bd` on `PATH`. `HOME`, `TMUX_TMPDIR` and `NOGGING_ROOT` pointed
into the scratch directory.

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| P1 | The v3.10.0 package (`develop` `f37800d`) answers the Console's read verbs | fail (fixed on this branch) | `version`, `sessions`, `routing` and `loops` answer. `tickets`, `roadmap` and `graph` answer `source_error` "No module named 'console_roadmap_plan'", and `attention`, `health`, `usage`, `release`, `discoveries` and `delivery` each name their own missing module. The installed `scripts/lib/` lacks `console_api_attention`, `_delivery`, `_discoveries`, `_graph`, `_health`, `_release`, `_usage`, `console_roadmap_plan`, `console_ticket_board`, `_review` and `_settings`: none of them is in `package.json` `files` or the installer manifest. The canonical checkout runs from source and never showed it. In an installed target the Cockpit, Board, Roadmap and Graph show only the error |
| P2 | This branch's package answers every read verb against a snapshot of the host's Beads | pass | All 13 verbs answer with `data`. `nogg api roadmap`: plan version 1, steps of 14, 2 and 1 changes and 1 conflict, the same as on the host (H3). `nogg api graph`: 839 nodes and 622 edges, the same as on the host (H4). Every `bd` call the stub logged is `--readonly --sandbox` (`list`, `ready`) |
| P3 | The packed Console serves the Agents page under both addresses and the Roadmap's order | pass | `nogg console --port 0` on `127.0.0.1` in the scratch repository, logged in with a one-time code minted through the packed copy's own `console/server/login-codes.js`, read by headless Chromium at 1280 px, light. `#/agents`: title "Agents · Nogging Console", heading "Agents", the empty-state heading "No agent is running" (the scratch repository has no session records). `#/overview` renders the same page. The navigation reads Cockpit, Agents, Board, Roadmap, Graph, Settings. `#/roadmap` shows "Order of work" and the change cards. No page text holds an email-shaped string, and no page is wider than the window |
| P4 | The Graph, Board and phone views in headless Chromium | not shown | The only browser on the host, Playwright's `chrome-headless-shell`, lacks 9 system libraries. They were loaded from a local package cache with `LD_LIBRARY_PATH`, and then it draws no glyphs. Its page thread stops answering 3 s after `#/graph` or `#/board` loads, at 1280 and 360 px, with the host's snapshot and with a 2-Bead fixture alike. A debugger pause never lands, so no script is running: the hang is in this browser's native layout or paint. The pure Graph model runs in about 2 ms per call in Node on the same 839 nodes. L1 and L4 to L6 check these pages in a real browser |

## Read-only on the host, by the Lead

Each command ran from this worktree with stdin closed and a timeout; `nogg api` resolved the
canonical checkout as its root. `nogg api caller` answers `class unknown` for this shell: the Lead's
session record exists, but its process tree is not visible from the tool's sandbox.

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| H1 | Session counts agree between the Agents data and the Cockpit's health line | pass, with a discovery | `nogg api sessions` grouped by `state` and the `sessions` section of `nogg api health` give the same numbers in every group: orchestrator 1 idle; planning 8 ended; execution 59 ended; loops none; 0 running, 1 idle, 67 ended in all. From this sandboxed shell every live herdr session reads `ended` with the note `unknown`, this Lead too, whose record says running with no end time. `nogg session list` here prints "no managed sessions", because the shell's tmux server is namespaced. See Discoveries; L1 compares the live Console |
| H2 | Settings lists no session | pass | `nogg api routing` has `routing_file`, `default_harness`, `default_backend`, `roles`, `models` and `pending_settings`, and no `sessions` part |
| H3 | `nogg api roadmap` carries the order of work | pass | `order` has `version` 1, `steps`, `dependencies`, `conflicts` and `warnings` (none). The 17 open changes are each in exactly one step and no done change is in one: step 1 holds 14, step 2 `adaptive-ceremony` and `agent-work-context`, step 3 `pi-primary-runtime`. Every placement is `suggested`, so no move has been recorded yet. Each of the 5 derived dependencies puts the waiting change in a later step, for example `adaptive-ceremony` after `impact-benchmark` (SPEC-613x TASK-CER-007 waits on SPEC-n677 TASK-BEN-010). The one recorded conflict (`console-observability` and `pi-primary-runtime`, reason "Both add a nogg api read verb and a Console route…") keeps them in different steps. `nogg roadmap conflict list` answers the same conflict |
| H4 | `nogg api graph` against `bd` | pass | 839 nodes: the 840 Beads of `bd --readonly list --all` minus the plan record (label `nogging:roadmap-plan`). 622 edges, equal to the dependency entries in `bd`: 599 `blocks`, 12 `parent-child`, 10 `discovered-from`, 1 `related`. 90 clusters; 696 execution nodes and 143 tickets; 769 closed, 54 open, 11 in progress, 3 blocked and 2 deferred. `truncated` false, `total` 839. The first Bead was created on 2026-08-31, and the longest title has 120 characters. No node carries `owner`, `assignee`, `created_by`, `description` or `notes`, and the whole answer holds no email-shaped string and no IPv4 address. A second read gives the same position for all 839 nodes and all 90 clusters |
| H5 | A Lead cannot move a change or record a conflict | pass | `nogg ticket roadmap --change pi-primary-runtime --join 1 --version 1` exits 1 with `not_allowed`, "nogg ticket roadmap needs the operator or a Console grant", class `unknown`. With a malformed `--grant` it is `bad_grant`. `nogg roadmap conflict add console-flow-and-graph configurable-agent-routing --reason …` and `nogg roadmap conflict remove console-observability pi-primary-runtime` exit 1 with `not_allowed`, "…for the operator and planning sessions, not the caller class unknown". The plan record kept the same `updated_at`, plan version 1 and its one conflict. The move picked would also be refused by the dependency rule |
| H6 | `nogg console service status` | note | Read-only. It reports the user unit as `not-found` and an address recorded on port 7480 by the operator and the Orchestration Agent; the address is not copied here. The Lead changed nothing and did not restart the running Console |

## Open, for the Product Owner

Run every command from your own login shell or `ssh -t` session in the canonical checkout, never
from an agent pane. Do not paste a login link, code, token or address value into this report. The
running Console serves the canonical checkout's source, so it needs no install. A target repository
installed from the package needs a release that carries this branch's fix (P1).

| # | Step | Result | Evidence |
| --- | --- | --- | --- |
| L1 | On the desktop and on the phone (360 CSS pixels), each in light and dark: open `#/agents` and `#/overview` (the same Agents page). Compare its group counts with the Cockpit's health line and with `./scripts/nogg session list`. Each session shows its state word first (`running`, `idle`, `ended`) and its note after it, and a live Lead does not read `ended`. Open every Settings page: none lists a session | open | Desktop light/dark: <br> Phone light/dark: <br> Counts equal (yes/no, which differ): <br> A live session shown as ended (yes/no): <br> Session on a Settings page (yes/no): |
| L2 | On the Roadmap compare the chart with `./scripts/nogg api roadmap`: the same steps, the same changes in each, and the dependencies and the conflict shown | open | Chart matches (yes/no, what differs): |
| L3 | Drag two independent changes into one step, for example `dashboard-phone-access` and `session-wake-fixes` into a new step after step 1. Both then show as recorded, not suggested, and `nogg api roadmap` shows a higher `version` | open | Moves made: <br> Recorded and version raised (yes/no): |
| L4 | Try a move against a recorded dependency: drag `pi-primary-runtime` onto step 1, where `pi-harness-parity` and `dual-runtime-orchestrator` are. The target is marked with the reason before the drop, and the drop is refused (`must_not_run_in_parallel` or `would_run_before_prerequisite`), naming both changes and the Bead and task ids. Then record a test conflict, for example `./scripts/nogg roadmap conflict add dashboard-phone-access session-wake-fixes --reason "acceptance test"`, try to put the two in one step, and see it refused with that reason | open | Dependency refusal and its text: <br> Conflict refusal and its text: <br> Marked before the drop (yes/no): |
| L5 | On the phone, move a change with its "Move" menu (no drag) | open | Move made by menu: |
| L6 | Restore the order you want, then `./scripts/nogg roadmap conflict remove dashboard-phone-access session-wake-fixes` and check `./scripts/nogg roadmap conflict list` | open | Final order recorded (yes/no): <br> Test conflict removed (yes/no): |
| L7 | Open the Graph on the desktop and on the phone: open one change, follow a Bead from its panel to its ticket page, move the timeline back a month and forward again (the map does not move), switch the filter between "Open only", "All" and one change, and use the list view. No owner, name of a person or address appears on the page or in the panel | open | Change opened, ticket reached (yes/no): <br> Timeline back and forward, positions fixed (yes/no): <br> List view matches the map (yes/no): <br> Person or address seen (yes/no): |
| L8 | Audit (`.nogging/state/console/audit.jsonl` or `./scripts/nogg console service status`): one start and one result line per `ticket.roadmap` move of L3 to L6, holding no person, token, grant id, cookie, code or link | open | Acts seen: <br> Secret or person in any line (yes/no): |

## Deviations

- The Lead did not start the Console on the host and did not touch the running service on port
  7480. It recorded no move and no conflict on the host's tracker: a Lead is refused them (H5), and
  the order is the Product Owner's to set. The Console checks ran in scratch repositories on
  `127.0.0.1` with an ephemeral port, against a read-only stub `bd` that served a snapshot of the
  host's Beads.
- The worktree's branch is `chore/cfg-006-acceptance`, not the task's `test/console-flow-and-graph`.
- P4: the headless browser could not render the Graph or the Board on this host (no glyphs, the page
  thread stuck in native code). The Lead reports no visual, phone or dark-theme result; L1 and L4 to
  L7 hold them.
- H1 and H5 ran from a supervised Lead's sandboxed tool shell (class `unknown`, its own tmux server),
  the same observation as the earlier Console reports. The refusals are what the spec requires
  either way.

## Discoveries filed during this run

| Bead ID | Blocking? | Summary |
| --- | --- | --- |
| SPEC-xxoa | no (fixed on this branch) | The v3.10.0 package lacks 11 `scripts/lib` modules, so 9 `nogg api` verbs, including `graph`, `roadmap` and `tickets`, fail in every installed target. The fix lists them in `package.json` and the installer manifest; the packed test now checks that every imported module is installed. A patch release is worth considering. |
| SPEC-xxoa | no | When the caller cannot reach the herdr server, `nogg api sessions` and `nogg api health` count live herdr sessions as `ended` with the note `unknown`: the live classification calls a session that is missing from an empty list "ended", and the state rule takes that as proof that the process is gone. L1 shows whether the Console service, outside the sandbox, sees them right. |

## Outcome

- **Overall:** open
- **Summary:** The automated part passes on this branch. A packed install now answers `nogg api
  graph` and serves the Agents and Graph pages. On the host, the Agents data and the Cockpit's
  health line count sessions alike, Settings lists none, the order of work covers every open change
  and respects every dependency and the recorded conflict, the graph equals Beads with no person and
  a stable layout, and a Lead is refused every move and conflict write. The v3.10.0 package as
  released fails in installed targets (P1); this branch fixes it. Nothing here shows the pages in a
  real browser, on the phone, in dark mode, or a move or refusal made by drag or menu. L1 to L8 show
  those once the Product Owner runs them.

## Sign-off

A signed report marks the Console flow and graph accepted on this host. This commit leaves the line
blank; the Product Owner fills it in a later commit, after L1 to L8.

Signed-off-by:
