# Nogging Console tickets — delivery host and phone acceptance — 2026-12-11

Unsigned execution evidence for TASK-TKT-007 (`SPEC-fpt7`), change `console-tickets`, from the
template in `docs/acceptance-report-template.md`.

**Overall: open. Product Owner acceptance is not established yet.** A supervised Lead ran the
automated checks and the read-only and refusal checks that need no Console. It started no Console
on the host, created no login code, bound no address, enabled no service, created no ticket and
launched no session. Every step that needs the Product Owner at a login terminal, in a browser or
on the phone is an **open** row below with empty evidence fields. No result is claimed for an
open row, and automated tests do not count as live results.

## Run metadata

| Field | Value |
| --- | --- |
| Date started | 2026-12-11, about 02:00Z |
| Host | `raspberrypi`, Raspberry Pi 5, Linux aarch64 |
| Operator (Lead part) | Nogging-supervised Claude Lead `sf-lead-spec-fpt7-20261211t015953-e8d7` |
| Operator (live part) | _Product Owner: fill in_ |
| Toolkit version | 3.7.0 (`nogg api version`, `nogging_version`) |
| Git commit | Branch `test/console-tickets` at the commit that adds this report, on top of `develop` `b17968d` |
| Runbook | TASK-TKT-007 in `openspec/changes/console-tickets/tasks.md`; not `docs/acceptance.md` |
| Install path exercised | `npm pack` plus `node bin/cli.js init` from the extracted package (`scripts/packed-console.test.sh`) |
| Node.js / Python | v22.23.2 / 3.13.5 |
| Backend | Real `bd` and Dolt, read-only; the canonical checkout's `openspec/changes/` |

## Automated, run by the Lead

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| A1 | A packed install runs the ticket verbs and pages | pass | `scripts/packed-console.test.sh`, about 7 s: `npm pack`, `init` into a temporary repository, no `node_modules`; `nogg api tickets` against a stub `bd` answers with the stub's ticket, satisfies the packed `tickets` schema, holds no address, and every `bd` call is `--readonly --sandbox` with Dolt auto-start off; `nogg console --port 0` on `127.0.0.1` serves `/views/board.js`, `/views/roadmap.js` and `/views/ticket.js` and answers `401` on `/api/v1/tickets`, `/api/v1/roadmap`, `/api/v1/tickets/<id>` and `/api/v1/csrf` without a cookie; it wrote only inside `.nogging/state/console/` |
| A2 | Console, API and ticket suites | pass | Run one by one on this branch with `scripts/test --only` (about 7 s, 7 s and 22 s): `scripts/console.test.sh` (cross-site action without CSRF token refused, a double click starts nothing twice, a screenshot needs a login and is served with a fixed type, an invalid ticket id starts no process), `scripts/console-api.test.sh`, `scripts/console-tickets.test.sh` |

## Read-only on the host, by the Lead

Each command ran from this worktree with stdin closed and a timeout; `nogg api` resolved the
canonical checkout as its root.

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| H1 | `nogg api tickets` against `bd` | pass | 106 tickets (31 human, 75 execution). Per status 37 open, 9 in progress, 3 blocked, 2 deferred, 55 closed: the first four equal `bd list --status <s>`; the 55 closed equal the Beads `bd list --status closed` shows closed in the last 14 days (722 closed in all). Human stages: 17 `none`, 14 `done`. Planning lock not held; settings `max_leads 5`, `lead_access default`, `planning_access default`, none invalid. No address and no owner or assignee field in the answer |
| H2 | `nogg api roadmap` against `openspec/changes/` | pass | 15 changes in both, none missing or extra; 10 recently archived. Each change's `tasks_done` is its ticked tasks plus the tasks whose Bead is closed (for example `console-tickets` 6 of 7: TKT-001 to 006 closed, while the canonical checkout's `tasks.md` ticks none) |
| H3 | `nogg ticket release <closed human ticket>` from the Lead's shell | pass | Exit 1, `not_allowed`: "nogg ticket release needs the operator or a Console grant". Nothing launched, the ticket unchanged |
| H4 | `nogg ticket plan` and `nogg ticket link --change` from the Lead's shell | pass | Both exit 1, `not_allowed`; the ticket's labels unchanged |
| H5 | `nogg evidence add --bead` on another Lead's Bead | pass | Exit 1, `not_allowed` ("only for its Lead or the operator"); no `.nogging/state/evidence/` was created |
| H6 | `nogg console service status` is read-only and nothing is set up | pass | `nogg-console-nogging.service: not-found, not-found; no recorded address`, "No gated Console act is recorded." |
| H7 | Caller class of the Lead's shell | note | `nogg api caller` answers `class unknown`, `operator_terminal.ok false`: the session record names this Lead, but its process tree is not visible from the tool's sandboxed shell. The refusals of H3 to H5 hold either way; an audit line from such a shell would name class `unknown`, not the Lead. See Discoveries |

## Open, for the Product Owner

**Before P1:** the canonical checkout's local `develop` (`1d512a7`) is 69 commits behind
`origin/develop` and has only TASK-TKT-001. Update it to a `develop` that holds this branch
(fast-forward), so the Console you start runs stage two and `nogg ticket release` finds the
throwaway change on local `develop`. Run every command from your own login shell or `ssh -t`
session in the canonical checkout, never from an agent pane. Do not paste a login link, code,
token or address value into this report.

**For P4 to P9** create a small throwaway human ticket, for example
`bd create "Throwaway: add one sentence to docs/faq.md" -t task -p 3`, so that the planner writes
a one-task change and one Lead runs it. The planner and the Lead are real agent sessions and use
quota.

| # | Step | Result | Evidence |
| --- | --- | --- | --- |
| P1 | `./scripts/nogg console` (or the service, if you keep one) and log in on the desktop browser | open | Browser and version: <br> Logged in (yes/no): |
| P2 | Open the Board on the desktop: compare each column with `bd list --status <status>` (Closed: the last 14 days), switch the kind filter to execution and all, try the change, label, priority, type and text filters | open | Column counts vs `bd list`: <br> Filters behave (yes/no, which not): |
| P3 | Open the Roadmap: compare the changes and their "N of M tasks done" with `openspec/changes/`, expand one task list, follow a Bead link to its ticket | open | Differences: |
| P4 | `./scripts/nogg console login --bind <address>` at your terminal, open the link on the phone: Board (one column at a time, column strip), Roadmap and one ticket render | open | Phone and browser: <br> Board / Roadmap / ticket on the phone (yes/no each): |
| P5 | On the throwaway ticket press "Hand to planner": the dialog names the planning routing order, the access level and the planning lock holder; confirm. The stage turns *Planning* and the planner's live status shows; no second planner starts on a second press | open | Dialog lines seen: <br> Planner session name: <br> Second press started nothing (yes/no): |
| P6 | When the planner has linked its change and ended: the plan panel shows the change on `develop` and its tasks with their Beads; the stage is *Plan review* | open | Change name: <br> Tasks and Beads shown (yes/no): |
| P7 | Press "Release plan": the dialog shows the ready Beads, the room under the cap (5), the Lead routing order, the access level and the plan commit; confirm. A Lead starts per ready Bead, never more than `console.max_leads` live at once, and the progress panel's live status changes without a reload | open | Dialog lines seen: <br> Leads started (names): <br> Live status updated without reload (yes/no): |
| P8 | When the Lead has opened its pull request and attached evidence (`nogg evidence add`; with `console.lead_access` `default` a restricted Lead opens no PR, see `docs/console.md` Results): the Results row shows the PR link, its CI state, the summary as text and the screenshot | open | PR link / CI state / summary / screenshot shown (yes/no each): |
| P9 | `./scripts/nogg console service status` (or your audit view): a start and a result line for `ticket.plan` and `ticket.release`, and no line holds a token, grant id, cookie, code or link | open | Lines seen (acts and results only): <br> Secret in any line (yes/no): |
| P10 | Refusals in the live Console: in a private window with no login, open the screenshot's `/api/v1/evidence/<bead>/<sha256>` URL (answer `401`); from another origin, e.g. a local HTML file posting to `/api/v1/actions/ticket.plan`, the request is refused with `403 wrong_origin` and starts nothing. H3 already shows a Lead's `nogg ticket release` refused | open | Screenshot without login: <br> Cross-site action: |
| P11 | Close or delete the throwaway ticket, its change and its branch as you prefer; keep or disable the service | open | Cleaned up (what): |

## Deviations

- The Lead did not start the Console on the host, not even on loopback, and created nothing: the
  session was told not to start or stop Console services or open binds. The packed-install test
  (A1) and the Console suite (A2) cover the routes in temporary repositories on `127.0.0.1` port 0.
- H1 to H7 ran inside a supervised session whose shell cannot see its own process tree, hence
  the `unknown` class in H7. The refusals are what the spec requires; the class name in an audit
  line is not settled here.

## Discoveries filed during this run

| Bead ID | Blocking? | Summary |
| --- | --- | --- |
| SPEC-fpt7 | no | From a supervised Lead's tool shell `nogg api caller` reports `class unknown` instead of the Lead: the session record exists, but its process is not an ancestor visible from the sandboxed shell. `nogg ticket` and `nogg evidence add` still refuse, but an audit line or refusal from such a shell names `unknown`, and the evidence exception for a ticket's own Lead (TKT-006) could refuse that Lead too. Needs triage. |
| SPEC-fpt7 | no | `not_built()` in `scripts/lib/console_ticket_grants.py` (TKT-003's placeholder answer) has no caller left now that TKT-004 and TKT-005 filled the verbs. Dead code; a cleanup for a later task. |

## Outcome

- **Overall:** open
- **Summary:** The automated part passes: a packed install without `node_modules` runs
  `nogg api tickets` read-only against a stub `bd` and serves the ticket pages while guarding their
  data. On the host the board matches `bd list`, the roadmap matches `openspec/changes/`, and a Lead
  is refused `nogg ticket release`, `plan`, `link` and `evidence add` on another Bead without any
  write. Nothing here shows the Board, Roadmap, planning, release, progress, results, audit or the
  phone working in a live Console; P1 to P11 do, once the Product Owner runs them after updating
  the canonical checkout's `develop`.

## Sign-off

A signed report marks the Console tickets accepted on this host. This commit leaves the line
blank; the Product Owner fills it in a later commit, after P1 to P11.

Signed-off-by:
