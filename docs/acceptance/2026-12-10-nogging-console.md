# Nogging Console — delivery host and phone acceptance — 2026-12-10

Unsigned execution evidence for TASK-CON-009 (`SPEC-yxro`), change `nogging-console`, from the
template in `docs/acceptance-report-template.md`.

**Overall: open. Product Owner acceptance is not established yet.** A supervised Lead ran the
automated checks and only the read-only host checks that need no login. It never started the
Console on the host, created no login code, bound no network address and did not enable the
service. Every step that needs the Product Owner at a login terminal, in a browser or on the
phone is an **open** row below with empty evidence fields. No result is claimed for an open row,
and automated tests do not count as live results.

## Run metadata

| Field | Value |
| --- | --- |
| Date started | 2026-12-10, about 14:45Z |
| Host | `raspberrypi`, Raspberry Pi 5, Linux aarch64 |
| Operator (Lead part) | Nogging-supervised Claude Lead `sf-lead-spec-yxro-20261210t144632-2f9d` |
| Operator (live part) | _Product Owner: fill in_ |
| Toolkit version | 3.7.0 (`nogg api version`, `nogging_version`) |
| Git commit | Branch `test/nogging-console` at the commit that adds this report, on top of `develop` `4e17d64` |
| Runbook | TASK-CON-009 in `openspec/changes/nogging-console/tasks.md`; not `docs/acceptance.md` |
| Install path exercised | `npm pack` plus `node bin/cli.js init` from the extracted package (`scripts/packed-console.test.sh`) |
| Node.js / Python | v22.23.2 / 3.13.5 |
| Backend | Real session records and `bd`; herdr for Leads, tmux for the Orchestrator |

## Automated, run by the Lead

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| A1 | A packed install runs the Console; no dependency is needed | pass | `scripts/packed-console.test.sh`, about 6 s: `npm pack`, `init` into a temporary repository with a `package.json` of its own, no `node_modules`; `nogg api version` names the packed version and that repository; `nogg api sessions` is empty; `nogg console --port 0` listens on `127.0.0.1`, prints no link off a terminal, serves the shell and `/login.js`, answers `401` on `/api/v1/sessions` without a cookie, exits 0 on SIGTERM and wrote only inside `.nogging/state/console/` |
| A2 | Console and API suites | pass | `scripts/console.test.sh`, `scripts/console-api.test.sh` |

A1 found that `nogg api version` failed in every installed repository (it read a `package.json`
that only Nogging's own checkout has). Fixed in this branch; see Discoveries.

## Read-only on the host, by the Lead

Each command ran from the canonical checkout with stdin closed and a timeout.

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| H1 | `nogg api version` on the host | pass | `supported [1]`, `nogging_version 3.7.0`, `root` the canonical checkout, `console_state_dir` its `.nogging/state/console` |
| H2 | The Console has never run here | pass | `.nogging/state/console/` absent; no `nogg-console-*` unit in `~/.config/systemd/user/` |
| H3 | `nogg doctor` stays silent about an unused Console | pass | No line mentions the Console |
| H4 | `nogg console service status` is read-only and reports nothing set up | pass | `nogg-console-nogging.service: not-found, not-found; no recorded address`, exit 0 |
| H5 | `nogg api caller` from the Lead's shell is no operator terminal | pass | `operator_terminal.ok false`: the session cannot prove its authority from this process |
| H6 | `nogg console login` from the Lead's shell is refused and creates no code | pass | Exit 1, `a login link is printed only to a terminal`; no `#login=` in the output; state directory still absent |
| H7 | `nogg api sessions` compared with `nogg session list`, from the Lead's shell | partial | The API listed the Orchestrator (tmux, `idle` from the pane) and 21 Leads on herdr (status from records), no unmanaged agents. `session list` in the same shell printed the tmux sandbox note and `no managed sessions`. Two running Leads, this one included, showed `status done` (`status_source record`) although they had no signal and their history says `working`. A supervised shell cannot settle this; see P3 and Discoveries |

## Open, for the Product Owner

Merge this branch first, so the host runs the version fix. Run every command from your own
login shell or `ssh -t` session on the host, in the canonical checkout, never from an agent
pane. Do not paste a login link or code into this report.

**Before P3:** have at least one live Claude, one Codex and one Pi Lead on herdr, plus the
Orchestrator on tmux. Running Leads will do. Otherwise launch short-lived ones, for example
`./scripts/nogg session launch --role lead --bead <id> --agent codex --backend herdr`, and stop them afterwards.

| # | Step | Result | Evidence |
| --- | --- | --- | --- |
| P1 | `./scripts/nogg console` at your terminal: it prints `Nogging Console listening on http://127.0.0.1:7480/` and a one-time link | open | Address line: <br> Link printed (yes/no): |
| P2 | Open the link in a browser on the host (or through `ssh -L 7480:127.0.0.1:7480`): the code leaves the address bar and the overview opens | open | Browser and version: <br> Overview opened (yes/no): |
| P3 | Compare the overview with `./scripts/nogg session list` in a second terminal: every live session sits in the right group (Orchestrator on tmux; Claude, Codex and Pi Leads under Execution) with harness badge, model and tier, status and its source, Bead, backend and age. Check that no working Lead shows `done` (Discoveries, second row) | open | Sessions in `session list`: <br> Sessions in the overview: <br> Differences: <br> Running Lead shown as `done` (yes/no, which): |
| P4 | Watch one status change arrive without a reload, e.g. a Lead going from working to idle, or `session stop` on a throwaway session. "Live · last confirmed N s ago" stays fresh | open | Session and change seen: <br> Seconds until it showed: |
| P5 | Open one session's detail view: fields, lifecycle history, latest signal, recent output as plain text, Refresh reads again, no input control | open | Session: <br> What showed: |
| P6 | Open the Agents page: routing order per role (or "No routing file"), defaults, model and effort per tier with their source, running sessions; compare with `./scripts/nogg models` | open | Matches (yes/no, differences): |
| P7 | Stop the foreground Console (Ctrl-C). Enable the service on a private address: `./scripts/nogg console service enable --bind <address>` (the host's Tailscale address, `tailscale ip -4`), then `./scripts/nogg console service status` | open | Address used (type, not the value if you prefer): <br> `service status` output: |
| P8 | `./scripts/nogg console login --bind <address>` at your terminal, open the link on the phone: the overview renders and updates live | open | Phone and browser: <br> Overview on the phone (yes/no): <br> Live indicator (yes/no): |
| P9 | Kill the Console process: `systemctl --user kill nogg-console-nogging.service` (or `kill` its main PID from `systemctl --user show -p MainPID nogg-console-nogging.service`). systemd starts it again on the same address; the phone shows the reconnect banner, then live data, without a new login | open | Main PID before / after: <br> `service status` after: <br> Phone reconnected without a new login (yes/no): |
| P10 | Keep or remove the service, your choice: `./scripts/nogg console service disable` removes the record, the unit and the running process | open | Kept / disabled: |
| P11 | TASK-CON-011, the Orchestration Agent: with no Console service enabled, ask the Orchestration Agent in its conversation for the Console on your phone. It runs `./scripts/nogg console service enable --bind <Tailscale address>` itself and sends one link in its reply, and nowhere else | open | Commands it reported running: <br> One link in the reply (yes/no): <br> Link anywhere else (Bead, commit, file, notification) (yes/no): |
| P12 | Open that link on the phone within 5 minutes: the overview opens | open | Phone and browser: <br> Overview opened (yes/no): |
| P13 | Ask the Orchestration Agent for a link twice, and open only the first one: it is refused, and the second one logs in | open | First link refused (yes/no): <br> Second link worked (yes/no): |
| P14 | `./scripts/nogg console service status` at your terminal: the last lines name `service-enable` and `login-code` with class `orchestrator` and the orchestrator's session name, and no line holds a code or a link | open | Lines shown (acts and classes only): <br> Code or link in any line (yes/no): |

## Deviations

- The Lead did not start the Console on the host at all, on loopback either. A first start
  creates the login secret in the canonical checkout, which H2 and H3 check is absent. The
  packed-install test (A1) covers a start in a temporary repository.
- H7 ran inside a supervised session, which cannot see the shared tmux server. Its comparison
  stands in for P3 only as a pointer, not as a result.

## Discoveries filed during this run

| Bead ID | Blocking? | Summary |
| --- | --- | --- |
| SPEC-yxro | no | `nogg api version` read a `package.json` that installed repositories lack, so `nogg console` could not start in any packed install. In a repository with its own `package.json` it would have named that project's version. Fixed on this branch: the installer-recorded `nogging_version` is used. |
| SPEC-yxro | no | `nogg api sessions` reported two running, mid-turn Leads as `status done` from `record`, while `nogg api session` for the same session showed no signal and `working`. The Console overview would show a working Lead as done. This is in the sessions classification path of an earlier Bead and is not fixed here; P3 checks it from a login terminal. Needs triage. |

## Outcome

- **Overall:** open
- **Summary:** The automated part passes: a packed install without `node_modules` starts the
  Console, serves the login page on loopback and guards its data. The host has never run the
  Console, refuses a login link to a supervised shell and stays silent in `doctor`. Nothing here
  shows the overview, the live updates, the detail and Agents views, the network service or the
  phone working on the real host; P1 to P14 do, once the Product Owner runs them. One
  discrepancy in the session status needs an answer in P3.

## Sign-off

A signed report marks the Console accepted on this host. This commit leaves the line blank;
the Product Owner fills it in a later commit, after P1 to P14.

Signed-off-by:
