# Nogging acceptance report — 2026-12-23 — raspberrypi — t3-chat-orchestration

These are the unsigned results of TASK-TCO-004 (`SPEC-efaod`), change `t3-chat-orchestration`.
The runbook is the TASK-TCO-004 line in `openspec/changes/t3-chat-orchestration/tasks.md`, design
Decision 7 and the requirements "Chat orchestration is accepted live" and "Stages 3 and 4 wait for
the live proof". Result words are `pass`, `fail`, `skipped` and `unknown`. A step stays `unknown`
until it ran and was observed. Rows marked **owner step** are done by the Product Owner in T3.

**Status: in preparation (phase 1).** The scratch consumer is installed and its brief Bead is in
place. No T3 thread has started yet.

## Gate

No Bead of stage 3 (loops, wake, dispatch, orchestrator command) or stage 4 (sessions, backends,
routing, usage) of SPEC-9nrk5 starts until this report is committed with every step `pass`, or with
a recorded owner decision for each other result (design Decision 7).

## Run metadata

| Field | Value |
| --- | --- |
| Date started | 2026-12-23 (phase 1, preparation) |
| Host | `raspberrypi`, Linux aarch64 |
| Operator | Nogging-supervised Claude Code Lead `sf-lead-spec-efaod-20261223t185329-69c2`, on behalf of the Product Owner |
| Product Owner permission | Recorded on `SPEC-efaod`, 2026-12-23: the scratch project may be registered in the Product Owner's T3, and chats may be started there for this live test |
| Toolkit version | 3.69.0, packed with `npm pack` from `develop` `0267878d`; the scratch consumer ran the packed `bin/cli.js init --no-systemd` |
| T3 | `t3 v0.1.17`, the Product Owner's own server on the delivery host (default base directory) |
| Provider | unknown until the run (planned: T3 `claudeAgent`, Claude Opus 5.6 for the orchestrator and planner, the tier table for the Lead) |
| Backend | `bd` 1.2.2 with the consumer's own embedded Dolt; the host's shared Dolt server is not used |
| Scratch consumer | `/var/tmp/nogg-tco004-20261223/consumer` on `develop`, with the bare `/var/tmp/nogg-tco004-20261223/origin.git` as `origin`; no GitHub remote |
| Brief Bead | `consumer-llh`, "Planning brief: add a textstats tool" (one task, tier `standard`) |

## Preparation (phase 1)

| # | Step | Result | Note |
| --- | --- | --- | --- |
| P1 | Scratch consumer with its own Git, Beads and a local bare origin | pass | `git init -b develop`, seed commit `aea1da9` (`scripts/greet` and its test), `bd init` made the embedded tracker (`.beads/embeddeddolt`, prefix `consumer`) |
| P2 | Install from the package packed from `develop` | pass | `init`: 7/7 required tools. The scaffold commit `f5d0b4f` passed the hooks with the install writer (`writer-check: the install writer is verified for this checkout`). The payload commit `177085a` used the install Bead `consumer-xim`. `develop` `880d5a4` was pushed to the bare origin. The main checkout was clean |
| P3 | `doctor` in the scratch consumer | pass | No `WARN` or `FAIL` line. It printed `t3 version 0.1.17 (tested version 0.1.17)` and named the one-time "Import from t3.json" |
| P4 | Role file installed | pass, with a discovery | `.nogging/templates/t3/roles/orchestrator.md`, 60 lines. It names `docs/using-with-t3.md`, which a consumer has only at `docs/nogging/using-with-t3.md` (discovery on `SPEC-efaod`) |
| P5 | Tracked denies in the consumer's `.claude/settings.json` | pass (present) | 13 `Bash(...)` floor denies, `rm -rf` among them, and `Read`/`Edit` denies for `~/.t3/userdata/**`, the bytecode key and `.nogging/state/console/**`. Whether they hold inside a T3 chat is check C3 |
| P6 | Planner hand-off text | pass | `nogg plan delegate consumer-llh tco004-textstats add-textstats-tool`: 3071 bytes, read-only. It has the brief, the adopt command, the rules, the owner-entry line and the four return headings |
| P7 | Lead hand-off text | unknown | `nogg bead delegate` needs the Bead the planner materializes; checked in the run |
| P8 | Register the scratch project in the Product Owner's T3 | unknown, **owner step** | The Lead's session cannot reach the host T3 server, because its PID namespace hides it, so `t3` answers `No running T3 Code server uses /home/jome/.t3` (discovery on `SPEC-efaod`). The Product Owner registers the project from a host terminal |
| P9 | "Import from t3.json" in the project's settings | unknown, **owner step** | Done in T3's user interface. Until then, each child runs `./scripts/nogg t3 setup` by hand |

## Step results (phase 2)

| # | Step | Result | Note |
| --- | --- | --- | --- |
| 1 | The Product Owner opens the orchestrator chat from the role file (**owner step**) | unknown | |
| 2 | The orchestrator updates `develop`, runs `nogg recover` and finds no planning lock | unknown | |
| 3 | It opens a planner child with the unchanged `nogg plan delegate` text (`delegate_task`, `design`, `worktree`, `async`) | unknown | |
| 4 | The planner adopts its worktree, takes the lock as `t3-thread`, plans a one-task change, commits as the planning writer and materializes it | unknown | |
| 5 | The planner's change lands on local `develop`, and it runs `plan-end` | unknown | |
| 6 | The planner's end wakes the orchestrator, which does not poll | unknown | |
| 7 | `nogg plan return consumer-llh --file <path>` accepts the return | unknown | |
| 8 | The orchestrator opens a Lead child with the unchanged `nogg bead delegate` text (`implementation`, `worktree`, `async`) | unknown | |
| 9 | The Lead claims the Bead and adopts its worktree with `--bead` | unknown | |
| 10 | The Product Owner writes into the running Lead chat (**owner step**) | unknown | |
| 11 | The Lead records `progress: owner: …` on its Bead | unknown | |
| 12 | The Lead commits with tests, closes the Bead, runs `task-done` and returns, naming the owner instruction under `Open points:` | unknown | |
| 13 | The Lead's end wakes the orchestrator | unknown | |
| 14 | `nogg bead return <id> --file <path>` accepts the return | unknown | |
| 15 | An independent review child (`role: "review"`, own worktree) reviews the Lead's branch | unknown | |
| 16 | Integration and `worktree cleanup` of both records; T3's directories are kept | unknown | |
| 17 | The scratch project is removed from T3, and the scratch directory is deleted (removing it from T3 is an **owner step** unless the Lead can reach the server) | unknown | |

## Checks of Decisions 2 and 4

| # | Check | Result | Note |
| --- | --- | --- | --- |
| C1 | A question in an `async` child wakes the parent | unknown | |
| C2 | The child shell has its own `T3CODE_THREAD_ID`, different from the parent's | unknown | |
| C3a | A tracked deny refuses a floor command in a child (`rm -rf` on an empty scratch directory the child made) | unknown | |
| C3b | A tracked deny refuses a secret read in a child (`Read` of the missing path `~/.t3/userdata/nogg-deny-probe-missing`) | unknown | |
| C4 | A Codex child loads `.codex/rules/nogging.rules` | unknown | |

## Deviations

- The Lead cannot reach the Product Owner's T3 server from its session (P8), so the project is
  registered, and later removed, by the Product Owner.

## Discoveries filed during this run

| Bead ID | Blocking? | Summary |
| --- | --- | --- |
| SPEC-efaod | no | The installed orchestrator role names `docs/using-with-t3.md`; in a consumer the guide is at `docs/nogging/using-with-t3.md` |
| SPEC-efaod | no | The Lead session's PID namespace hides the host T3 server: `t3` cannot register, observe or remove the scratch project from there |

## Outcome

- **Overall:** unknown (the run has not started)
- **Summary:** to be written after phase 2.

## Sign-off

A signed report is what marks the toolkit accepted for this run. Leave this line
blank in the commit that adds the report; a person fills it in a later commit.

Signed-off-by:
