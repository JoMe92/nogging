# Dual runtime orchestrator — live host acceptance — 2026-12-12

Unsigned execution evidence for TASK-DRO-008 (`SPEC-odex`), change `dual-runtime-orchestrator`,
design Decision 8, under the live constraints of design Decision 1. The runbook is the
TASK-DRO-008 line in `openspec/changes/dual-runtime-orchestrator/tasks.md`.

**Overall: incomplete, blocked.** No agent was started. The run had two prerequisites, and
neither held. The operator had not trusted any scratch root exactly, and the session running the
acceptance could not reach the host's tmux server or its systemd user manager. The checks that
need no agent were run, and they pass. Every agent step is marked `pending` with the operator
action it waits for. This report does not establish Product Owner acceptance.

Results are `pass`, `fail`, `skipped`, `unknown`, or `pending`. `pending` means skipped because the
step waits for the named operator action.

## Run metadata

| Field | Value |
| --- | --- |
| Date | 2026-12-12, from 18:15Z |
| Host | `raspberrypi`, Raspberry Pi 5, Linux 6.18 aarch64 |
| Operator | Nogging-supervised Claude Lead `sf-lead-spec-odex-20261212t181455-9d97` (autonomous), for the Product Owner |
| Toolkit version | 3.10.1 (`package.json`) |
| Git commit | `develop` `40f9ce0e` (PR #624), which holds TASK-DRO-002 to 007 |
| Tools | Claude Code 2.1.346, Codex CLI 0.177.3, Happier 0.2.16, tmux 3.5a |
| Scratch fixture | `/tmp/dro008-5KAjO0/consumer`, a clone of `develop`, with evidence in `/tmp/dro008-5KAjO0/ev` (kept on the host, not committed) |
| Backend | Read-only `orchestrator status` and two refused `orchestrator start` calls in the fixture. Nothing reached the host's tmux server, the Dolt server or the canonical orchestrator. |

## Checks that need no agent

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| M1 | The session can reach the host | fail | `orchestrator status` reports `tmux server: sandboxed`. This session runs in PID namespace `pid:[4026532845]`, with `claude` as PID 1. The retest captured its processes in the host namespace `pid:[4026531836]`. `tmux ls` finds no server at `/tmp/tmux-1000/default`. `systemctl --user` fails with `Failed to connect to user scope bus`. Decision 8 requires the real tmux birth in the host namespace, so no agent step can run from this session. |
| M2 | Exact trust for the scratch root | fail (prerequisite missing) | Claude: `~/.claude.json has no entry for` the fixture (`missing`). Codex: `~/.codex/config.toml trusts only the parent directory /tmp` (`ancestor-only`). Decision 1 does not count a trusted ancestor as trust. |
| M3 | Codex/native start on the unprepared root | pass | `orchestrator start --agent codex --control native` exited 1 with `refusing the codex/native orchestrator; nothing was changed` and the operator remedy. Afterwards there was no `.nogging/state/orchestrator.json`, no tmux session for the fixture, and no fixture process in this namespace. |
| M4 | Codex/happier start on the unprepared root | pass | The same refusal, for `codex/happier`. It comes before the Happier preflight, so Happier was not asked to create trust. |
| M5 | Claude/native preflight on the unprepared root | pass, as designed | `status --json` shows the default Claude/native selection with trust `missing` and `prerequisites.met: true`. Decision 2 keeps Claude's rule: only an exact entry that is not accepted refuses. `start --agent claude` was **not** run. It would launch Claude into a trust dialog, and Decision 1 forbids accepting one. The operator has to trust the Claude root too. |
| M6 | Other prerequisites | pass | `claude`, `codex` and `happier` are on PATH. Codex has a file-stored sign-in. Happier has an access key for its active server. Only presence was checked; no credential value was read. |
| M7 | Global configuration unchanged | pass | SHA-256 hashes of `~/.codex/config.toml`, `~/.codex/hooks.json`, `~/.codex/rules/default.rules`, `~/.happier/settings.json` and `~/.claude.json` matched before and after the checks. `~/.claude.json` is not a stable baseline, because Claude Code rewrites it itself. |
| M8 | Unrelated sessions | pass | The canonical `nogg-orchestrator-nogging` (Claude, FULL-ACCESS, running since 2026-12-08, lock held by pid 1497856) was only read through `orchestrator status`. No session was stopped, sent to or restarted. |
| M9 | Runtime version against the gate | unknown | The gate's evidence (TASK-DRO-001, retest `08f86c5`) is for Codex 0.163.0. 0.177.3 is installed now. Its actual turn context (policy, approval, model, effort) and its retained sentinel denial have not been observed. A live run must record them again. |

## Selection matrix

Every agent step below is `pending` on operator actions P1 and P2 (next section). Claude/native
step 2 also waits for P3, and every step 5 also waits for P4.

| # | Step | Claude/native | Codex/native | Codex/happier |
| --- | --- | --- | --- | --- |
| 1 | Cold start and persona | pending | pending | pending |
| 2 | Benign remote request and verified reply | pending (P3) | pending | pending (receipt alone is insufficient) |
| 3 | Exact resume after process loss | pending | pending | pending: refusal check (nothing spawned, checkpoint kept, no message to the inactive remote session) |
| 4 | Exact resume after a service restart | pending | pending | pending: refusal check |
| 5 | Reboot-equivalent recovery | pending (P4) | pending (P4) | pending: refusal check (P4) |
| 6 | Supervisor-only adoption | pending | pending | pending |
| 7 | Stop from a linked checkout | pending | pending | pending |
| 8 | Repeated stop | pending | pending | pending |
| 9 | Stop, switch and switch back | pending | pending | pending: switch back checks the refusal |
| 10 | Refused second start | pending | pending | pending |
| 11 | Unrelated sessions survive | pending | pending | pending |
| 12 | At most one agent at every stage | pending | pending | pending |
| 13 | No remotely operable owned process after stop | pending | pending | pending (process and remote evidence both required) |
| — | Exact Happier resume | n/a | n/a | **deferred to TASK-DRO-009, not pass** |

## Pending operator actions

- **P1 — run from the host namespace (Product Owner decision).** The acceptance needs a session
  that can reach the host's tmux server and the systemd user manager. That could be the operator's
  own shell, or a session the Product Owner chooses that is not sandboxed like this Lead. A
  sandboxed Lead cannot do this by retrying.
- **P2 — exact trust and baselines (Product Owner login).** For one disposable scratch root:
  run `claude` there once and accept the trust prompt; run `codex` there and trust the folder and
  its hooks, then exit. Then capture the post-setup hashes. Nogging and Happier never do either
  step.
- **P3 — Claude Remote Control round trip (Product Owner login).** The benign remote request for
  Claude/native goes through Remote Control from the Product Owner's own claude.ai account. An
  API round trip does not show the phone UI. That is true for Happier as well.
- **P4 — reboot (Product Owner decision).** The supervisor can run a systemd reboot-equivalent
  (restart the user manager's unit after process loss), but that does not prove an actual host
  reboot. Whether to reboot the delivery host is the Product Owner's decision. Rebooting would
  also restart the running fleet.
- **P5 — quota admission.** Admit each live start against the remaining Claude and Codex quota,
  as the retest did, with a bounded watchdog.

## Findings recorded on SPEC-odex

- Blocking: neither prerequisite held (rows M1 and M2). The Bead is blocked until P1 and P2 are
  met.
- Non-blocking: the installed Codex (0.177.3) is newer than the version the gate verified
  (row M9).

## Sign-off

A signed report is what marks this run accepted. This line stays blank in the commit that
adds the report; a person fills it in a later commit.

Signed-off-by:
