# Nogging Console settings and polish — delivery host and phone acceptance — 2026-12-11

Unsigned execution evidence for TASK-CSP-005 (`SPEC-tf4q`), change `console-settings-and-polish`,
from the template in `docs/acceptance-report-template.md`.

**Overall: open. Product Owner acceptance is not established yet.** A supervised Lead ran the
mechanical checks against a packed install of `develop` at v3.10.0 in a throwaway scratch
repository, rendered that scratch Console in a headless browser, and ran the read-only and refusal
checks on the host. It logged in to no Console, forged no login code or grant, created no Bead,
launched no session, and neither restarted nor stopped the Console service on port 7480. Every step
that needs the Product Owner at a login terminal, in a browser or on the phone is an **open** row
below with empty evidence fields. No result is claimed for an open row, and automated tests do not
count as live results.

## Run metadata

| Field | Value |
| --- | --- |
| Date started | 2026-12-11, about 22:36Z |
| Host | `raspberrypi`, Raspberry Pi 5, Linux aarch64 |
| Operator (Lead part) | Nogging-supervised Claude Lead `sf-lead-spec-tf4q-20261211t223501-d40e` |
| Operator (live part) | _Product Owner: fill in_ |
| Toolkit version | 3.10.0 (`nogg api version`, package `nogg-3.10.0.tgz`) |
| Git commit | Branch `chore/csp-005-acceptance` at the commit that adds this report, on top of `develop` `f37800d` (the 3.10.0 release merge) |
| Runbook | TASK-CSP-005 in `openspec/changes/console-settings-and-polish/tasks.md`; not `docs/acceptance.md` |
| Install path exercised | `npm pack` (sha256 `3dbedb9c…552d`), then `node package/bin/cli.js init --no-beads --no-systemd` from the extracted package into a new Git repository in the session's scratchpad; and the packed path of `scripts/cli.test.sh` |
| Node.js / Python / browser | v22.23.2 / 3.13.5 / Chrome for Testing 159 headless shell, driven over the DevTools protocol |
| Backend | Scratch: no tracker, a stub `bd` on `PATH` that answers no rows. Host: real `bd` and Dolt, read-only |

## Automated, run by the Lead

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| A1 | Packed install | pass | `init` exit 0 (84 tool scripts, 302 agent payloads, 21 reference docs); the scratch `nogg api version` answers 3.10.0. `scripts/cli.test.sh` (packs, installs, serves the installed Console on loopback and refuses data without a login): pass, 61.8 s |
| A2 | Console, API and settings suites | pass | `scripts/console.test.sh` (566 node tests, 0 fail), `scripts/console-api.test.sh` (42.8 s), `scripts/console-tickets.test.sh` (36.0 s, includes `nogg ticket settings --grant --start-lead` with stubs), `scripts/lib/console_ticket_settings_test.py`, `console_api_routing_test.py`, `console_api_detail_test.py`, `console_ticket_grants_test.py`, `scripts/docs-site.test.sh` |
| A3 | Scratch Console rendered logged-out at 360 and 1280 CSS pixels, light and dark (`prefers-color-scheme`, theme "system") | pass, with findings | 14 addresses, 34 renders: `#/`, `#/cockpit/usage`, `#/agents`, `#/overview`, `#/board`, `#/roadmap`, `#/graph`, `#/ticket/SPEC-abc`, `#/session/sf-lead-x`, `#/settings`, `#/settings/routing`, `#/settings/defaults`, `#/settings/nope`, `#/design`. No page scrolls sideways at 360 px. A Tab press gave `:focus-visible` with a 3 px solid ring (light `rgb(94,125,94)`, dark `rgb(151,177,144)`) in 33 of 34 renders; once (`#/overview`, light) focus landed on no element. Page colours light `rgb(246,246,244)` on `rgb(34,48,31)`, dark `rgb(20,27,19)` on `rgb(230,235,227)`. `#/design` shows the reference page in both themes; Settings at 360 px shows the stacked submenu with "Models per tier" marked; `#/settings/nope` is "Nothing here". The failed-read state reads differently per page (see Discoveries) |

## Mechanical, in the scratch install

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| M1 | A project override of model and effort | pass | With `tier_overrides` `routine.claude.effort=medium` and `standard.codex.model=scratch-model-1`: `nogg models check` "valid (…, 2 tier overrides)"; `nogg models` prints `model=claude-sonnet-5-5 effort=medium (project; table low)` and `model=scratch-model-1 (project; table gpt-6-luna) effort=medium` |
| M2 | `nogg api routing` reports the source | pass | Every cell has `model_source` and `effort_source`; the two overridden cells say `project` with `table_effort` `low` and `table_model` `gpt-6-luna`; Antigravity cells have no effort. With no tracker `pending_settings` is `null`, not an empty list |
| M3 | `nogg ticket settings` from a Lead's shell | pass | Exit 1 `not_allowed` ("needs the operator or a Console grant", class `unknown`) for an Antigravity effort, an unknown effort, the value in force and a new value; `.nogging/config.json` unchanged. The caller check comes first, so the Antigravity and conflicting-value refusals cannot be seen from a Lead's shell: the pure tests of A2 cover them, P4 checks them live |
| M4 | `nogg console --port 0` | pass | Listens on `127.0.0.1` only; `/`, `/views/settings.js`, `/views/session.js`, `/views/design.js`, `/css/tokens.css`, `/css/components.css` and `/components.js` answer `200`; `/api/v1/routing`, `/api/v1/sessions` and `/api/v1/events` answer `401` without a login |
| M5 | `nogg console login` from a Lead's shell | pass | Refused, naming class `unknown`; no `login-codes/` file was created |

## Read-only on the host, by the Lead

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| H1 | `nogg api routing` on the canonical checkout | pass | No routing file (every launch uses `claude` on `herdr`); one project override, `complex.claude` effort `high` (`project`, table `xhigh`); `pending_settings` is `[]`: no settings request is open |
| H2 | Canonical `.nogging/config.json` and the audit | pass | The file is clean in the canonical checkout; its last change is commit `c5dcc516`, not the Console. `audit.jsonl` holds 9 lines, only `login-code` (5) and `service-enable` (4), with the fields `act`, `address`, `at`, `class`, `port`, `session` and no person; no `ticket.settings` line yet |
| H3 | The Console answering on port 7480 | note | `/` answers `200`, `/api/v1/routing` and `/api/v1/events` `401` without a login. It serves an older build than 3.10.0: its `views/settings.js` equals the file at commit `01ca1d1f` (19:28 +0100), and its `router.js` and `views/session.js` differ from 3.10.0. Restart it before P1 |
| H4 | `nogg api session` for this running Lead, from the Lead's shell | note | `state` `ended`, `status` `unknown` (`status_source` `record`, `lifecycle_state` `running`): the tool shell runs in its own PID namespace and cannot see the session's process. A Console started outside that sandbox is not affected; P6 checks a running Lead in the live Console |

## Open, for the Product Owner

**Before P1:** restart the Console on port 7480 at your terminal so it serves 3.10.0
(`systemctl --user restart nogg-console-nogging.service`, or `./scripts/nogg console service enable
--bind <address>` again, which restarts a running unit), then get a link with `./scripts/nogg
console login --bind <address> --port 7480`. Do not paste a link, code, token or address into this
report. P2 and P3 start a real Lead and use quota.

| # | Step | Result | Evidence |
| --- | --- | --- | --- |
| P1 | Desktop: open Settings, each sub-page and `#/agents`. Since the Cockpit release `#/agents` opens the Agents page, not Routing; Routing is `#/settings/routing` | open | Browser and version: <br> Sub-pages and sources look right (yes/no): |
| P2 | "Models per tier": request a throwaway effort change for tier `routine` and harness `claude` with "Start a Lead now". The dialog names `tier_overrides.routine.claude`, the exact value and the Lead cap; after confirming, the pending list shows the Bead and the Lead | open | Dialog lines seen: <br> Bead / Lead: |
| P3 | The Lead's pull request changes only that key in `.nogging/config.json` and its `models check` passes; then close or drop the request without merging, unless you want the change | open | PR: <br> Changed lines: <br> Closed or merged: |
| P4 | While P2's request is open, request another value for the same tier and harness: refused `settings_pending` naming the Bead. The form offers no Antigravity; at your terminal `./scripts/nogg ticket settings --tier routine --agent antigravity --effort high` is refused | open | Refusals seen: |
| P5 | `./scripts/nogg console service status` or `audit.jsonl`: a start and a result line for `ticket.settings`, no person, token, grant, cookie or link; `git status` in the canonical checkout shows `.nogging/config.json` unchanged by the Console | open | Lines seen: <br> Config unchanged (yes/no): |
| P6 | A running Lead's session page: the headline shows the live state; scroll the output up and wait 10 s (your place is kept); Pause and Resume; Refresh; times are local with their age, the date when not today and the full value on hover; after a `done` or `blocked` signal the headline and "Latest signal" (and "before the current state" once it runs again) | open | Session: <br> Each behaves (yes/no, which not): |
| P7 | `#/design` and every page (Cockpit, Agents, Board, Roadmap, Graph, a ticket, a session, each Settings sub-page, the login) in light and dark at 360 CSS pixels on the desktop: each control and state looks and behaves the same across pages, and keyboard focus is visible | open | Differences: |
| P8 | The same pages on the phone through the link from `nogg console login --bind <address>`: the Settings submenu is a stacked list, the session output pane scrolls on its own | open | Phone and browser: <br> Differences: |
| P9 | Clean up the throwaway request, its Bead, branch and Lead as you prefer | open | Cleaned up (what): |

## Deviations

- The Lead did not log in to any Console. Its shell is refused a login link (M5), and it did not
  write a login code or a grant by hand; every logged-in check is a P row. The rendered pages of A3
  are logged-out views: the shell, navigation, submenu, failed states, `#/design` and "Nothing
  here", not the Settings tables or a session's output.
- The scratch install stayed uncommitted: its own commit hook refused a commit touching
  `openspec/` outside a planning session. No check needs that commit.
- The host lacks the X libraries and fonts the headless browser loads. Those libraries were linked
  from a local package cache into the session's scratchpad, and the pages render in DejaVu Sans, not
  in a phone's fonts. The browser emulates 360 px; it is not a phone.
- The task line's `#/agents` step reflects the Settings design before the Cockpit release; P1 says
  where Routing is now.

## Discoveries filed during this run

| Bead ID | Blocking? | Summary |
| --- | --- | --- |
| SPEC-tf4q | no | The failed-read state reads differently per page after a refused read: Settings and the Cockpit sub-pages print "…`nogg console login`.. The Console tries again shortly." (double period), the Agents page leaves out the new-link sentence, the Board, Roadmap and Graph show the failure twice, and the session page says "The session has ended" and stops refreshing after a failed first read. |
| SPEC-tf4q | no | `console/test/contract.test.js` keeps an empty not-yet-moved list, which the design-system tasks meant to remove with its last entry. |

## Outcome

- **Overall:** open
- **Summary:** A packed install of 3.10.0 installs, reports and applies a project's model and effort
  overrides with their source, serves the Settings, session and design pages on loopback only, and
  refuses data, a login link and a settings request to a Lead. Its logged-out pages fit 360 px in
  both themes with a visible focus ring, though the failed-read wording differs between pages. On the
  host no settings request is open, the configuration did not change through the Console, and the
  audit names no person. Nothing here shows a settings request, its Lead and pull request, the
  refusals in the live Console, the session page following a running Lead, or the phone; P1 to P9 do,
  once the Product Owner restarts the Console service at 3.10.0.

## Sign-off

A signed report marks the Console settings and polish accepted on this host. This commit leaves the
line blank; the Product Owner fills it in a later commit, after P1 to P9.

Signed-off-by:
