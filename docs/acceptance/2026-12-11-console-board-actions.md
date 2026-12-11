# Nogging Console board actions — delivery host and phone acceptance — 2026-12-11

Unsigned execution evidence for TASK-BRD-005 (`SPEC-v0it`), change `console-board-actions`, from
the template in `docs/acceptance-report-template.md`.

**Overall: open. Product Owner acceptance is not established yet.** A supervised Lead ran the
automated checks and the read-only and refusal checks that need no Console. It started no Console
on the host, created no login code on the host, bound no address, enabled no service, created,
moved or reviewed no ticket and launched no session. Every step that needs the Product Owner at a
login terminal, in a browser or on the phone is an **open** row below with empty evidence fields.
No result is claimed for an open row, and automated tests do not count as live results.

## Run metadata

| Field | Value |
| --- | --- |
| Date started | 2026-12-11, about 11:15Z |
| Host | `raspberrypi`, Raspberry Pi 5, Linux aarch64 |
| Operator (Lead part) | Nogging-supervised Claude Lead `sf-lead-spec-v0it-20261211t111538-43f7` |
| Operator (live part) | _Product Owner: fill in_ |
| Toolkit version | 3.8.0 (`nogg api version`, `nogging_version`) |
| Git commit | Branch `test/console-board-actions` at the commit that adds this report, on top of `develop` `4e0f7a7` (holds TASK-BRD-001 to 004) |
| Runbook | TASK-BRD-005 in `openspec/changes/console-board-actions/tasks.md`; not `docs/acceptance.md` |
| Install path exercised | `npm pack` plus `node bin/cli.js init` from the extracted package (`scripts/packed-console.test.sh`) |
| Node.js / Python | v22.23.2 / 3.13.5 |
| Backend | Real `bd` 1.2.2 and Dolt, read-only; a stub `bd` in the packed install |

## Automated, run by the Lead

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| A1 | A packed install ships the board actions | pass | `scripts/packed-console.test.sh`, about 15 s: `npm pack`, `init` into a temporary repository, no `node_modules`. `nogg ticket create --title …` from a process whose stdin is not a terminal and with no grant exits 1 with `not_allowed`, class `unknown`, and calls no `bd`. `nogg console --port 0` on `127.0.0.1`: a test session logs in with a one-time code written by the packed copy's own login module; with its cookie `/api/v1/tickets` answers 200 from the stub `bd`, `/views/board.js` holds the "New ticket" form (title, description, type, priority) and its `ticket.create` action, `/ticket-create.js` and `/api/v1/csrf` answer, and a create posted with another `Origin` is refused `403 wrong_origin`. Every `bd` call stayed `--readonly --sandbox`; the Console wrote only inside `.nogging/state/console/` |
| A2 | Console and ticket suites | pass | Run one by one on this branch with `scripts/test --only`: `scripts/console.test.sh` (about 10 s) and `scripts/console-tickets.test.sh` (about 23 s), which hold the per-verb unit tests and medium cases of TASK-BRD-001 to 004 |

## Read-only on the host, by the Lead

Each command ran from this worktree with stdin closed and a timeout; `nogg api` resolved the
canonical checkout as its root.

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| H1 | `nogg api tickets` against `bd` | pass | 119 entries (36 human tickets, 83 execution Beads): 35 open, 11 in progress, 3 blocked, 2 deferred, 68 closed. Human stages: 17 `none`, 19 `done`. No entry has a `rank` and none is `next`: no ticket has been ordered on this host yet. Planning lock not held; settings `max_leads 5`, `lead_access default`, `planning_access default` |
| H2 | `bd list --json` carries the rank and release metadata | not shown | `bd --readonly list --all --json` lists 786 Beads and **none** carries a `metadata` field: `bd` 1.2.2 omits an empty one, and no `nogg_rank`, `nogg_release`, `nogg_review` or `nogg_create_key` has been written on this host yet. The check needs a first write; L3 below makes it. See Discoveries |
| H3 | A Lead running `nogg ticket accept` | pass | `nogg ticket accept SPEC-v0it` from the Lead's shell: exit 1, `not_allowed`, "nogg ticket accept needs the operator or a Console grant", class `unknown`. The Bead unchanged |
| H4 | A move of an execution Bead | pass | `nogg ticket move SPEC-v0it --to deferred` (an execution Bead) from the Lead's shell: exit 1, `not_allowed` at the caller gate, before the `not_a_ticket` rule is reached; the Bead's status unchanged (`in_progress`). The `not_a_ticket` answer itself is covered by the unit tests in A2 |
| H5 | `nogg ticket create` from the Lead's shell | pass | Exit 1, `not_allowed`; no Bead created |
| H6 | `nogg console service status` | note | Read-only. It reports no installed unit (`not-found`) and an address recorded by an earlier orchestrator `service-enable` (the address is not copied here). The Lead changed nothing |

## Open, for the Product Owner

Run every command from your own login shell or `ssh -t` session in the canonical checkout, never
from an agent pane, on a `develop` that holds this branch. Do not paste a login link, code, token
or address value into this report. L6 to L8 start real agent sessions and use quota.

| # | Step | Result | Evidence |
| --- | --- | --- | --- |
| L1 | Start the Console (`./scripts/nogg console`, or the service) and log in on the desktop; open it on the phone with `./scripts/nogg console login --bind <address>` | open | Desktop browser: <br> Phone and browser: |
| L2 | On the Board press "New ticket" and create two throwaway tickets (desktop one, phone one); each opens its detail view; a title over 200 characters or a second line is refused in the form | open | Ticket ids: <br> Limits refused in the form (yes/no): |
| L3 | "Make next" on the first: it gets the "Next" mark; move it down and up; then `bd list --json` (or `bd show <id> --json`) shows its `metadata` with `nogg_rank` | open | "Next" mark seen (yes/no): <br> Up/down follow the neighbour (yes/no): <br> `nogg_rank` in `bd list --json` (yes/no): |
| L4 | "Later" on the first, then "Back to open"; "Drop" the second with a reason (the dialog asks first), then "Reopen" it; compare each column with `bd list --status <status>` | open | Columns match `bd list` (yes/no, which not): |
| L5 | Change a ticket's priority from its card; an execution Bead's card shows no board control | open | Priority changed (yes/no): <br> No control on an execution Bead (yes/no): |
| L6 | Take a small throwaway ticket (for example "add one sentence to docs/faq.md") through "Hand to planner" and "Release plan" until its result is at stage *Review*; `bd list --json` shows the ticket's `nogg_release` metadata | open | Planner and Lead sessions: <br> `nogg_release` in `bd list --json` (yes/no): |
| L7 | "Reject" with a note, choosing "Back to Leads": the dialog shows the role, routing order, access level and room under the cap; after the reject a rework Bead appears in the progress panel and one Lead starts on it within `console.max_leads`; its result shows | open | Rework Bead id: <br> Rework Lead started within the cap (yes/no): <br> Result shown (yes/no): |
| L8 | "Accept" the ticket: the confirmation says it does not sign the change's acceptance report; the ticket closes as "accepted"; `git log -1` of `develop` and every file under `docs/acceptance/` are unchanged by the accept | open | Accept wording seen (yes/no): <br> Git head and acceptance reports unchanged (yes/no): |
| L9 | Audit (`./scripts/nogg console service status` or `.nogging/state/console/audit.jsonl`): a start and a result line per action of L2 to L8; no line holds ticket text, a note, a reason, a person's name, a token, grant id, cookie, code or link | open | Acts seen: <br> Ticket text or secret in any line (yes/no): |
| L10 | A cross-site create in the live Console (for example a local HTML file posting to `/api/v1/actions/ticket.create`) is refused `403 wrong_origin` and creates nothing | open | Answer: |
| L11 | Close or delete the throwaway tickets, change, rework Bead and branch as you prefer | open | Cleaned up (what): |

## Deviations

- The Lead did not start the Console on the host, not even on loopback, and wrote nothing on the
  host: the session may not start Console services, open binds or create tickets on the
  Product Owner's tracker. The packed-install test (A1) and the suites (A2) cover the routes and
  verbs in temporary repositories on `127.0.0.1` port 0.
- H3 to H5 ran from a supervised Lead's tool shell, which `nogg api caller` reports as class
  `unknown` (the same observation as the console-tickets report). The refusals are what the spec
  requires either way.

## Discoveries filed during this run

| Bead ID | Blocking? | Summary |
| --- | --- | --- |
| SPEC-v0it | no | Whether `bd list --json` carries the rank and release metadata is not shown on the host yet: no Bead carries any metadata and `bd` 1.2.2 omits an empty `metadata` field. L3 and L6 settle it; if the metadata is missing there, that is a blocking discovery for the board order and the stage. |

## Outcome

- **Overall:** open
- **Summary:** The automated part passes: a packed install refuses `nogg ticket create` without a
  grant and serves a logged-in session a Board with the "New ticket" form, refusing a cross-site
  create; the suites cover every verb. On the host the board reads `bd` read-only, and a Lead is
  refused `nogg ticket accept`, `move` (on an execution Bead) and `create` without any write.
  Nothing here shows creating, ordering, moving, reviewing or reworking a ticket in a live Console,
  on the phone, or the metadata in `bd list --json`; L1 to L11 do, once the Product Owner runs
  them.

## Sign-off

A signed report marks the Console board actions accepted on this host. This commit leaves the line
blank; the Product Owner fills it in a later commit, after L1 to L11.

Signed-off-by:
