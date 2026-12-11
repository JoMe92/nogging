# Nogging Console Cockpit — packed install and live acceptance — 2026-12-11

Unsigned execution evidence for TASK-CKP-008 (`SPEC-6aie`), change `console-observability`, from the
template in `docs/acceptance-report-template.md`.

**Overall: open. Product Owner acceptance is not established yet.** A supervised Lead ran the
mechanical `[M]` steps and the agent-run `[A]` steps against a packed install of current `develop`
(v3.10.0) in a throwaway scratch repository. The `[M]` steps found that **the v3.10.0 package
cannot serve the Cockpit**: eleven Python modules were missing from it. This branch fixes that, and
the `[A]` steps then ran on this branch's package. The Lead did not start, stop or restart the
running Console (port 7480), bound no address except `127.0.0.1` with port 0 in the scratch
repository, enabled no service, created no login code for the host's Console and wrote nothing in
the canonical checkout. Every step that needs the Product Owner in a browser or on the phone is an
**open** `[PO]` row with empty evidence fields. No result is claimed for an open row, and automated
tests do not count as live results.

## Run metadata

| Field | Value |
| --- | --- |
| Date started | 2026-12-11, about 22:38Z |
| Host | `raspberrypi`, Linux aarch64 |
| Operator (Lead part) | Nogging-supervised Claude Lead `sf-lead-spec-6aie-20261211t223454-bf69` |
| Operator (live part) | _Product Owner: fill in_ |
| Toolkit version | 3.10.0 (`package.json`, `nogg api version` of the packed install) |
| Git commit | `develop` `f37800d` (v3.10.0) for M1 and M2; branch `chore/ckp-008-acceptance` at `f2a87f6` for M3 onwards |
| Runbook | TASK-CKP-008 in `openspec/changes/console-observability/tasks.md`; not `docs/acceptance.md` |
| Install path exercised | `npm pack`, then `node <package>/bin/cli.js init --no-beads --no-systemd` from the extracted package into a new `git init` scratch repository |
| Packages | `nogg-3.10.0.tgz` from `develop` `f37800d`: sha256 `3dbedb9c79a93ef9a6b4616a755095d4e7f0e4c6d854434d5611fc79bc21552d`; from this branch with the fix: sha256 `8c0a0d38b1d58136eb074404b22a43084cea54dfd9b2d89bc20fed56a0378121` |
| Node.js / Python | v22.23.2 / 3.13.5 |
| Backend | `[M]`: stub `bd`, `gh`, `pi`, `agy`, `curl` and a `git` that refuses a fetch. `[A]`: the packed copy read the canonical checkout read-only (`NOGGING_ROOT`), real `bd` and `gh` behind logging shims |

## Mechanical, run by the Lead `[M]`

| # | Tag | Step | Result | Evidence |
| --- | --- | --- | --- | --- |
| M1 | [M] | Pack and install current `develop` (v3.10.0) | pass | `npm pack` of `f37800d`, `init` into a new scratch repository exits 0; `nogg api version` answers `nogging_version` `3.10.0` |
| M2 | [M] | Each Cockpit verb in the v3.10.0 packed install | **fail** | `nogg api attention`, `health`, `usage`, `delivery`, `discoveries`, `release` and `roadmap` (and `graph`) each exit 1 with `source_error` "No module named 'console_api_attention'" (and so on): `bin/lib/manifest.js` and `package.json` `files` left out eleven `scripts/lib/` modules. A checkout is not affected. Fixed on this branch, commit `238732a` |
| M3 | [M] | The same verbs from this branch's package | pass | Each verb exits 0 with one document. `bd` was called only as `--readonly --sandbox list`/`ready` with Dolt auto-start off; no `pi`, `agy` or `curl` call, no fetch; no file of the install changed |
| M4 | [M] | Package check refuses a missing imported module | pass | `scripts/package-manifest.test.sh` with the new check failed on `develop`'s manifest, naming the missing modules and their importers (`scripts/nogg`, `console_api_tickets.py`, `console_api_release.py`, …), and passes with the fix |
| M5 | [M] | The one packed Console path in `scripts/cli.test.sh` | pass | 79.7 s. New cases (commit `c782daa`): the installed Console serves every script and stylesheet its shell names, its router opens `#/`, `#/cockpit` and each sub-page and finds `#/cockpit/unknown` not found, and `/api/v1/{attention,health,usage,delivery,discoveries,release,roadmap}` answer `401` without a cookie; each of the seven verbs answers within the packed schema; every `bd` call read-only; no probe, no fetch; the install unchanged |
| M6 | [M] | Console, API and docs suites | pass | `scripts/test --only`: `scripts/console.test.sh` 9.9 s, `scripts/console-api.test.sh` 38.7 s, `scripts/docs-site.test.sh` 0.4 s |
| M7 | [M] | Docs complete | pass | `docs/console.md` has no empty heading and its path from install to phone now starts at the Cockpit; `docs/console-api.md` has a section per verb; README, docs index, guides page and site descriptions link the Cockpit (commit `f2a87f6`); `CHANGELOG.md` `[Unreleased]` has the fix line |

## Agent-run on the host, read-only `[A]`

A1 to A6 ran this branch's packed `scripts/nogg api <verb>` from the scratch repository with
`NOGGING_ROOT` set to the canonical checkout, stdin closed, and `bd`, `gh`, `pi`, `agy`, `curl` and
`git` behind logging shims. The host commands they are compared with ran within the same two
minutes (about 22:48Z to 22:50Z).

| # | Tag | Check | Result | Evidence |
| --- | --- | --- | --- | --- |
| A1 | [A] | "Needs you" against `bd list --status blocked`, `nogg discoveries` and the ticket stages | pass, with notes | 10 items, 6 act and 4 watch. 3 `discovery-blocking` = the 3 Beads `bd list --status blocked` shows (SPEC-22a8, SPEC-8prb, SPEC-jlj1, all with the `discovery` label); 0 `bead-blocked`; no ticket item, as `nogg api tickets` has 16 human tickets at `none` and 23 at `done`; 4 `acceptance-unsigned` = the four unsigned reports of active changes; no `develop-diverged` (3 ahead, 0 behind). Notes: `nogg discoveries` says 2 blocking, because SPEC-8prb is acknowledged and Decision 8 leaves it out while Decision 3 does not; 3 `session-blocked` items are ended sessions whose Beads later finished (see Discoveries). `ci` said `not_read` in this one-shot read, as specified: the Console reads `delivery` first |
| A2 | [A] | Health panel against `nogg loop list`, `nogg pause --status`, `nogg test report` and `git rev-list --left-right --count develop...origin/develop` | pass | Host: load 2.40/2.44/1.65 on 4 cores, 31.9 % memory. Loops: 2, 1 active, 1 paused, next `console-progress` at 23:00Z = `loop list`. Pause: none = `pause --status`. Develop: 3 ahead, 0 behind = `rev-list` `3 0`, fetched at 22:34:42Z = `FETCH_HEAD`'s time. Tests: 2 slots, one held, queue 0, no nightly record. Sessions: orchestrator 1 running, planning 1 idle and 7 ended, execution 3 running and 56 ended, equal to `nogg api sessions` group for group; `nogg session list` from the Lead's sandboxed shell says "no managed sessions", so the comparison with it is P5 |
| A3 | [A] | Usage against `nogg usage --agent <a>` and no probe | pass, with notes | Claude 42 % / 59 %, resets 02:10Z / 11:00Z; Codex 49 % / 8 %, resets 01:11Z / 2026-12-18: both equal `nogg usage --agent claude/codex --json`. Pi and Antigravity: "stale", no share, from the snapshots of 2026-11-18 and 2026-10-31; `nogg usage --agent pi/antigravity` with `PI_NOGG_USAGE_PROBE=0` / `AGY_NOGG_USAGE_PROBE=0` reports the same snapshots as unknown. No `pi`, `agy` or `curl` call in the shim log. Tokens: 0 today and 7 days = `nogg token-usage report` (no rows; 943 batches spooled, see Discoveries) |
| A4 | [A] | Delivery against `gh pr list --base develop` | pass | Open: 0 = 0. Recently merged: #539, #538, #516, #535, #537, #536, #534, #531, #532, #530, the last 10 by merge time (`gh pr list --state merged` orders by creation and shows #533 instead of #516, merged at 21:28Z). CI on develop: passing, `f37800d`, 22:30:49Z = `gh run list`. Tests 7 days: changed 92, commit 242, bead 118 runs = `nogg test report`. Sync 3 / 0 |
| A5 | [A] | Release against `CHANGELOG.md`, the tags, `docs/acceptance/` and `nogg doctor` | pass | Tag `v3.10.0`, 1 non-merge commit since (`99a764e`, other); `[Unreleased]` empty, 0 entries; ready to archive `console-board-actions`, `console-tickets`, `test-slimming` = `nogg doctor`'s three "change ready to archive" notes; 20 active changes, 4 unsigned reports, 16 without one, 0 signed = the files |
| A6 | [A] | Roadmap "Ready now" against `bd ready` | pass | 11 ready in 7 changes (pi-harness-parity 3, impact-benchmark 2, configurable-agent-routing 2, agent-work-context 1, pi-extensions-glm-usage 1, session-wake-fixes 1, harden-session-supervision 1) = the change-labelled Beads of `bd ready` (its other 9 have no change). Flow: 102 closed in 7 days, oldest in progress SPEC-mbht at 1355 h |
| A7 | [A] | `gh` at most once per minute while two browsers are open | pass | Scratch Console of this branch's package on `127.0.0.1` port 0, stub `gh` logging each call. Two logged-in clients read `delivery`, `attention`, `release` and `health` every 5 s for 150 s (240 reads, all `200`): two `gh pr list` and two `gh run list` calls, 119 s apart. Attention then listed the stub's failing pull request as `ci-failing` from the cache |
| A8 | [A] | No Cockpit route changes state | pass | Same scratch Console: `POST`, `PUT`, `PATCH` and `DELETE` with a login, same origin and a CSRF token on each of the seven Cockpit routes: 28 × `405`. The stub `bd` saw only read-only calls. The visual check of the pages is P4 |
| A9 | [A] | The running Console serves v3.10.0 | **no** | The Console listening on the recorded service address, port 7480, serves an older shell: its router lists only Today and Discoveries, and its page loads no Usage, Release, Graph or health module. The canonical checkout's files are v3.10.0's. The Lead did not restart it. `nogg console service status` says `nogg-console-nogging.service: not-found` with the address recorded |
| A10 | [A] | Pages at 360 CSS pixels in light and dark, headless | skipped | `chrome-headless-shell` on the host cannot start: `libatk-1.0.so.0` is missing. P2 covers it on the phone |

## Open, for the Product Owner `[PO]`

**Before P1:** merge this branch's pull request (the fix makes an `npx` install serve the Cockpit; a
checkout already has the modules), and restart the Console you keep (A9) so that it serves
v3.10.0: a second `./scripts/nogg console service enable --bind <address>` restarts the service
(`docs/console.md`, Service), and a `nogg console` you run by hand is stopped and started again. Your canonical checkout's local `develop` is 3 commits ahead of
`origin/develop` (`99a764e` and two merges); the Cockpit reports that as 3 ahead, 0 behind. Run every
command from your own login shell, never from an agent pane. Do not paste a login link, code, token
or address value into this report.

| # | Tag | Step | Result | Evidence |
| --- | --- | --- | --- | --- |
| P1 | [PO] | Desktop, light and dark: open `#/` and each Cockpit sub-page (Today, Delivery, Discoveries, Usage, Release) and the Roadmap; compare what you see with A1 to A6, read again at that moment | open | Browser and version: <br> Differences from the commands: |
| P2 | [PO] | Phone at 360 CSS pixels, light and dark: the same pages; the submenu is a stacked list, nothing scrolls sideways, every level is said in words | open | Phone and browser: <br> Pages that do not fit: |
| P3 | [PO] | Desktop and phone both open on Delivery for at least 3 minutes: `stat -c %y ~/.cache/nogging/console-pr/*/delivery.json` changes at most once a minute | open | Times seen: |
| P4 | [PO] | No page has a control that changes state: only the navigation, the submenu, the theme switch and the Discoveries filters | open | Controls seen besides those: |
| P5 | [PO] | The Sessions line of the health panel against `./scripts/nogg session list` at your terminal | open | Counts on the page / in the list: |
| P6 | [PO] | Decide the open points in Discoveries below (ended blocked sessions, the two blocking counts, tokens with a spool, the 2-minute delivery refresh) | open | Decision or planning ticket: |

## Deviations

- M2 failed on the v3.10.0 package. The fix (`238732a`) ships the eleven modules and adds a package
  check; M3 onwards ran on this branch's package. The released v3.10.0 tarball stays broken for
  `npx` installs until a release carries the fix.
- A1 to A6 read the canonical checkout through this branch's packed copy (`NOGGING_ROOT`) rather
  than through a Console, because the running Console serves an older shell (A9) and the Lead must
  not restart it or create a login code for it. These reads wrote only the Console's own delivery
  cache file under `~/.cache/nogging/console-pr/`, which a Console's Delivery page writes too.
  Every usage read rewrites two files of the token store's Dolt database with identical bytes (see
  Discoveries).
- A3 compared Pi and Antigravity with `nogg usage` with the probe switched off, so no Z.ai request
  and no `agy` process ran; the plain command would probe and so would differ from the Console.
- A7 and A8 used a scratch Console on `127.0.0.1` port 0 with stub data, not the live Console.
- A10 was skipped: no usable headless browser on the host.

## Discoveries filed during this run

| Bead ID | Blocking? | Summary |
| --- | --- | --- |
| SPEC-6aie | no | The v3.10.0 package left out eleven `scripts/lib/` modules (the Cockpit's six, `console_api_graph`, `console_roadmap_plan`, `console_ticket_board`, `console_ticket_review`, `console_ticket_settings`), so an `npx` install answers `source_error` for every Cockpit verb, `roadmap` and `graph`, and the Board's `nogg ticket` verbs cannot load. Fixed on this branch; a patch release is suggested. |
| SPEC-6aie | no | "Needs you" keeps `session-blocked` act-now items for ended sessions whose Bead later finished (three on 2026-12-11), since an ended session's fact never changes. |
| SPEC-6aie | no | Today counts 3 blocking discoveries, Discoveries and `nogg discoveries` count 2: Today includes the acknowledged SPEC-8prb. |
| SPEC-6aie | no | Usage shows 0 tokens while 943 token batches are spooled and not yet in the store; nothing says the total is incomplete. |
| SPEC-6aie | no | The delivery refresher and the `gh` cache are both 60 s, so `gh` runs about every 120 s and Delivery can be 2 minutes old. |
| SPEC-6aie | no | Each `nogg api usage` read rewrites the token store's Dolt `journal.idx` and `manifest` with the same bytes; with the 60 s refresher that is once a minute. |

## Outcome

- **Overall:** open
- **Summary:** The packed install of v3.10.0 cannot serve the Cockpit: its seven read verbs fail
  for lack of eleven modules. With this branch's fix a packed install answers each verb within its
  schema, serves every Cockpit page and refuses its data without a login. Read against the host,
  "Needs you", the health panel, Usage, Delivery, Release and the Roadmap's "Ready now" agree with
  `bd`, `nogg discoveries`, `nogg loop list`, `nogg pause --status`, `nogg test report`, `git
  rev-list`, `nogg usage`, `gh` and `nogg doctor`, with the differences explained above. Two clients
  cause at most one `gh` call per minute, no provider is probed, and no Cockpit route accepts a
  write. Nothing here shows the pages on a screen, on a phone, in light or dark: P1 to P6 do, once
  the Product Owner runs them on a Console that serves v3.10.0.

## Sign-off

A signed report marks the Console Cockpit accepted on this host. This commit leaves the line blank;
the Product Owner fills it in a later commit, after P1 to P6.

Signed-off-by:
