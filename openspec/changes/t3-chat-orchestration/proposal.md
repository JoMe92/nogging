# The orchestrator is a T3 chat and opens Planner and Lead chats

## Why

On 2026-12-23 the Product Owner ordered (Bead SPEC-9nrk5.1, epic SPEC-9nrk5): the orchestrator
is a T3 chat, it opens new T3 chats for a Planner or a Lead, the Product Owner can step into any
of them, roles and hand-offs stay as they are today, and session management runs entirely in T3.
This must be planned and proven live before stages 3 and 4 of the 4.0 rebuild delete the
orchestrator and session code.

Read on 2026-12-23 (T3 0.1.17 `--help` and the tool schemas bundled in the `t3` binary, the
`t3-foundation` change and its rerun report `docs/acceptance/2026-12-22-t3-foundation-rerun.md`):

- `delegate_task` starts a child thread that gets only its `task` text. It takes a `title`, a
  `role` (`implementation`, `research`, `review`, `design`, `test`, `general`), a `target`
  (provider instance, model and options such as `effort`), `isolation: "worktree"` (a new checkout
  from the parent's commit) and `mode` (`async` by default; `wait` lasts at most 45 seconds and a
  question or approval ends it). Its description says: "Completion wakes this thread. Do not wait
  on it or poll it." `task_status` reads the result and `task_cancel` stops the child.
- The child is an app-owned thread with its own id. `t3_thread_send` reaches it: a busy thread
  gets the message as its next turn, a thread waiting on a question gets it as the answer, and a
  finished child starts a new task in the same thread. A child cannot run in a runtime mode above
  its parent's.
- `t3 thread start` prints a thread id; with `--wait` it blocks and exits 2 when the agent waits
  for an answer. Nothing wakes another thread when it ends.
- The `t3-foundation` rerun proved, in T3 0.1.17 with the Claude provider, that the
  `openspec/` hook in the tracked `.claude/settings.json` refuses a second thread, that a
  `delegate_task` child adopts its worktree, commits, runs `task-done` and returns a report
  that `nogg bead return` accepts, and that cleanup leaves T3's directories alone.
- The command floor (`rm -rf`, `sudo`, `dd`, `mkfs`, `shutdown`, `reboot`) and the credential
  read denies come from Nogging's session launch profiles only. A T3 chat is not a Nogging
  session, so today it gets neither; the tracked project settings carry only the `openspec/` hook
  and the session-start hooks.
- No hand-off or return exists for a planner child; `nogg bead delegate` covers a Lead only.

## What changes

- A Claude chat in T3 refuses the command floor and reads of Nogging's and T3's secret files,
  because the tracked project settings carry them; `init` and `update` merge them into a
  consumer's `.claude/settings.json`.
- `nogg plan delegate <brief-bead> <planning-id> <description>` prints the task text for a planner
  child, and `nogg plan return <brief-bead> --file <path>|-` checks the planner's return (the
  planning commits on local `develop`, the materialized Beads, the open questions) and records it.
- One short orchestrator role for a T3 chat, installed with the T3 templates, and one line in each
  hand-off for a Product Owner who writes into a running child. `docs/using-with-t3.md` describes
  the whole flow.
- A live proof on the delivery host: the orchestrator chat opens a planner chat and a Lead chat,
  both return, and the Product Owner writes into a running child as a marked owner step. The report
  stays unsigned.
- A gate: stages 3 and 4 of SPEC-9nrk5 start only after that proof.

Nogging builds no session management of its own: T3 starts, lists, stops and resumes chats and
keeps their history. Nothing is removed in this change.

## Capabilities

### New Capabilities

- `t3-chat-orchestration`: the guard settings in every chat, the planner hand-off and return, the
  orchestrator role, owner entry into a child, and the live proof with its gate.

## Out of scope

Removing the old orchestrator, loops, wake, dispatch and session code (stages 3 and 4), the
documentation rewrite and the diagrams (SPEC-9nrk5.2), and the specialist agents (owner decision
open, TASK-LIS-005). No feature for dispatch, loops or session wake (feature freeze).

## Impact

`.claude/settings.json`, `bin/lib/merge.js`, `scripts/nogg`, a new planning hand-off module under
`scripts/lib/`, `scripts/lib/bead_cli.py` (one hand-off line), `templates/t3/`, `bin/lib/manifest.js`,
`scripts/instruction-budget.test.sh`, `docs/using-with-t3.md`, `docs/security-model.md`,
`docs/commands.md`, `docs/acceptance/`. Overlaps with `lean-instruction-set` (TASK-LIS-003 prompts,
TASK-LIS-004 skills) are Beads dependencies (design Decision 8).
