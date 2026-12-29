# Nogging with T3

T3 can host planning and implementation threads without starting a Nogging session.
The same OpenSpec, Beads and Git boundaries apply. This integration is based on T3
0.1.17; the live acceptance run remains separate from the source-based checks.

## Install and set up

Install Nogging in the repository as described in the Installation guide of the Nogging package (`docs/installation.md`),
then run `./scripts/nogg doctor`. `init` and `update` create or refresh the
Nogging worktree setup entry in `t3.json`, preserving other entries. An invalid
file is reported and left untouched. The entry is `./scripts/nogg t3 setup`, run
synchronously: it checks the linked worktree, Beads access and Git hooks, then
prints the next commands. It never starts or restarts Dolt.

**Two first commits.** `init` leaves the payload uncommitted and prints how to commit it
through the hooks, without `--no-verify`. First the scaffold, with the `install` writer
(`git add openspec && NOGGING_WRITER=install git commit -m "chore(install): scaffold openspec" -m
"Nogging-Writer: install"`). Then one Bead for the install, `bd create "Install Nogging" -t task
--silent`, and the rest of the payload with its token in the subject:
`git add -A && git commit -m "chore(install): add the Nogging payload [<bead-id>]"`. Read
`git status` first: `git add -A` also stages your own untracked files, such as a `.env`, so leave out
any file that is not from the install and stage the rest by path. The Installation guide of the
Nogging package (`docs/installation.md`) describes the same two commits under "The first install commit".

**One-time import.** T3 0.1.17 reads the scripts of `t3.json` only after a person
uses **Import from t3.json** in the project's settings in T3, once per project;
until then T3 runs no setup script. Nogging does not write T3's data to do this
for you. `init`'s next steps and `doctor` name the step. Nothing depends on it:
the planning, adopt and Lead commands run their own checks, and an agent runs
`./scripts/nogg t3 setup` by hand in a new worktree before proceeding.

After the import T3 skips setup scripts for a worktree an agent creates unless the
thread is in Full access with the default interaction mode; run
`./scripts/nogg t3 setup` by hand there too. Investigate any failure rather than
bypassing it.

## Adopt and plan

In the linked worktree, adopt it before work:

```sh
./scripts/nogg worktree adopt --plan <planning-id> <description>
./scripts/nogg plan-begin
```

Adopt records the origin `t3` when the path lies under `/.t3/worktrees/` or
`T3CODE_THREAD_ID` is set and not blank, so a T3 with another base directory
(`<base>/worktrees/`) is never cleaned up by `worktree cleanup`; otherwise the
origin is `git` and cleanup removes the directory. Cleanup reads the recorded origin,
not `T3CODE_THREAD_ID`, so running it in a thread never keeps a `git` worktree.

A Nogging session owns the lock if present; otherwise the T3 thread identified
by `T3CODE_THREAD_ID` owns it. If the provider's shell does not supply that
variable, use a terminal owner instead: `./scripts/nogg plan-begin --owner
<label>` with a kebab-case label. Do not pass `--owner` in a session or T3
thread. Planning outside a session requires a linked worktree, not the main
checkout. Only the owner in that checkout may write and commit the plan or end
its lock. Validate and commit the plan as planning writer before materializing
Beads, then run `./scripts/nogg plan-end`; see [Planning](operating-model.md#planning-only).

A thread ID is an environment claim, not proof against a hostile process running
as the same user. Guards, commit checks and review are backstops, not a sandbox.
Execution agents never write `openspec/`, including by shell. See the
[security model](security-model.md).

## Delegate a Lead

For an authorized, ready Bead, have the parent run `./scripts/nogg bead delegate
<id>` and pass its complete text to `delegate_task` with `isolation:"worktree"`.
The child claims the Bead itself and adopts its worktree with `./scripts/nogg
worktree adopt --bead <id>`. It follows the handed-off task and staged test,
commit, evidence, close and task-done rules; it does not edit OpenSpec. It returns
four headings: `Commits:`, `Tests:`, `Open points:` and `PR:`. The final message
names the PR or the committed branch if not pushed, instead of a session signal.
The `Commits:` line holds the commit SHAs only, nothing else on that line. The
parent validates and records the response with `./scripts/nogg bead return
<id> --file <path>` (or `--file -` for standard input), run from the main checkout
or the Bead's worktree, not from a planning worktree. Keep progress breadcrumbs
and evidence notes on the Bead throughout.

## Schedules and cleanup

The four prompts under `templates/t3/schedules/` cover ready work, progress,
issue triage and security review. Use them with T3 `schedule_task`; they read
first, report briefly, do not merge or write OpenSpec, and start work only via
the authorized flow. They do not enable Nogging's loops.

After confirming a merge on origin, fetch and run
`./scripts/nogg worktree sweep --branch <head> --remote --apply` in the main checkout
for that task alone. Record the outcome and any holds on the Bead. The sweep can delete
the merged remote branch while T3 still holds the clean checkout. It retains the local
branch and record until T3 releases the directory. Use T3's worktree cleanup settings
and repeat after release. See [After a merge](worktree-workflow.md#after-a-merge).
A T3 thread does not become a Nogging session: the session supervision, session signals,
session wake and loops of 3.x stay session-based and are not used by the chat flow below.

## Orchestrating in T3

The Product Owner works mostly in one orchestrator chat. It opens Planner and Lead chats, the Product
Owner can step into any of them, and T3 manages the chats; Nogging adds no session manager, watcher
or timer for them. The roles are the ones of [the operating model](operating-model.md): the
orchestrator writes no `openspec/` and no code and integrates only after an independent review and green
CI, a planner owns `openspec/` under the planning lock,
a Lead works one claimed Bead, review comes before merge, and only the Product Owner signs an
acceptance report. In this section `nogg` is `./scripts/nogg`, run from the main checkout.

What T3 0.1.17 does here was read from its tool schemas. Two points are **not proven live yet**:
whether a question in an `async` child wakes its parent, and whether the deny rules below hold inside
every T3 chat. A live acceptance run of chat orchestration on the delivery host checks both; until its
report is committed, treat neither as fact.

### Open the orchestrator chat

The Product Owner opens it by hand, once, in T3: in the project folder, titled `Orchestrator`, in
**Full access** with the default interaction mode (T3 then runs the worktree setup script for the
children), on Claude Opus 5.6 with high effort, with the first message `Follow
.nogging/templates/t3/roles/orchestrator.md`. From a shell this is `t3 thread start . --title
Orchestrator -` with that message on standard input. The role file is at most 60 lines and points to
`AGENTS.md`, the planning skill and this page instead of copying them. Nogging adds no command that
starts it. A second orchestrator chat is not stopped by anything: keep to one.

### Open a planner or a Lead chat

The orchestrator first checks `develop` out in the main checkout and brings it current (`git fetch`
and a fast-forward), because a child's worktree starts from the parent's commit. It runs `nogg
recover` and opens one planner at a time, and none while a planning lock is held. It then calls
`delegate_task` once per child with the printed text of the hand-off command, unchanged:

| Field | Planner child | Lead child |
| --- | --- | --- |
| `task` | `nogg plan delegate <brief-bead> <planning-id> <description>` | `nogg bead delegate <id>` |
| `title` | `Planner <planning-id>` | `Lead <bead-id>` |
| `role` | `design` | `implementation` |
| `isolation` | `worktree` | `worktree` |
| `mode` | `async` | `async` |

The planner's brief stays a Bead; `nogg plan delegate` prints its description and notes. The child
adopts its worktree first (`worktree adopt --plan <planning-id> <description>` or `--bead <id>`) and
runs `./scripts/nogg t3 setup` by hand when T3 skipped the setup script. It does the rest as the
hand-off says; a Lead claims its Bead itself. The orchestrator ends its turn. A writing child is
never `shared`, and the orchestrator never edits a child's worktree.

### Models per tier

Every task keeps its tier tag. The orchestrator chooses the `delegate_task` `target` from the table
in its role file and copies the tier and the target into the Bead note; there is no `nogg route` or
`routing=` line in a T3 chat. Children use the Claude provider.

| Tier | Model | Effort |
| --- | --- | --- |
| `routine` | Claude Sonnet 5.6 | low |
| `standard` | Claude Sonnet 5.6 | high |
| `complex`, every planner, the orchestrator chat | Claude Opus 5.6 | high |

A retry after a failure resumes the same child once, one tier up, with its model set by `t3 thread
configure`; the Product Owner can also change a running chat's model in T3. A Codex chat is not used for a child until that live run shows that T3's
Codex adapter loads `.codex/rules/nogging.rules`.

### How a result returns

T3 wakes the orchestrator chat when a child ends; it never polls. It reads the result once with
`task_status` (or `t3_thread_read`), writes it to a file in its scratch space and records it from the
main checkout, with `nogg bead return` for a Lead and `nogg plan return` for a planner:

```sh
./scripts/nogg bead return <id> --file <path>
./scripts/nogg plan return <brief-bead> --file <path>
```

A Lead returns `Commits:`, `Tests:`, `Open points:` and `PR:`. A planner returns exactly `Change:`,
`Commits:`, `Beads:` and `Open questions:`, with no text before the first heading; its `Commits:` and
`Beads:` lines hold SHAs and Bead IDs only. A refusal names the wrong part and writes nothing; the
orchestrator sends that reason to the child once with `t3_thread_send`, which starts a new turn in the
same thread and worktree. The orchestrator integrates a Lead's branch only after an independent
review without a blocking finding and green CI. The review is a separate `delegate_task` child with
`role: "review"` and its own worktree, never the Lead's own chat, or the pull-request review; a pull
request that needs the Product Owner's judgement is theirs to merge. Acceptance stays with the Product Owner: the orchestrator never fills `Signed-off-by:`.

### Short helpers

When delegating a single read-only lookup, check or independent review, mark it as one-shot
in your launch note with its purpose and exact child ID. Keep Planner and Lead threads, longer
investigations, PR owners and conversations the Product Owner has entered. Never infer scope
from age, title, size or inactivity. On the completion wake:

1. Check that the helper succeeded. Save the result and any findings on the parent task with
   `nogg bead progress <id> "<summary>"`. Leave the thread visible on a failed write, a finding
   needing follow-up, another turn, an owner message or any uncertainty.
2. Read `t3_thread_read` for that direct child. Pass just its fresh `thread` object on standard
   input to `./scripts/nogg orchestrator child <child-id> --host t3 --short --accepted`.
   Use the ID from delegation. The command checks `T3CODE_THREAD_ID`, ownership, completion,
   holds, pending tasks and PR links. An idle provider subagent also needs a settled result.
   A missing parent identity, missing completion proof or an error means keep.
3. On `archive` immediately call `t3_thread_organize` with `action: "archive"` and that
   `threadId`. Read it back once and record the outcome on the Bead, including a refusal or
   a failed confirmation. Stop if anything changed. Never delete a thread, scan old chats
   for candidates or write to T3's data files. Archiving leaves history available.

This is the T3 action for the [shared rule](operating-model.md#short-helpers).
Archive and worktree removal are separate. T3 owns its directories even after archive.

### A child that asks, fails or does not return

- **It asks.** The child asks in its own chat. The orchestrator answers with `t3_thread_send` only
  when the Product Owner's instructions settle the answer; otherwise it tells the Product Owner here
  which child asks what, as plain numbered text, and they answer here or in the child. Whether an
  `async` child's question wakes the parent is not proven yet.
- **It fails or is interrupted.** The orchestrator reads the child's last messages, records a
  `progress:` line with `nogg bead progress <id> "<text>"` and tells the Product Owner. It sets the model
  one tier up with `t3 thread configure` and resumes the same child once with `t3_thread_send`, so
  committed work in that worktree is kept; a second failure goes to the Product Owner.
- **It never returns.** Nothing times out. When the Product Owner asks for the status, the
  orchestrator reads `task_status` once per open child. It uses `task_cancel` only on their word and
  then records a `progress:` line; the worktree and its commits stay for `nogg recover`.

A planner chat cannot run `nogg bead progress` from its planning worktree: it records its progress with
`bd update <id> --append-notes "progress: <text>"`.

### Enter a running child

The Product Owner can open any child's chat in T3 and write into it; T3 delivers the message as the
child's next turn, or as the answer to a pending question. The child treats it as the Product Owner's
instruction for its task, records one `progress: owner: <what was asked>` line on its Bead and names
the instruction under `Open points:` (a planner: `Open questions:`) in its return. The hard rules
still hold: an owner message does not make a Lead write `openspec/` or a planner write code. The
orchestrator does not steer a child the Product Owner is talking to; the newest instruction of the
Product Owner wins, and on a conflict the orchestrator asks.

### Guards in a T3 chat, and their limits

The tracked `.claude/settings.json` (merged into a target's file by `init` and `update`) gives every
Claude chat the same guards, with the limits stated:

| Guard | How it holds | Limit |
| --- | --- | --- |
| `openspec/` writes | the `PreToolUse` hook, the pre-commit hook and `scripts/check-openspec-writes` in CI | a shell write is caught at commit and in CI, not at the write |
| Command floor | tracked `Bash(...)` deny rules, the list `scripts/floor-parity.test.sh` checks | a prefix match: a script the agent writes is not seen |
| Credentials | `Read` and `Edit` denies for `~/.t3/userdata/**`, the Nogging bytecode key and a leftover `.nogging/state/console/**`; there is no `Write` rule, because Claude Code reports `Write(...)` as never matching | `cat` of a secret through Bash is not seen; that `Edit` also stops the `Write` tool is not shown by a test here |
| Branches and commits | commit-msg, pre-commit and pre-push hooks, CI, branch protection | unchanged |

This is not a sandbox: a T3 chat has no `openspec/` mount fence and no network or filesystem sandbox,
and a thread id is an environment claim. The hooks, CI and review are the backstop. Whether the deny
rules apply inside a chat T3 starts is not proven live yet.

### What no longer holds

Compared with the `nogg-orchestrator-<slug>` session of 3.x, the orchestrator chat has:

- no singleton lock: T3 does not stop a second orchestrator chat, so the role says one;
- no systemd keep-alive and no `claude --continue` resume by Nogging: T3 keeps the chat and its
  history, and `t3 up` and `t3 pair` replace Remote Control;
- no `FULL-ACCESS` profile: the chat has T3's Full access plus the tracked denies, so the command
  floor now holds for it too;
- no session records, `session list`, usage attribution, dispatch digest, wake or keep-warm;
- no `/orchestrate takeover`: a planning task is always a planner child, and a code task a Lead child
  or the Product Owner in a chat of their own;
- the rule to orchestrate only rests on the role text and the guards above, not on a profile.
