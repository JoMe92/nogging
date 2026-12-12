# Session wake fixes — delivery host re-acceptance — 2026-12-12

Unsigned execution evidence for TASK-SWF-004 (`SPEC-7k6t`), change `session-wake-fixes`,
design Decision 8. It re-runs only the rows that failed in
`docs/acceptance/2026-10-31-session-wake.md`: the Codex usage limit (row 18), the Pi first
turn under load (finding 2) and a red check that a later run turned green on the same commit
(row 19). The runbook is the TASK-SWF-004 line in `openspec/changes/session-wake-fixes/tasks.md`,
not `docs/acceptance.md`.

**Overall: all three behaviours pass on the delivery host, with the limits listed under
*What was not shown*.** Each one was run twice on the same input: once on the code before its fix
and once on `develop` with the fix. The old code reproduced all three failures, the fixed code
did not. This report does not establish Product Owner acceptance.

## Run metadata

| Field | Value |
| --- | --- |
| Date | 2026-12-12, 14:09Z to 14:32Z |
| Host | `raspberrypi`, Raspberry Pi 5, 4 cores, Linux 6.18 aarch64, local time CET (UTC+1); all times below are UTC |
| Operator | Nogging-supervised Claude Lead `sf-lead-spec-7k6t-20261212t140806-26a9` (`trusted`, autonomous), for the Product Owner |
| Toolkit version | 3.10.1 (`package.json`) |
| Git commit | `develop` `b2508c46`, which holds the three fixes: `b719f270` (PR #361, SPEC-jqc9), `187fc29b` (PR #360, SPEC-jhjh), `a9730a4c` (PR #359, SPEC-ivl9) |
| Code before the fixes | `7814e7b2` for the Codex limit, `ed658663` for Pi and for the check rollup (each is the parent of the first fix commit, in scratch clones) |
| Host dispatcher | Running on its one-minute timer from the `develop` checkout (`dispatch.jsonl` last written during this run) |
| Backend | Real `gh` against `JoMe92/nogging`; a private tmux socket `swfreplay` and scratch clones for everything that starts a session; the host's tmux server, Dolt server and orchestrator untouched |
| Tools | Codex CLI 0.177.3, Pi 1.10.0 on Node v22.23.2, tmux 3.5a, gh 2.46.0 |

Evidence kept on the host: the Codex rollout `~/.codex/sessions/2026/10/31/rollout-2026-10-31T11-23-20-01a1917c-3b2a-7021-b38c-10cac1933388.jsonl`
(78 lines, the real rollout of the 2026-10-31 Codex probe, not committed because it holds the
whole session) and the scratch session records and event files of this run.

## Results

Result is `pass`, `partial`, `fail` or `skipped`. `skipped` means the behaviour was not seen
live, whatever the tests say.

| # | Row | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Codex limit read from the real rollout | pass | Below, *Codex limit* |
| 2 | Codex limit read from the pane when no rollout is found | pass | Below |
| 3 | Dispatcher waits, never nudges, resumes once after the reset | partial | Real fact, injected clock; the send itself is not shown. Below |
| 4 | Pi first turn under load reaches the event file | pass | Below, *Pi first turn* |
| 5 | The same turn on the old code loses every event | pass | Failure reproduced. Below |
| 6 | A superseded failure no longer counts | pass | Below, *Check rollup* |
| 7 | A newer failure still counts | skipped | Not run live; the committed fixtures and suites cover it |

## Codex limit

The limit cannot be forced, so the real record of the 2026-10-31 limit was replayed. The real
rollout has four turns that ended in `usage_limit_exceeded` (task_complete at 10:23:39, 10:24:08,
10:27:19 and 10:28:18) and three clean turns after the reset (11:53 to 11:56). The error
text names the reset as `12:51 PM`, which is 11:51Z on the host's clock. The two nudges of the
old run went out at 10:27:11 and 10:28:11. The replay used a scratch clone of `develop`, a
scratch `CODEX_HOME` holding the real rollout cut after the 10:28:18 turn, a copy of the real
session record of the probe (`sf-lead-spec-9ipj-…-6f9e`, thread `01a1917c-…`), and a tmux session
on the private socket whose pane shows the limit message.

The pane is a replay, not a capture: its three message rows are the rows 16 to 18 that the real
Codex pane drew at 10:23 (read from the session log's cursor-addressed output), followed by the
composer and the context line, on a 24-row window like the real one.

| Input | Old code (`7814e7b2`) | Fixed code (`develop`) |
| --- | --- | --- |
| Real rollout cut at 10:28:18, `session watch --once` | `idle` | `limit`, `until 2026-10-31T12:51:00+01:00`, the cleaned error as excerpt |
| Pane only (no rollout found) | not run | `limit`, `until` resolved against now, the next 12:51 |
| Full real rollout (three clean turns after the reset) | not run | `idle`, never `limit`: a new turn ends the limit |
| `session dispatch --dry-run --json`, rollout cut | state `idle`, no action | state `limit`, one `resume` (`limit-over`, key anchored on the error time 10:28:18.710Z), no nudge |
| `session dispatch --dry-run --json`, pane only | not run | state `limit`, no action: the reset is tomorrow |

The dispatcher's decision was then driven with the real fact (`state: limit`, `limit_at`
`2026-10-31T10:28:18.710Z`, `limit_until` `2026-10-31T12:51:00+01:00`, taken from the replay through
`_dispatch_fact`) and an injected clock, memory carried from pass to pass:

| Pass at (UTC) | Fixed code | Old code (state `idle`) |
| --- | --- | --- |
| 10:28:30 | no action | no action |
| 10:29:30 | no action | no action |
| 11:50:30 (before the reset) | no action | no action |
| 11:52:00 (after the reset) | one `resume`, reason `limit-over` | no action: no resume ever goes out |

The old column matches the 2026-10-31 finding that the limit lifted at 11:51 and no resume was
sent. The fixed code sent no nudge in the two passes where the old run did.

## Pi first turn

Each run launched a restricted autonomous Pi Lead through `session launch --agent pi --backend
tmux` from a scratch clone on the private socket, with the real `.pi/extensions/nogging-lifecycle.ts`
of that clone, and sent it one first message, `Reply with exactly the word ready and do nothing
else.`, by typing it into the pane.

| Run | Code | Load | `scripts/nogg` startup | Result |
| --- | --- | --- | --- | --- |
| A | `develop`, `EMIT_TIMEOUT_MS` 20000 | 16 busy loops at nice 5; 1-minute load average 7.8 rising to 15.2 | 0.8 to 1.4 s (timed `--version`, `session emit` and `completion-check` calls) | `turn_start` 14:14:55, `turn_end` 14:14:57, excerpt `ready`, both `pi-extension` |
| B | `develop`, 20000 | Pi's tree pinned to CPU 3 with 6 busy loops on CPU 3 | 3.9 s, which the old 3 s timeout would have killed | message typed 14:17:20, `turn_start` 14:17:23, `turn_end` 14:17:29, excerpt `ready`, both `pi-extension` |
| C | `ed658663`, `EMIT_TIMEOUT_MS` 3000 | the same pinning | 5.2 s | Pi answered `ready` in the pane, **no event file was ever created**: no `turn_start`, no `turn_end`, no `session_end` after `session stop` |

Run C is the 2026-10-31 failure reproduced: the turn ran, and `session watch` and the dispatcher
would have read it as `working` for good. Run B is the same load on the fixed code, and the events
landed even though the start of `scripts/nogg` took longer than the old bound.

Run A did not reproduce the 2.2 to 3.5 s startup measured on 2026-10-31, even at a load
average of 15, so only the pinned runs B and C show the timeout mattering. Two lines in
the event file of run A (14:15:54 and 14:15:55, source `claude-hook`) are this operator's own
timing probes of `session emit`, not Pi events.

## Check rollup

A throwaway branch `chore/swf-checks-probe` (one commit adding `.github/workflows/swf-probe.yml`)
and the draft pull request #591 against `develop`. The branch name is a free `chore/` topic, so
the `invariants` job did not fail on it. `_observe_checks` was called on the branch by the fixed
code and by the code before SWF-003 (`ed658663`), both against the live `gh` rollup.

1. **A job re-run replaces the entry.** The first probe failed on `run_attempt 1`. `gh run rerun
   --failed` made the same job pass, and GitHub then listed only the passing entry. Both versions
   of `_observe_checks` read `pending`, then agreed (fingerprint `cd1147416c1b7c45`). A re-run of
   a job therefore leaves no superseded failure in the rollup.
2. **A new run on the same commit keeps the old one.** The workflow was changed to fail unless
   the PR title contains `retry` (commit `60bdc55b`, amended and force-pushed on the throwaway
   branch). Opened, `probe` failed at 14:21:39. The title was edited and the PR closed and
   reopened, which started a second set of runs on the same commit, as on PR #350 and PR #355.
   The rollup then held 12 entries: `probe` FAILURE 14:21:39, FAILURE 14:26:11 (the first reopen,
   old title) and SUCCESS 14:26:17, plus CANCELLED, SUCCESS and SKIPPED runs of the other jobs.

| Observation | Fixed code | Code before SWF-003 |
| --- | --- | --- |
| 14:21 to 14:26, before the retry | `failing`, `failed ["probe"]` | `failing`, `failed ["probe"]` |
| 14:26:28, the retry's `probe` green, `checks` still running | `pending`, `failed []`, 4 entries | `failing`, `failed [checks, invariants, probe, probe]`, 12 entries |
| 14:31:13, every run complete | `passing`, `failed []`, 4 entries, fingerprint `87c6b79947fe09fa` | `failing`, `failed [checks, invariants, probe, probe]`, 12 entries |

The old code also counted the CANCELLED runs of `checks` and `invariants` that the reopen
superseded as failures. The fixed code reduced all 12 entries to the newest run of each of the
4 checks. The pull request was closed unmerged at 14:31:19 and its branch deleted; `gh pr list
--head chore/swf-checks-probe --state open` is empty and `git ls-remote` finds no branch. The
draft pull request ran the repository's real CI, which passed for `checks` and `invariants`.

## What was not shown

- **No real Codex limit on the host.** The limit was replayed from the real rollout and a
  reconstructed pane; a live limit cannot be forced. The host's `dispatch.jsonl` holds no
  `resume` action at all, so the host dispatcher has not yet resumed a real limit.
- **No real send.** `session dispatch --once` is refused in a supervised session, so the resume
  was shown as a dry-run action and as the output of the real decision function on the real fact
  with an injected clock. The `codex queue` delivery of that resume was not run.
- **The nudges of the old run were not replayed.** The fact built in the replay carries no pull
  request evidence, so the old code made no nudge there either; only its state (`idle`) and the
  missing resume are shown.
- **A resume that hits the limit again, and an unreadable reset time,** were not replayed: the
  real rollout holds no such record. The Python and shell suites cover both.
- **No stop-guard `guard_continue` in the Pi runs.** The scratch Lead had no gap, so the guard
  stayed silent; only `turn_start` and `turn_end` were shown. The never-exiting child and the
  drain bound of the extension are covered by `scripts/pi-lifecycle.test.sh` only.
- **The Pi runs used different models.** Run C started without `--tier`, because the code before
  SWF-002 has no Pi tier, so it ran on the runtime default (`claude-opus-5-5`, low); A and B ran
  on `gpt-6.1-terra`, low. The event path does not depend on the model.
- **A newer failure after a pass,** `_pr_state_for_branch` (merged-state checks) and a live
  `ci_stuck` or nudge from the host dispatcher were not run on the probe.
- **The 2.2 to 3.5 s startup of 2026-10-31 was not reproduced.** On this run the load needed a
  CPU pin to push `scripts/nogg` past the old 3 s bound.

## Deviations

- The three scenarios ran in scratch clones of `develop` and of the code before each fix, with a
  private tmux socket (`swfreplay`), not through the host's dispatcher and sessions. Nothing was
  started on the shared tmux server; the orchestrator was not touched.
- The replayed pane puts its content in the last 15 rows of a 24-row window. A first attempt on
  a 30-row window put the message above the 15 rows `classify` reads and read `unknown`; the real
  Codex pane fills the window, so the geometry was corrected, not the code.
- The real Codex pane prints the typographic apostrophe (`You’ve`), the same as the rollout. The
  committed pane fixture and the design text assume a straight one; the pattern accepts both.
- The first probe workflow keyed on `run_attempt`; it was replaced by a title-keyed one when the
  first showed that a re-run replaces its entry (point 1 above). Both commits were on the
  throwaway branch only.
- Burst load: 16 busy loops for about 90 s and 6 pinned loops for about 100 s per run, each
  stopped by its own `timeout`. No other host session was stopped or restarted.

## Sign-off

A signed report is what marks this run accepted. This line stays blank in the commit that
adds the report; a person fills it in a later commit.

Signed-off-by:
