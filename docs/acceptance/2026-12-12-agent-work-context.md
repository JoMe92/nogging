# Agent work context — delivery host acceptance — 2026-12-12

Unsigned execution evidence for TASK-AWC-006 (`SPEC-bj3a`), change `agent-work-context`, from the
template in `docs/acceptance-report-template.md`.

**Overall: BLOCKED. Product Owner acceptance is not established.** Two of the eight steps pass
live: the brief says "Beads unreachable" (step 2), and a second Lead on a live Bead is refused
(step 7). The other six are blocked. No supervised session in the packed scratch consumer could
be given a turn under this run's rules. A Pi session cannot be kicked off from inside the
OpenSpec fence. Codex and Claude Code each stop at a folder-trust prompt that would write the
user's home configuration, and this run was told not to change it. No step failed on a wrong
answer. The blocked steps were not run, and no result is claimed for them; automated tests do not
count as live results here.

## Run metadata

| Field | Value |
| --- | --- |
| Date | 2026-12-12, 10:10Z to about 10:30Z |
| Host | `raspberrypi`, Raspberry Pi 5, Linux aarch64 |
| Operator | Nogging-supervised Claude Lead `sf-lead-spec-bj3a-20261212t100745-6819` (inside the OpenSpec fence) |
| Toolkit version | 3.10.1, packed from this branch's base `develop` `b3555a1f` (`nogg-3.10.1.tgz`, sha256 `656e1832…`) |
| Runbook | TASK-AWC-006 in `openspec/changes/agent-work-context/tasks.md`; not `docs/acceptance.md` |
| Install path exercised | `npm pack`, then `node <package>/bin/cli.js init --no-systemd` into a fresh repository |
| Scratch consumer | `/home/jome/src/nogg-awc006-scratch-20261212/target`, its own embedded Beads database `AWC` (`bd init`, embedded Dolt, no server), a local bare `origin`, `session_tmux_socket` `nogg-awc006-scratch`, `session_dispatch.enabled` false |
| Fixture | change `awc-fixture` (one task, Decision 2, one requirement, two non-goals) materialized as Bead `AWC-ibn`; worktree `target-awc-ibn` on `feat/awc-fixture-parser` |
| Pi providers | `openai-codex` and `anthropic` only in the scratch's `tier_overrides`; the `openai` API provider and Z.ai were never used |

| Tool | Version |
| --- | --- |
| Pi | 1.10.0 (Node v22.23.2) |
| Codex CLI | 0.177.1 |
| Claude Code | 2.1.346 |
| tmux / bd | 3.5a / 1.2.2 |

| Probe session | Agent, model | What happened |
| --- | --- | --- |
| `sf-lead-awc-ibn-20261212t101937-92d5` | Pi Lead, `openai-codex` `gpt-6.1-terra` low, trusted | launched; kickoff refused after 120 s |
| `sf-planning-awc-probe-20261212t102251-63f6` | Pi planner, `openai-codex` `gpt-6.1-terra` low, restricted | launched; kickoff refused after 120 s |
| `sf-lead-awc-ibn-20261212t102557-22c7` | Codex Lead, `gpt-6-luna` low, trusted | stopped at the Codex folder-trust prompt |
| `sf-lead-awc-ibn-20261212t102645-eeb4` | Claude Lead, `claude-opus-5-5` xhigh (Product Owner's token-burst rule before 12:00 local; tier routine), trusted | stopped at the Claude workspace-trust prompt |

Evidence kept on the host under `/home/jome/src/nogg-awc006-scratch-20261212/evidence/`: the
briefs, the `bd` error, the step 7 refusal and both trust-prompt pane captures. The session
records and logs are under the scratch's `.nogging/state/sessions/`. All times are UTC.

## Step results

Result is `pass`, `fail` or `blocked`. `blocked` means the step was not run live, for the reason
given.

| # | Step | Result | Evidence |
| --- | --- | --- | --- |
| 1 | One fixture Bead's brief is identical in a Pi, a Claude and a Codex session at start and after a forced compaction | blocked | No session took a turn. Pi: the brief is injected only in memory until the first request, the pane does not show it, and kickoff is refused (Finding 1). Codex and Claude: each stopped at its trust prompt before any hook ran (Finding 2). As shipped, a packed install would not deliver the brief to Claude or Codex at all (Finding 3). The one generator works: `nogg bead context AWC-ibn` from the scratch gives all ten sections, each naming its source (`tasks.md:3-6`, `design.md:22-25`, `spec.md:3-16`, `design.md:13-14`), exit 0 |
| 2 | The brief says "Beads unreachable" when `bd` is made unreachable for the scratch consumer only | pass | The scratch's `.beads/embeddeddolt` was set to mode 000, which touches no other repository, then restored to 700. `bd show` exits 1 with `failed to open database … permission denied`. From the Bead's worktree, `nogg bead context AWC-ibn` exits 3, starts with `Gap: Beads unreachable: Error: failed to open database …`, and still prints the task (found by branch `feat/awc-fixture-parser` named in its Branch field), Decision 2 and the requirement from OpenSpec. Run from the main checkout before the worktree existed, it also exits 3 with the gap line, but the task section says "no task mapping": without Beads the task is found only by the Bead's branch |
| 3 | A Pi Lead records progress and a discovery through its tools, and a Pi planner cannot | blocked | Both Pi sessions launched with `nogging-beads.ts` among their extensions, but `nogg session kickoff` refused each after 120 s: "its readiness marker is stale (its process is in another PID namespace and cannot be checked from here)"; nothing was typed (Finding 1) |
| 4 | A test run proves a criterion, an edit makes it stale, a docs edit does not | blocked | No scratch session could run a stage. From this Lead's shell, `nogg test commit --bead AWC-ibn` in the worktree is refused with exit 77: "session sf-lead-spec-bj3a-… has no session record here or in the canonical checkout, so its deny rules cannot be applied". That is the right refusal, so no run was recorded and the probe edit was reverted. `nogg bead checks AWC-ibn` reads `missing` for `changed` and `commit`, and says the newest `commit` run was refused |
| 5 | The Console ticket shows the same states | blocked | Depends on step 4: there is no proven or stale state to compare. `nogg api ticket AWC-ibn` answers for the execution Bead without a `checks` block; the block belongs to a human ticket's `results` (`docs/console-api.md`), and none was created |
| 6 | A Pi Lead hands off, a Codex Lead continues from the brief, then a Claude Lead | blocked | Findings 1 and 2. From this Lead's shell, `nogg bead handoff AWC-ibn` is refused: "session sf-lead-spec-bj3a-… is not a known supervised session; cannot prove its authority". That is right, so no hand-off exists |
| 7 | A second Lead on the live Bead is refused | pass | With the Pi Lead `…101937-92d5` live, `session launch --role lead --agent codex --bead AWC-ibn` exits 1: "Bead AWC-ibn already has a live writer: session sf-lead-awc-ibn-20261212t101937-92d5 holds it; stop it first with `scripts/nogg session stop sf-lead-awc-ibn-20261212t101937-92d5`; launch refused". The scratch still had one session record and the same two tmux sessions afterwards. After a stop, the next Codex and Claude launches on the Bead were admitted |
| 8 | A late commit from the first worktree is flagged | blocked | Needs a hand-off note (step 6), which no permitted writer could produce. A hand-written raw note would only fake the trigger. On one host every Lead of a Bead shares its one implementation worktree: a second `worktree implement` for the Bead is refused ("implementation allocation record already exists"), and `nogg bead checks` takes the holder's branch from that worktree. So the flag needs a second checkout of the earlier holder's branch, which a re-run has to provide |

Teardown: all four probe sessions were stopped (`session list` shows each `stopped`), and the
private server was killed (`tmux -L nogg-awc006-scratch kill-server`; afterwards "no server
running"). The scratch's planning lock was never taken. `~/.claude.json` still has its 8
projects and none for the scratch, and `~/.codex/config.toml` has the same hash before and after
and no scratch entry. Pi created two empty session directories under `~/.pi/agent/sessions/` for
the scratch paths, as any Pi start does; no Pi setting or login was touched.

## Deviations

- **Branch.** The work is on `chore/spec-bj3a` in the worktree the operator assigned, not on
  `docs/agent-work-context-acceptance` from the task line.
- **Fixture without a planning session.** The scratch's `plan-begin` refused this shell ("only
  the planning role may acquire or release a supervised planning lock"), which is right for a
  Lead. The fixture change was dropped in and committed as bookkeeping, as `scripts/acceptance.sh`
  does with its canned change. It was then validated and materialized with the scratch's own `nogg`.
- **Claim and worktree by the scratch operator.** `AWC-ibn` was claimed in the scratch's own
  database, and its worktree allocated, from this shell before any probe launched.
- **Hook entries added by hand.** The packed install ships neither brief hook (Finding 3). The
  `SessionStart` entries of this repository's `.claude/settings.json` and `.codex/hooks.json` were
  copied into the scratch, committed there, and fast-forwarded into the worktree.
- **The private tmux server was started by the Orchestration Agent.** A fenced launch is refused
  while the server is not running ("a sandboxed session cannot start it … launch from an
  unsandboxed shell (the operator or the Orchestration Agent)"). The Orchestration Agent started
  `tmux -L nogg-awc006-scratch` on request. The fleet socket was not touched.

## Discoveries filed during this run

| Bead ID | Blocking? | Summary |
| --- | --- | --- |
| SPEC-bj3a | yes | Finding 1: a supervised Pi session runs inside the OpenSpec fence, so `session kickoff` judges its readiness marker stale and refuses after 120 s. No Pi Lead or planner can be given a turn. Same root cause as the discovery on SPEC-96q8 |
| SPEC-bj3a | yes | Finding 2: in a fresh consumer, Codex stops at its folder-trust prompt and Claude Code at its workspace-trust prompt. Each would write the user's home configuration. `session launch` neither warns about this nor names the step. Codex would also need per-hook trust before the brief hook runs |
| SPEC-bj3a | no | Finding 3: a packed install gets no brief on Claude Code or Codex. `mergeClaudeSettings` adds only the guard, and `CODEX_HOOKS` is empty, so the `nogg bead context --hook claude` and `--hook codex` entries exist only in this repository |

## Outcome

- **Overall:** blocked
- **Summary:** On the delivery host, the one brief generator works in a packed consumer and says
  "Beads unreachable" with exit 3 while still giving the plan side, and `session launch` refuses a
  second live writer on a Bead before any side effect. The rest of the change was not seen working
  live: the brief at start and after compaction on all three runtimes, the Pi tools and their role
  limit, proof and staleness of a check, the Console ticket, the runtime hand-off chain and the
  late-commit flag. Findings 1 and 2 stop every agent turn in the scratch consumer, and Finding 3
  stops the Claude and Codex brief in any packed install. *Re-running the blocked rows* says what a
  re-run needs.

## Re-running the blocked rows

The blocked rows need a caller outside the fence and a trusted scratch path, so the operator runs
them from a login shell, never from an agent pane. Whether to trust the scratch path in
`~/.claude.json` and `~/.codex/config.toml` is the Product Owner's decision. The Pi rows also wait
for Finding 1 to be fixed, because today every execution session is fenced.

1. **Scratch.** The consumer above is kept and ready: `AWC-ibn` is claimed, its worktree is clean
   on `feat/awc-fixture-parser`, and the hook entries of Finding 3 are in. A fresh one needs the
   steps of *Run metadata* and *Deviations*. Run every command from the scratch's `target/`, and
   start the private server first: `tmux -L nogg-awc006-scratch new-session -d -s awc006-hold`.
2. **Trust once,** if the Product Owner decides so. Run `claude` in `target-awc-ibn` and answer
   the workspace-trust prompt, then `codex` there, choose "Trust and continue", and trust the brief
   hook with `/hooks`. Then exit both.
3. **Step 1.** Launch one Lead at a time on `AWC-ibn` with `--cwd ../target-awc-ibn`: Pi, then
   Codex, then Claude. Step 7 refuses a second live Lead, so stop each before the next. Kick each
   off with a probe that runs no tool, then send `/compact`. Compare the brief each runtime
   received at start and after the compaction: the Claude transcript's hook context, the Codex
   rollout, the Pi session file. Mask only the `Holding session:` line, which names each session.
   Change nothing on the Bead between the three.
4. **Steps 3 to 6 in one Pi, Codex, Claude chain.** The Pi Lead calls `bead_progress` and
   `bead_discovery`, edits `src/parse.sh` and runs `nogg test commit`. `nogg bead checks AWC-ibn`
   should then read `commit proven`; after an edit to `docs/parse.md`, still `proven`; after
   another edit to `src/parse.sh`, `stale` naming that file. Then a human ticket that links
   `awc-fixture` should show the same states in `nogg api ticket <ticket>` under
   `results.beads[].checks`, and in the Console. The Pi Lead runs `nogg bead handoff AWC-ibn --next
   "<step>"` and is stopped. A Codex Lead's brief must show that hand-off and its next step; Codex
   hands off in turn, and a Claude Lead's brief must show Codex's hand-off. A Pi planner (`--role
   planning`) must list `bead_context` and neither `bead_progress` nor `bead_discovery`.
5. **Step 8.** After a hand-off, make a commit carrying `[AWC-ibn]` from a second checkout of the
   earlier holder's branch, for example `git worktree add ../awc-ibn-earlier -b
   feat/awc-fixture-parser-earlier <head before the hand-off>`. Then `nogg bead checks AWC-ibn`
   must list it as "late commit from an earlier holder" with its short hash.
6. **Teardown.** `nogg session stop` for each probe, then `tmux -L nogg-awc006-scratch
   kill-server`, and `rm -r /home/jome/src/nogg-awc006-scratch-20261212` once the report is
   updated.

## Sign-off

A signed report marks this change accepted on this host. This commit leaves the line blank; the
Product Owner fills it in a later commit, after the blocked rows have run.

Signed-off-by:
