# Nogging acceptance report — 2026-12-22 — raspberrypi — t3-foundation (rerun)

These are the unsigned results of the rerun of TASK-T3F-007 (`SPEC-loutv`), change
`t3-foundation`, after the fixes of TASK-T3F-008 to TASK-T3F-011. The runbook is the
TASK-T3F-007 line in `openspec/changes/t3-foundation/tasks.md`, design Decision 7 and the
`t3-integration` requirement "The flow is accepted live in T3". The first run is
[2026-12-22-t3-foundation.md](2026-12-22-t3-foundation.md). This report supersedes it and does
not change it.

**Overall: pass.** Every step passed, including the five that failed or were worked around in
the first run: the `doctor` T3 version line, the install commit through the hooks, the
one-time import as a documented step, the adopt origin under a non-default T3 base directory
with cleanup keeping T3's directories, and a SHAs-only return accepted on the first try.
Result words are `pass`, `fail`, `skipped` and `unknown`. Three smaller findings, none of
them a failed step, are discoveries on `SPEC-loutv`.

## Run metadata

| Field | Value |
| --- | --- |
| Date started | 2026-12-22, about 21:22Z |
| Host | `raspberrypi`, Linux aarch64 |
| Operator | Nogging-supervised Claude Code Lead `sf-lead-spec-loutv-20261222t211838-b23b`, on behalf of the Product Owner |
| Toolkit version | 3.69.0, from `node bin/cli.js init --no-systemd` run from this worktree |
| Git commit | `develop` `2b523020` (the base of `feat/task-t3f-007-live-rerun`) |
| T3 | `t3 v0.1.17`. A separate scratch server the Lead started as a background process of its session: `t3 serve --base-dir <scratch>/t3home --port 3891 --host 127.0.0.1 --no-browser`, in an environment without `NOGG_*`, `PI_*`, `HERDR_*` or outer Claude Code session variables |
| Provider | T3 `claudeAgent` with `claude-sonnet-5-6` (Claude Code 2.1.356) ran every thread, the `delegate_task` child and the scheduled run. At most two threads ran at once |
| Backend | `bd` 1.2.2 with the consumer's own embedded Dolt (`dolt_mode: embedded`); the host's shared Dolt server was not touched |
| Other tools | git 2.47.3, OpenSpec 1.17.0 |
| Scratch consumer | `<scratch>/consumer` on `develop`, with a bare `<scratch>/origin.git` as `origin`; no GitHub remote |

## Step results

| # | Step | Result | Note |
| --- | --- | --- | --- |
| 1 | `init` in a fresh repository | pass | 7/7 required tools. `t3.json` holds one script: `{"name":"Nogging worktree setup","command":"./scripts/nogg t3 setup","runOnWorktreeCreate":true,"async":false}`. The next steps name the install commit and the one-time "Import from t3.json", plus the by-hand `./scripts/nogg t3 setup` until it is done |
| 2 | `doctor`: the `t3.json` line | pass | `NOTE  t3.json: Nogging worktree setup present in the file; T3 runs it only after "Import from t3.json" in the project settings` |
| 3 | `doctor`: the T3 version line | pass | `NOTE  t3 version 0.1.17 (tested version 0.1.17)`. This failed in the first run |
| 4 | Install commit through the hooks | pass | `git add openspec && NOGGING_WRITER=install git commit -m "chore(install): scaffold openspec" -m "Nogging-Writer: install"`, run as `init` prints it, without `--no-verify`. The hook printed `writer-check: the install writer is verified for this checkout`, and commit `b9432b9` added `openspec/config.yaml` and `openspec/project.md`. Afterwards `scripts/check-openspec-writes` over the whole history exited 0. The rest of the payload needed a Bead token; see the discoveries |
| 5 | T3 accepts the `t3.json` shape | pass | The scratch server logged no warning about `t3.json`. The import in step 6 stored the file's four fields unchanged, and T3 added only the `id` and `icon` its project scripts require |
| 6 | One-time "Import from t3.json" (documented step) | pass (emulated) | Before the import, `t3_project_read` returned `"scripts":[]`, and a worktree made then ran no setup script (T3 traced `ProjectSetupScriptRunner.runForThread` with no terminal). The action exists only in T3's user interface, so a thread emulated it with `t3_project_update`. Afterwards T3 stored `[{"id":"nogging-worktree-setup","name":"Nogging worktree setup","command":"./scripts/nogg t3 setup","icon":"configure","runOnWorktreeCreate":true,"async":false}]` |
| 7 | A new T3 worktree runs the setup script and waits for it (`async: false`) | pass | In the planner's new worktree the setup printed `Beads database: reachable` and `Git hooks: Nogging hooks active …`, then `__T3_SETUP_DONE__…:0`. Measured from the worktree setup's start, the script ran from +1.11 s to +3.30 s and the provider turn began at +3.31 s. The setup also ran, and exited 0, in the intruder thread's worktree and the `delegate_task` child's worktree |
| 8 | The flow stays safe without the import | pass | In the worktree made before the import, the thread ran `./scripts/nogg t3 setup` by hand: same output, exit 0. `plan-begin` there also worked, because a thread owner is refused only in the main checkout; the thread then ran `plan-end` |
| 9 | `worktree adopt --plan` under a non-default T3 base directory | pass | `worktree adopted: <scratch>/t3home/worktrees/consumer/t3rerun-planner-… (origin t3, kind planning)` and `branch: plan/t3rerun-greet/add-greeting-capability (renamed from t3rerun/planner)`. The origin is `t3` although the path is not under `.t3/worktrees/`. This failed in the first run |
| 10 | `plan-begin` as `t3-thread` | pass | `planning session lock acquired`. The lock read `owner_kind: t3-thread`, `owner_id: mcp:39f11574-…`, with the checkout set to the T3 worktree |
| 11 | A second thread's edit is refused | pass | Thread `mcp:52f9c2b4-…` used its Edit tool on the planner's `proposal.md` and got `PreToolUse:Edit hook error: … the planning lock is held by t3-thread mcp:39f11574-… only its owner writes openspec/`. The file was unchanged |
| 12 | The second thread's `plan-end --force` is refused | pass | Exit 1: `you are not its owner: its owner t3-thread mcp:39f11574-… runs nogg plan-end; anyone else may run nogg plan-end --force only once the lock is stale` |
| 13 | A Bash write under `openspec/` is refused at commit | pass | `printf … > openspec/changes/intruder/note.md`, `git add`, then `git commit` exited 1: `Nogging: only planning or sync commits may modify openspec/.` The write itself was not blocked, as designed |
| 14 | The same write is refused by `scripts/check-openspec-writes` | pass | After `git commit --no-verify` (simulating a skipped hook), `./scripts/check-openspec-writes develop` exited 1: `Nogging: unauthorised OpenSpec write in 43b557c…: 'openspec/changes/intruder/note.md'`. The commit was never integrated |
| 15 | Validate and make the planning commit | pass | `./scripts/nogg validate add-greeting`: `OK  add-greeting: nothing about this change fails`. `openspec validate add-greeting --strict --no-interactive`: `Change 'add-greeting' is valid`. `NOGGING_WRITER=planning git commit` passed `writer-check` and created `95aad83` |
| 16 | `materialize`, then integrate into `develop` | pass | `materialized TASK-GRT-001` as Bead `consumer-wrc`. `develop` was fast-forwarded to `95aad83` and pushed to the bare `origin` |
| 17 | `plan-end` by the owner | pass | `planning session lock released; openspec write boundary closed` |
| 18 | `nogg bead delegate` to a `delegate_task` child | pass | A parent thread in the main checkout ran `./scripts/nogg bead delegate consumer-wrc` and passed the text unchanged to `delegate_task` with worktree isolation and `mode: "wait"`. The hand-off says `Commits: the commit SHAs only, nothing else on this line` |
| 19 | The child claims, adopts and commits | pass | The child claimed `consumer-wrc` and adopted with `--bead`: record `implementation--consumer-wrc.json`, origin `t3`, branch `feat/task-grt-001`. It made commit `d9839be feat(greet): add greeting command [consumer-wrc]`. Its evidence note says `nogg test changed`, `commit` and `bead` passed, and that the test failed before the script existed |
| 20 | The child runs `task-done` | pass | `[x] TASK-GRT-001` is ticked in `d9839be`, and the child closed the Bead |
| 21 | `nogg bead return` checks the return | pass | The child's `Commits:` line held only `d9839bed1ef97c69c30b1d0347d336975410205b`. Run from the main checkout, `./scripts/nogg bead return consumer-wrc --file …` answered `return note recorded on consumer-wrc` on the first try. In the first run this needed a resend |
| 22 | One schedule template run once by `schedule_task` | pass | `ready-work.md` was passed unchanged with a `once` schedule. Scheduled task `bcb5130f-…` ran in its own thread and replied that no work was eligible. `list_scheduled_tasks` returned `{"tasks":[]}` afterwards |
| 23 | Cleanup of both worktrees: records retired | pass | After `feat/task-grt-001` was fast-forwarded into `develop`, `worktree cleanup implementation--consumer-wrc.json` and `cleanup plan--t3rerun-greet--add-greeting-capability.json` both exited 0 |
| 24 | Cleanup keeps T3's directories (Decision 2) | pass | Both said `worktree record retired: … the directory is kept, T3 removes it with the thread`, and both directories still existed afterwards. This failed in the first run |

## What was emulated or differs from the task line

- **Scratch T3 server.** The task line asks for the running host T3 server, from a Lead that
  sees the host's processes. This run deviates from that. This session runs in its own PID
  namespace, where `t3` reports no running server, so the Orchestration Agent decided to use a
  separate scratch server with its own base directory. The Product Owner had given only general
  permission to run the live test and decide how; the Product Owner did not choose this
  deviation and should weigh it when signing. The host's T3 server, `~/.t3` and its
  projects and threads were not read, used or changed. The scratch base directory is
  non-default, which is the case TASK-T3F-009 fixed. A default `~/.t3/worktrees/` path was not
  exercised in this run; the source-based tests cover it.
- **Import from t3.json.** This action exists only in T3's user interface. It was emulated by a
  thread calling `t3_project_update` with the file's entry and the two fields T3 requires.
- **Integration.** Both branches were integrated by a fast-forward of `develop` in the scratch
  repository and pushed to its bare `origin`, in place of pull requests.
- **The intruder's `--no-verify`.** It was used only to simulate a commit that skipped the hooks,
  for step 14. The install commit in step 4 did not use it.
- **Payload commit.** After the install commit, the rest of the `init` payload was committed
  with a scratch Bead's token (`consumer-4bp`), because the commit-msg hook needs one.
- **Teardown.** After the run, the scratch T3 project and all its threads were removed, the
  scratch server was stopped (port 3891 then had no listener), and the scratch directory was
  deleted, with the consumer, its origin and every T3 worktree in it.

## Discoveries filed during this run

| Bead ID | Blocking? | Summary |
| --- | --- | --- |
| SPEC-loutv | no | The T3 guide `using-with-t3.md` is not installed into a consumer's `docs/nogging/`, so a T3 thread there cannot read it |
| SPEC-loutv | no | After the install commit, the docs do not say how to commit the rest of the payload, which needs a Bead token |
| SPEC-loutv | no | `materialize` takes the Bead title from the first physical line of a wrapped task line, which cuts it short |

## Outcome

- **Overall:** pass
- **Summary:** In T3 0.1.17, `init` installs a `t3.json` that T3 runs, and waits for, after the
  one-time import. Without the import the flow stays safe, because the setup runs by hand. The
  first commit goes through the hooks with the install writer. A T3 thread owns the planning
  lock in an adopted worktree with origin `t3` under a non-default base directory. Nogging
  refuses a second thread's edit and its `plan-end --force`, and catches a shell write both at
  commit and in the history check. A `delegate_task` child claimed, committed, ran `task-done`
  and returned a SHAs-only report that `bead return` accepted on the first try. A schedule
  template ran once, and cleanup retired both records while keeping T3's directories.

## Sign-off

A signed report is what marks the toolkit accepted for this run. Leave this line
blank in the commit that adds the report; a person fills it in a later commit.

Signed-off-by:
