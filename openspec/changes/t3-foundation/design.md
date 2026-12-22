# Design: t3-foundation

## Context

Stage 1 of Nogging 4.0 (epic SPEC-9nrk5). The Product Owner's assumptions hold until
they say otherwise: the rules stay usable by any agent in a plain terminal, the
orchestrator role becomes a normal T3 thread with Nogging instructions, and nothing
depends on T3 Connect. T3 Code 0.1.17 is the version read. Existing installs to
migrate later: supply-doc, VeloKine, loadcompass, moviemakery2k.

What was read in the source, and what is still unknown, is listed in `proposal.md`.
Each unknown is a check inside the task that depends on it; a failed check is a
discovery on that task's Bead, never a silent workaround.

## Goals and non-goals

Goals: one planner owns `openspec/` writes in a T3 thread or terminal; foreign
worktrees work with the planning, completion and cleanup commands; shell writes are
caught at commit and in CI; T3 gets its project file, hand-off and schedule templates;
the rules and a docs page describe the flow; one live run proves it.

Non-goals: removing any command, spec or module (stages 2 to 5); a T3 plugin, MCP
server or T3 Connect dependency; any feature for dispatch, loops, session wake or
Antigravity (feature freeze); a proof of identity against a hostile local process.

## Decisions

### Decision 1: The planning lock has exactly one owner

`plan-begin` resolves the owner in this order and records it as `owner_kind` and
`owner_id` beside the existing fields:

1. `session`: `NOGG_SESSION_NAME` is set. Today's rules, unchanged (live session
   record, its dedicated worktree, process liveness).
2. `t3-thread`: no session, `T3CODE_THREAD_ID` is set and not blank. The owner id is
   the thread id.
3. `terminal`: neither is set and the caller passed `--owner <label>` (kebab-case,
   at most 64 characters). Without `--owner`, `plan-begin` refuses and names the three
   ways to own the lock. `--owner` inside a session or a T3 thread is refused, so an
   owner is never ambiguous.

For `t3-thread` and `terminal` the lock is also bound to the checkout it opened
(`checkout`, already recorded) and to the host. `plan-begin` in the main checkout is
refused for these two owners: planning runs in a linked worktree (Decision 2).

The write decision, shared by `scripts/lib/openspec_guard.py` (Claude Code and the
Antigravity guard load it) and repeated in `.pi/extensions/nogging-guard.ts`:

| Lock owner | Admitted caller |
| --- | --- |
| `session` | as today |
| `t3-thread` X | no `NOGG_SESSION_NAME`, `T3CODE_THREAD_ID` equal to X, target inside the lock's checkout |
| `terminal` | neither `NOGG_SESSION_NAME` nor `T3CODE_THREAD_ID`, target inside the lock's checkout |
| none (legacy lock) | nobody; the refusal says run `plan-end`, then `plan-begin` |

Every other existing rule still holds first: an execution role is refused, the
read-only sentinel closes the boundary, a stale lock confers nothing. `writer-check`
applies the same table at commit time. `plan-end` releases only for its owner. A
non-owner may release a `t3-thread` or `terminal` lock with `--force` only once the
lock is stale, because the thread's liveness cannot be proven locally; a session lock
keeps its liveness rules. `recover` and `doctor` print the owner kind, id and checkout,
and the release command that applies.

Threat model: an environment variable is a claim, not proof. The table stops a second
thread, a delegated child or a terminal agent from writing by accident; it does not
stop a hostile process of the same user, which could edit the lock file. The
backstops of Decision 3 and pull-request review remain. `docs/security-model.md` says
so.

Check in the task: that the Claude Code and Codex shells T3 0.1.17 starts carry
`T3CODE_THREAD_ID` (the binary removes it from one adapter's inherited environment and
sets it per thread). A provider whose shell lacks it uses the terminal owner, which
the docs page states.

### Decision 2: Foreign worktrees are adopted, not re-created

`nogg worktree adopt [<path>] (--plan <planning-id> <description> | --bead <id>)`
records an existing linked worktree of this repository, created by T3 or by
`git worktree add`, under `.nogging/state/worktrees/` with `origin` `t3` (path under
`/.t3/worktrees/`) or `git`. It refuses the main checkout, a worktree of another
repository, a bare repository and a path that already has a record. It sets the same
commit identity `worktree plan` or `worktree implement` sets, and renames the branch
to the convention (`plan/<planning-id>/<description>`, or the Bead's task branch)
when it does not conform, so the pre-push hook and CI accept it.

The commands that take a worktree then behave as for one Nogging allocated:
`plan-begin`/`plan-end` (Decision 1 bounds the lock to the checkout), `task-done`
(its tick proof is keyed by the checkout path), `recover` (lists adopted worktrees,
and lists an unrecorded linked worktree as a NOTE with the adopt command) and
`worktree cleanup`. For `origin` `t3`, cleanup verifies cleanliness and integration as
today, retires the record and deletes the branch only when it is not checked out; it
never removes a directory T3 manages, and says that T3 removes it with the thread.
For `origin` `git` cleanup is the normal one.

Checks in the task: whether T3 0.1.17 keeps following a thread whose branch was
renamed (otherwise adopt keeps the branch and prints the refspec
`git push origin HEAD:<conventional>`), whether T3 removes its worktree when the
thread is archived or deleted, and that `bd` resolves the shared database from a T3
worktree.

### Decision 3: Commit and CI are the backstop for shell writes

A shell command can write `openspec/` past every file-tool guard. Three layers catch
it, none of them new trust:

- The shipped `pre-commit` hook already refuses an `openspec/` change unless
  `writer-check` passes or the verified task tick is staged; `writer-check` now uses
  Decision 1, so another thread's planning commit is refused.
- `scripts/check-openspec-writes <base>` walks the introduced non-merge commits. A
  commit that changes `openspec/` passes only with a `Nogging-Writer: planning` or
  `sync` trailer, or when its only `openspec/` change flips `- [ ]` to `- [x]` on task
  rows of one `tasks.md` and its subject carries a Bead token. Otherwise it fails
  naming the commit and the paths. The `invariants` job of
  `.github/workflows/nogging-validate.yml` runs it, and
  `templates/ci/nogging-openspec.yml` ships for consumer repositories (installed under
  `.nogging/templates/ci/`, never into `.github/` by the installer). The trailer can be
  typed by anyone: the check makes a write visible and deliberate, review decides.
- `doctor` warns when a worktree other than the lock's checkout holds uncommitted
  `openspec/` changes, and notes when no workflow under `.github/workflows/` runs the
  check.

### Decision 4: `t3.json` and the worktree setup script

`templates/t3/t3.json` holds one script, "Nogging worktree setup", with
`runOnWorktreeCreate: true` and `async: false`, running `./scripts/nogg t3 setup`. The
setup runs in the new worktree (T3 passes `T3CODE_WORKTREE_PATH` and
`T3CODE_PROJECT_ROOT`): it checks that the path is a linked worktree of this
repository, that `bd` reaches the shared database (on failure it prints the exact
error and never starts, stops or restarts Dolt), and whether Git runs Nogging's hooks;
it prints the next command for a planner (`worktree adopt --plan`, `plan-begin`) and a
Lead (`worktree adopt --bead`). It writes nothing but its output.

`init` and `update` create `t3.json` when it is absent; when it exists they add or
refresh the Nogging entry by name and keep every other key and script; an unparsable
file is left alone and reported. `remove` removes only the Nogging entry. `doctor`
reports `t3` on `PATH` and its version against the tested 0.1.17, whether `t3.json`
parses and carries the entry, and the result of the existing Claude hook check.

Two facts from the T3 0.1.17 source (`ThreadLaunchService.ts`, `TaskFolders.ts`,
`docs/user/t3-json.md`): with `async: false` a setup script that exits non-zero fails the
thread launch (T3 reports "Setup script exited with N"), so `nogg t3 setup` exits non-zero
only for a failure that should stop the thread; and T3 skips `runOnWorktreeCreate` scripts
for a worktree an agent creates unless that thread is in Full access with the default
interaction mode, so docs (TASK-T3F-006) tell an agent to run `./scripts/nogg t3 setup` by
hand in such a worktree.

Check in the task: the top-level shape of `t3.json` (`scripts`, `ignoreRepositories`,
`worktreeSparsePatternsPath` were read) and the `async: false` behaviour are checked
against the public source and docs of T3 0.1.17 and recorded on the Bead; no agent starts
a T3 thread. The live confirmation (T3 accepts the file shape; the script runs on worktree
creation and is awaited with `async: false`) is a step of TASK-T3F-007, and a failure
there blocks acceptance. The source read is a shallow clone of T3's `main` whose
`package.json` versions say 0.1.17; it carries no release tag, so it is evidence for
0.1.17 but not proof of the exact release commit.

### Decision 5: Hand-off and return for `delegate_task`; schedule templates

A child thread started by `delegate_task` receives only the task text. `nogg bead
delegate <id>` prints that text: the Bead ID, the task slice and the spec excerpt (the
`task` and `requirements` sections of `nogg bead context`, under its size cap), the
rules (claim this Bead yourself, use `isolation:"worktree"` and `worktree adopt
--bead`, no `openspec/` writes, commits with the Bead token, staged tests, evidence
note, `task-done`) and the return format. The text is prose with fixed headings;
nothing serialized.

The return has four fixed headings: `Commits:` (SHAs), `Tests:` (stage and result),
`Open points:` (discoveries recorded, or "none"), `PR:` (number, or
"none: branch <name> committed, not pushed"). `nogg bead return <id> --file <path>`
(or `-` for standard input) checks it: each SHA exists and its subject carries the
Bead token, every heading is present, no JSON or key/value block; then it appends the
return as a prose note headed `return:`. A refusal names the missing or wrong part and
writes nothing.

`templates/t3/schedules/` holds four prompts for `schedule_task`, generalised from
this repository's loops: ready work, a progress report, issue triage and a security
review. Each reads first, reports in at most three sentences, never merges, never
writes `openspec/` and starts a planner or Lead only through the documented flow. They
are T3 prompts; no `nogg loop` code changes (feature freeze).

### Decision 6: Rules without `session signal`, and the docs page

`AGENTS.md` (and `templates/agents-block.md`, `templates/agents-block-lean.md`) gets a
short section "Working without a Nogging session": the end-of-run signal is the final
message in the return format of Decision 5 plus a pushed pull request or the
committed branch; the Bead note carries evidence and `progress:` as today; the
planning owner rule of Decision 1; no shell writes under `openspec/`. To stay inside
the 13 000-byte budget, session-specific detail moves from `AGENTS.md` to
`docs/operating-model.md` with a one-line pointer; every hard rule stays.

`docs/using-with-t3.md` ("Nogging with T3"): install, `t3.json`, adopting a T3
worktree, planning in a thread, a Lead as a delegated child, schedules, the owner
rules and their limits, what still needs a Nogging session in 3.x. It joins the docs
site navigation and the README.

### Decision 7: One live acceptance, held for the Product Owner

After all other tasks, a live run in T3 0.1.17 in a scratch consumer repository:
`init`, a planner thread (plan-begin as `t3-thread`, a second thread refused, a Bash
write caught at commit and in the CI check, plan-end), a Lead as a `delegate_task`
child with the hand-off, `task-done`, the return checked, cleanup. The report
`docs/acceptance/<date>-t3-foundation.md` records pass, fail, skipped or unknown per
step with an empty `Signed-off-by:` line; the Product Owner signs.

### Decision 8: Fixes from the first live run

The first live run in T3 0.1.17 (SPEC-loutv, report in PR #1383) failed three steps and
found two more defects. Bug fixes only; nothing here adds a feature.

- **Import step.** T3 0.1.17 reads `t3.json` scripts only after a person uses "Import from
  t3.json" in the project settings (its stored project scripts stay empty until then).
  Nogging does not write T3's data to do it. It states the one-time step in `init`'s next
  steps, in the `doctor` line and in `docs/using-with-t3.md`; the flow stays safe without
  it because an agent runs `./scripts/nogg t3 setup` by hand in a new worktree.
- **Origin of an adopted worktree.** `worktree_origin` knew T3 only by `/.t3/worktrees/`;
  a T3 with another base directory puts worktrees in `<base>/worktrees/` and cleanup removed
  them. An agent shell in a T3 thread has `T3CODE_THREAD_ID` but not `T3CODE_WORKTREE_PATH`,
  so the thread variable is the fail-safe: adopt from inside a thread records origin `t3`.
  Wrongly choosing `t3` only keeps a directory; wrongly choosing `git` deletes T3's.
- **Hand-off wording.** A model read "Commits: SHAs" as allowing prose. The line becomes
  "commit SHAs only, nothing else on this line", and the text says where `bead return` runs
  (the main checkout or the Bead's worktree; a planning worktree is refused).
- **First install commit.** The `openspec/` scaffold of a fresh `init` cannot pass the hook,
  and `--no-verify` is not an answer. A narrow `install` writer admits exactly the addition
  of the two scaffold files while `HEAD` has no `openspec/`; it admits nothing once
  `openspec/` exists, so the boundary is no weaker afterwards.

## Later stages (not planned here)

Order as recommended to the Product Owner, not yet confirmed. Each is its own change.

| Stage | Removes: specs | Removes: modules and files |
| --- | --- | --- |
| 2. Console and dashboard | `console-*` (17 specs), `dashboard`; the active `console-*` and `nogging-console` changes are archived or withdrawn first | `console/`, `scripts/lib/console_*.py`, `dashboard_*.py`, `planner_*.py` (planner chat), `ticket_cli.py`, `docs/console*.md`, `docs/dashboard.md` |
| 3. Loops, wake, dispatch, orchestrator command | `scheduled-loops`, `session-wake`, `orchestration-agent` | `scripts/lib/loop_*.py`, `session_wake.py`, `session_dispatch.py`, `session_warm.py`, `session_pause.py`, `orchestrator_*.py`, `.nogging/launch-prompts/{orchestrator,loop}.md`, the loop and orchestrator systemd templates |
| 4. Sessions, backends, routing, usage | `claude-sessions`, `session-backends`, `session-observability`, `session-usage`, `agent-routing`, `model-selection`, `launch-profiles`, `agent-neutral-launch`, `host-capacity`, `glm-usage`, `token-accounting`, `token-reporting`, `token-store-sync` | `scripts/lib/session_*.py`, `nogg_launch.py`, `agent_routing.py`, `tier_overrides.py`, `token_usage_*.py`, `scripts/nogg_usage*.py`, `pi_session.py`, the tmux and herdr backends, the session branches of Decision 1 |
| 5. Docs, migration, release | none; rewrites `README.md`, `docs/` | migration guide 3.x to 4.0 for the four installs, release 4.0.0 |

## Risks

- `T3CODE_THREAD_ID` may be missing in a provider's shell: the terminal owner remains,
  and the check in TASK-T3F-001 records it.
- T3 may not follow a renamed branch: adopt then keeps it and prints the push refspec.
- The CI check rejects a historic commit in a long range: it walks only the commits a
  pull request introduces.
- `AGENTS.md` budget: text moves to `docs/`, the budget test guards it.
