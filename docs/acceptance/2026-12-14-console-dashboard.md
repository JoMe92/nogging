# Nogging Console Dashboard — packed install and live acceptance — 2026-12-14

Unsigned execution evidence for TASK-CDB-007 (`SPEC-gdjf`), change `console-dashboard`.
Mechanical checks ran in the task's packed-install path. The delivery-host and phone checks below
are left open for the Product Owner; automated checks do not establish browser or phone acceptance.
The Lead did not create a login link, start or stop the Console, or change the old dashboard service.

## Run metadata

| Field | Value |
| --- | --- |
| Date started | 2026-12-14 |
| Host | `raspberrypi` |
| Operator (Lead part) | Nogging-supervised Codex Lead `sf-lead-spec-gdjf-20261214t120736-dff2` |
| Operator (live part) | _Product Owner: fill in_ |
| Toolkit version | 3.18.0 |
| Git commit | `develop` `4e8418d` for the starting package; task branch revision to be recorded after commit |
| Runbook | TASK-CDB-007 in `openspec/changes/console-dashboard/tasks.md` |
| Install path exercised | `npm pack`, then `node <package>/bin/cli.js init --no-beads --no-systemd` in the existing packed `scripts/cli.test.sh` case |
| Backend | Mechanical packed API checks use a read-only `bd` stub; host status/doctor reads used the real checkout |

## Mechanical packed install `[M]`

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| M1 | Packed `nogg api insights` answers with its installed schema | pass | `./scripts/nogg test changed` passed on 2026-12-14; packed case checks the response against `schemas/console-api/v1/insights.schema.json`. |
| M2 | Packed `nogg api work-record SPEC-pk01` answers with its installed schema | pass | Same run; response checked against `schemas/console-api/v1/work-record.schema.json`. |
| M3 | Packed Console serves the Dashboard web files and maps `#/dashboard` and `#/dashboard/usage` | pass | Same packed server and router case; both addresses map to the Dashboard view and expected page. |
| M4 | Packed `nogg dashboard` refuses and points to the Console | pass | Same run; exit 2 and output names `#/dashboard`. |

The packed API responses were checked for owner, assignee, author and address fields. The test's `bd`
stub permits only read-only sandboxed list calls; it does not start Dolt, probe providers or fetch Git.

## Read-only delivery-host observation `[A]`

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| A1 | Read `nogg dashboard status` and `nogg doctor` before retiring the old exposure | pass, with note | Status reported the retired dashboard control socket answering and the unit as `exists, enabled=unknown, active=unknown`. `doctor` warned that the retired dashboard exposure remains and named `nogg dashboard service disable`. |

The supervised Lead did not invoke the disable command: the task assigns it to the Product Owner's
operator terminal. The old service still needs the operator's retirement check below.

## Open, for the Product Owner `[PO]`

Use the existing Console login. Do not paste a login link, code, token or address into this report.
Compare the values with commands run at the same time from the operator terminal.

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| P1 | Desktop at light and dark themes: open `#/dashboard`; compare Work status tiles with `bd count` by status and a change's closed count with `bd list` | open | Browser/version and comparison: |
| P2 | Desktop at light and dark themes: open `#/dashboard/usage`; compare token history with `nogg token-usage report` and agent-hours with `nogg session list` | open | Browser/version and comparison: |
| P3 | Open an execution Bead's ticket; compare Work record commits with `git log --grep` for that Bead | open | Bead id and comparison: |
| P4 | On Work and Usage history, select 30 d, 90 d and all, and day and week; confirm there is no 7-day range | open | Selections and result: |
| P5 | On both pages and the ticket Work record, confirm no owner, assignee, author or address appears | open | Result: |
| P6 | On a phone at 360 CSS pixels, in light and dark themes, repeat P1 to P5 and confirm the page fits | open | Phone/browser and result: |
| P7 | From the operator terminal, run `nogg dashboard service disable`; confirm the old link is refused, port 8742 is closed with `ss -ltn`, and `nogg doctor` no longer warns about the retired dashboard | open | Command result, listener check and doctor result: |

## Deviations and discoveries

- The first packed run failed: `nogg api insights` raised `name 'cache' is not defined`. The missing
  `dashboard_cache` import was added, and the next `./scripts/nogg test changed` run passed.
- The service status reports an active control socket, while systemd enabled/active values are
  unknown from this session. The required operator-terminal disable and port check are still open.
- `nogg doctor` also reported pre-existing unrelated tracker, session, CI and recovery findings;
  they are outside SPEC-gdjf and were not changed.

## Outcome

- **Overall:** open
- **Summary:** The packed install answers both Dashboard API verbs, serves both Dashboard addresses,
  and refuses the retired dashboard command. The live desktop, phone and service-retirement checks
  remain for Product Owner completion.

## Sign-off

This report remains unsigned until the Product Owner reviews the live results.

Signed-off-by:
