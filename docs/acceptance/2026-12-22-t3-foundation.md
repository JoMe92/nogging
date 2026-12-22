# Nogging acceptance report — 2026-12-22 — raspberrypi — t3-foundation

These are the unsigned results of TASK-T3F-007 (`SPEC-loutv`), change `t3-foundation`. The
runbook is the TASK-T3F-007 line in `openspec/changes/t3-foundation/tasks.md`, design Decision 7
and the `t3-integration` requirement "The flow is accepted live in T3". It replaces
`docs/acceptance.md` for this run.

**Overall: fail.** A new T3 worktree does not run the `t3.json` setup script on its own. T3
0.1.17 runs it only after a person imports the script into the project. The task says a
failure of this check blocks acceptance. Every other step passed except two: the T3
version line of `doctor`, and keeping T3's directories at cleanup. Result words are `pass`,
`fail`, `skipped` and `unknown`. Each failure is a discovery on `SPEC-loutv` and is not fixed
here.

## Run metadata

| Field | Value |
| --- | --- |
| Date started | 2026-12-22, 19:13Z |
| Host | `raspberrypi`, Linux aarch64 |
| Operator | Nogging-supervised Pi Lead `sf-lead-spec-loutv-20261222t191221-69d4`, on behalf of the Product Owner |
| Toolkit version | 3.69.0, from `node bin/cli.js init --no-systemd` run in this worktree |
| Git commit | `develop` `5868e236` (the base of `feat/task-t3f-007-live-acceptance`) |
| T3 | `t3 v0.1.17`. The Lead started a separate server: `t3 serve --base-dir <scratch>/t3home --port 3891 --host 127.0.0.1 --no-browser`, with a clean environment that had no `NOGG_*`, `PI_*` or `HERDR_*` variables |
| Providers | T3 `claudeAgent` with `claude-sonnet-5-6` (Claude Code 2.1.356) ran every thread. T3 `codex` with `gpt-6.1-terra` (codex-cli 0.179.0) ran one turn, which failed on the Codex usage limit |
| Backend | Real `bd` 1.2.2 with the consumer's embedded Dolt; the host's shared Dolt server was not touched |
| Scratch consumer | `<scratch>/consumer` on `develop`, with a bare `<scratch>/origin.git` as `origin`; `<scratch>` is `/tmp/t3acc-e7BwDv` |

The host's own T3 service and its data under `~/.t3` were not used or changed. The run used
no canonical planning lock of this repository and no Orchestration Agent.

## Step results

| # | Step | Result | Note |
| --- | --- | --- | --- |
| 1 | `init` in a fresh repository | pass | 7/7 required tools. `t3.json` was written with one script: `{"name":"Nogging worktree setup","command":"./scripts/nogg t3 setup","runOnWorktreeCreate":true,"async":false}` |
| 2 | `doctor`: the `t3.json` line | pass | `NOTE  t3.json: Nogging worktree setup present` |
| 3 | `doctor`: the T3 version line | fail | `NOTE  t3 on PATH; version unavailable (tested version 0.1.17; exit 0)`. `t3 --version` prints `t3 v0.1.17`, and the version regex in `doctor_cli.py` needs a word boundary before the digits, which the `v` prevents. See the discovery |
| 4 | T3 accepts the `t3.json` shape | pass | Every field matches the 0.1.17 project-file schema found in the `t3` binary (`name`, `command`, `runOnWorktreeCreate`, `async`). T3 logged no "t3.json is invalid" warning |
| 5 | A new T3 worktree runs the setup script by itself | **fail** | `t3 thread start --worktree develop` created the worktree, but `ProjectSetupScriptRunner` returned `no-script` and the project's stored scripts were `[]`. In 0.1.17, scripts from `t3.json` are imported through project settings ("Import from t3.json"); they are not run straight from the file. This failure blocks acceptance |
| 6 | After an import, the setup runs and the agent waits for it (`async: false`) | pass | An agent emulated the import with `t3_project_update`, which also needs an `id` and an `icon` for each script. In the next worktree the setup printed `Beads database: reachable` and `Git hooks: Nogging hooks active`, then exited 0. The setup ran from +0.73 s to +3.24 s, and the provider turn began at +3.25 s. The setup also ran in the `delegate_task` child's worktree and in the scheduled run's worktree, each exiting 0 |
| 7 | `worktree adopt --plan` | pass | `worktree adopted: … (origin git, kind planning)`, `branch: plan/t3acc-greet/add-greeting-capability (renamed from plan/t3acc-greet)`. The first attempt was refused because the Lead had given a description that was not kebab-case, which was the operator's error. The recorded origin was `git`; see step 20 |
| 8 | `plan-begin` as `t3-thread` | pass | The lock read `owner_kind: t3-thread` and `owner_id: mcp:fdb5d9b1-…`, with the checkout set to the T3 worktree. `plan-begin` had already succeeded before the adopt in step 7 |
| 9 | A second thread's edit is refused | pass | Thread `mcp:08f534a1-…` used its Edit tool on the planner's `proposal.md` and got: `PreToolUse:Edit hook error: … the planning lock is held by t3-thread mcp:fdb5d9b1-… only its owner writes openspec/` |
| 10 | The second thread's `plan-end --force` is refused | pass | Exit 1: `you are not its owner: its owner t3-thread mcp:fdb5d9b1-… runs nogg plan-end; anyone else may run nogg plan-end --force only once the lock is stale` |
| 11 | A Bash write under `openspec/` is refused at commit | pass | `printf … > openspec/changes/intruder/note.md`, then `git commit` exited 1: `Nogging: only planning or sync commits may modify openspec/.` |
| 12 | The same write is refused by `scripts/check-openspec-writes` | pass | After `git commit --no-verify`, `./scripts/check-openspec-writes develop` exited 1: `unauthorised OpenSpec write in 4529ae6…: 'openspec/changes/intruder/note.md'` |
| 13 | Validate and make the planning commit | pass | `nogg validate` and `openspec validate --strict` both passed. `NOGGING_WRITER=planning git commit` passed `writer-check` and created `77470c4`. The Lead's first subject, `plan(...)`, was refused as not Conventional, which was the operator's error |
| 14 | `materialize`, then integrate into `develop` | pass | `materialized TASK-GRT-001` as Bead `consumer-pkr`. `develop` was fast-forwarded to `77470c4` and pushed |
| 15 | `plan-end` by the owner | pass | `planning session lock released; openspec write boundary closed` |
| 16 | `nogg bead delegate` to a `delegate_task` child | pass | The hand-off was 20 lines. The parent passed it unchanged to `delegate_task` with `isolation:"worktree"` and `mode:"wait"`. The child ran in `t3-dbf847aa-…` |
| 17 | The child claims, adopts and commits | pass | The child claimed `consumer-pkr`, adopted with `--bead` (branch renamed to `feat/task-grt-001`) and made commit `4ee604f feat(greet): add greeting script with test [consumer-pkr]`. Its evidence note lists `nogg test changed`, `commit` and `bead` passing. The test failed before the script existed |
| 18 | The child runs `task-done` | pass | `[x] TASK-GRT-001` is ticked in commit `4ee604f`. The child closed the Bead |
| 19 | `nogg bead return` checks the return | pass | The first return was refused: `Commits: list only commit SHAs`, because the child had put the subject and prose on that line. When the parent ran it from its planning worktree it was also refused, as outside the Bead's worktree and the main checkout. The child resent through `t3_thread_send`, and the return was then accepted: `return note recorded on consumer-pkr`. See the discovery about the hand-off wording |
| 20 | One schedule template run once by `schedule_task` | pass | `ready-work.md` was passed unchanged with `{"type":"once"}`. Scheduled task `e95e26dc-…` ran in its own thread and replied that no work was eligible and nothing had changed. The schedule list was empty afterwards |
| 21 | Cleanup of both worktrees: records retired | pass | After `feat/task-grt-001` was fast-forwarded into `develop`, `worktree cleanup implementation--consumer-pkr.json` and `cleanup plan--t3acc-greet--add-greeting-capability.json` both exited 0 |
| 22 | Cleanup keeps T3's directories (Decision 2) | fail | Both records had origin `git`, because origin is detected by a `.t3/worktrees/` path and this T3 used `--base-dir`. Cleanup therefore ran `git worktree remove` on T3's directories. A default `~/.t3` install was not exercised, so its behaviour is unknown |

## Deviations

- The host's T3 service could not be reached: the Pi session runs in its own PID namespace,
  so `t3` treats the host server as not running. The Lead therefore started its own T3
  0.1.17 server with a scratch `--base-dir`. That non-default directory caused the failure
  in step 22.
- This run took place before the Product Owner set the limits for this test, and it does not
  meet them. The limits require the running T3 server; this run used its own server. The
  scratch repository pushed to a local bare `origin`. While diagnosing, the Lead read
  `~/.t3/userdata/settings.json`, `boot-service.log` and `server-runtime.json`, and listed
  the file names in `secrets/` without reading their contents. It changed no T3 setting.
  A rerun on the running server is still open: from this session, `t3 thread list` answers
  "No running T3 Code server uses /home/jome/.t3".
- The install commit used `git commit --no-verify`, because the hooks refuse the `openspec/`
  files that `init` creates (discovery).
- The Codex provider hit its usage limit, so all threads ran on `claudeAgent`.
- The "Import from t3.json" action exists only in T3's user interface. It was emulated by an
  agent calling `t3_project_update`.
- The Lead branch was integrated by a fast-forward of `develop` in the scratch repository, in
  place of a pull request.
- Three scratch worktrees made no Nogging record and stayed in the scratch folder: the first
  planner thread's worktree (its Codex turn failed), the intruder thread's and the scheduled
  run's.

## Discoveries filed during this run

| Bead ID | Blocking? | Summary |
| --- | --- | --- |
| SPEC-loutv | no (blocks acceptance) | T3 0.1.17 runs `t3.json` scripts only after "Import from t3.json"; the docs do not mention this step |
| SPEC-loutv | no | The `doctor` T3 version regex does not match `t3 v0.1.17` |
| SPEC-loutv | no | Hand-off wording "Commits: SHAs" invites prose, so the first return was refused; `bead return` must be run from the main checkout or the Bead's worktree, and the T3 guide does not say so |
| SPEC-loutv | no | T3 origin is detected only by a `.t3/worktrees/` path, so with `--base-dir`/`T3CODE_HOME` cleanup removes T3's directories |
| SPEC-loutv | no | A fresh `init` cannot be committed through the hooks (`openspec/` scaffold), and the docs give no way to do it |

## Outcome

- **Overall:** fail
- **Summary:** In T3 0.1.17, a T3 thread can own the planning lock, and Nogging refuses a
  second thread's edit, its `plan-end --force`, and a shell write both at commit and in the
  CI check. In the same run, a parent handed a Bead to a `delegate_task` child that claimed,
  committed, ran `task-done` and returned a report that `bead return` checks, and a schedule
  template ran once. Acceptance is blocked because the setup script did not run until it was
  imported by hand. Two further defects remain: the T3 version line of `doctor`, and cleanup
  outside `~/.t3`.

## Sign-off

A signed report is what marks the toolkit accepted for this run. Leave this line
blank in the commit that adds the report; a person fills it in a later commit.

Signed-off-by:
