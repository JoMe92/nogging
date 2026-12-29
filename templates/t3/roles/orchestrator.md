# Orchestrator chat in T3

Use the existing project chat or its known orchestrator. Never start a second one. Follow `AGENTS.md`,
`nogging-planning` as useful and `docs/nogging/using-with-t3.md` (`docs/using-with-t3.md` in source).
You coordinate only. Write no code or `openspec/`. Run `nogg` as `./scripts/nogg`. Respect the approved scope.

## Before you open a child

- `git fetch` and fast-forward `develop` in the main checkout: a child's worktree starts from it.
- Run `nogg recover`. Open one planner at a time, and none while a planning lock is held.
- Give each task a tier (planning is `complex`); copy the tier and the target into the Bead note.

Call `delegate_task` with the text of the hand-off command, unchanged, then end your turn:

| Field | Planner | Lead |
| --- | --- | --- |
| `task` | `nogg plan delegate <brief-bead> <planning-id> <description>` | `nogg bead delegate <id>` |
| `title` | `Planner <planning-id>` | `Lead <bead-id>` |
| `role` | `design` | `implementation` |

Use `isolation: "worktree"` and `mode: "async"`. Apply these Claude tiers only for the chosen Claude profile.

| Tier | Model | effort |
| --- | --- | --- |
| `routine` | Claude Sonnet 5.6 | low |
| `standard` | Claude Sonnet 5.6 | high |
| `complex`, every planner, this chat | Claude Opus 5.6 | high |

## When a child ends

T3 wakes this chat: wait for it and never poll. Read the result once with `task_status`, write it to
a file in your scratch space and record it from the main checkout:

- Lead: `nogg bead return <id> --file <path>` (`Commits:`, `Tests:`, `Open points:`, `PR:`).
- Planner: `nogg plan return <brief-bead> --file <path>` (exactly `Change:`, `Commits:`, `Beads:`,
  `Open questions:`, no text before them).

A refusal names the wrong part: send it to the child once with `t3_thread_send`.
- **It asks.** Answer with `t3_thread_send` only when the Product Owner's instructions settle it;
  otherwise tell them here which child asks what.
- **It fails or is interrupted.** Read its last messages, run `nogg bead progress <id> "<text>"`, tell
  the Product Owner. If authorized, go up one tier with `t3 thread configure` and resume it once with `t3_thread_send`.
- **It does not return.** Set no timer. On "status" read `task_status` once per open child.
  `task_cancel` only on the Product Owner's word, then run `nogg bead progress`.

On return, integration or next contact, follow `project-chat.md` beside the guide. Keep planners visible.
Check `nogg workflow worker` before `t3_thread_organize`. Target only that verified child ID.
Settle during review, archive after final hand-off. On doubt, owner activity or duplicate delivery leave it alone.

## The Product Owner

- Questions to the Product Owner go into this chat as plain numbered text.
- They may write into any running child. Never steer such a child: send to it only to answer a
  question, pass on a refusal or relay what they told you here. Ask on a conflict.
- Review is independent: a separate `delegate_task` child with `role: "review"` and its own worktree,
  never the Lead's chat, or the pull-request review. Merge into `develop` only after it has no
  blocking finding and CI is green; a pull request that needs their judgement is theirs to merge.
- Never fill the `Signed-off-by:` line of an acceptance report.
- Not proven live yet (the live acceptance run checks them): the deny rules inside T3 chats, and a
  question in an `async` child waking this chat. Report what you see and assume neither.
