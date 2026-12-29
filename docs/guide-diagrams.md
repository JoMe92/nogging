# Guide diagrams

Choose a question below. Each picture opens at full size and has a text version.
The workflow describes `develop`. For the installer tag, use the
[release documentation](https://github.com/JoMe92/nogging/tree/v3.69.0/docs).

- [How do I start?](#quick-start)
- [How does one task reach review?](#daily-workflow)
- [Who can change what?](#communication-model)
- [Where do I look for the plan, status or code?](#tool-map)
- [How do the T3 chats work together?](#t3-code-workflow)

## Quick start

[![From a Linux Git repository to a reviewed first change in five steps.](brand/guide-quick-start.png)](brand/guide-quick-start.png)

1. Check the [Linux host and tools](compatibility.md). Worktrees need a reachable `origin/develop`.
2. Pick **one** [installation path](installation.md). Bootstrap provisions tools and runs `init`.
   With the toolchain in place, run `init` directly. Use a release tag and start with `--no-systemd`.
3. Review the installed files and commit the payload as directed by that release.
   Run `./scripts/nogg doctor` and `./scripts/nogg validate`. Resolve failures first.
4. Ask for one observable result, such as “No results found” for an empty search.
   Review the criterion and its test, then choose the corresponding ready task.
5. Give one Lead an isolated worktree. Start with restricted access and check the message,
   test result and commit before integration. See [Your first change](first-change.md).

## Daily workflow

[![A planner commits a plan, a Lead closes a Bead, and a reviewer checks the branch before integration.](brand/guide-daily-workflow.png)](brand/guide-daily-workflow.png)

1. **Plan.** The planner holds the lock in a dedicated worktree, writes the tasks,
   checks and `Depends on:` fields, validates and commits the approved plan.
2. **Assign.** `./scripts/nogg materialize <change>` creates the epic, task Beads and
   dependency links. Read `bd ready` and `bd show <id>`. Choose a task, Lead and access level.
3. **Implement.** The Lead claims one Bead, works on its branch, runs
   [staged tests](test-control.md) and commits with the Bead ID. A reviewer can flag issues.
4. **Close.** Keep evidence on the Bead. After `bd close <id>` the Lead runs
   `./scripts/nogg task-done <id>`. The completion check and the separate
   [sync audit](commands.md#sync) leave the plan and index unchanged.
5. **Integrate.** Review the diff and CI results. Return failures to the Lead.
   A reviewed branch with green checks can merge into `develop`. Only the Product Owner
   signs acceptance. See the [operating model](operating-model.md).

## Communication model

[![The owner directs a planner and a Lead, optionally through an orchestrator. A reviewer advises the Lead.](brand/guide-communication-model.png)](brand/guide-communication-model.png)

- The **Product Owner** sets the outcome, approves the plan and signs acceptance.
  The owner can steer work directly or use an **orchestrator** to coordinate agents.
- The **planner** owns the planning lock and writes the OpenSpec requirements,
  tasks and dependencies. It creates or reconciles Beads from the committed plan.
- The **Lead** claims one Bead, implements and tests on its own branch, commits,
  records evidence and closes the Bead. It never writes `openspec/`.
- The **code reviewer** sends findings to the Lead without claiming, closing or
  committing. See [Roles](operating-model.md#roles) and the [write boundary](architecture.md#the-openspec-write-boundary).

## Tool map

[![T3 threads and supervised sessions share scripts/nogg, OpenSpec, Beads with Dolt, Git and local coordination state.](brand/guide-tool-map.png)](brand/guide-tool-map.png)

[T3 Code](using-with-t3.md) supplies linked worktrees that the child checks and adopts.
[Supervised sessions](running-work-in-sessions.md) use tmux or experimental
[herdr](using-with-herdr.md). Both use `scripts/nogg` to check ownership, validate plans
and connect the stores.

| Question | Where to look |
| --- | --- |
| What did we agree? | OpenSpec task IDs, checks and dependencies in Git. These supply the task records. |
| Who owns it and is it blocked? | `bd show <id>` reads status, claims, dependencies, discoveries and evidence from Beads backed by Dolt. |
| What changed? | Branches, tests and Git commits. The Bead ID in the subject links each commit to its task. |
| Is the checkout in use? | `.nogging/` holds locks, worktree records and local mapping health. Sync audits the mapping without committing. Follow [Failure recovery](failure-recovery.md) before removing anything. |

## T3 Code workflow

[![The orchestrator delegates to a planner and a Lead in separate worktrees, checks both returns and obtains independent review.](brand/guide-t3-workflow.png)](brand/guide-t3-workflow.png)

This is the [T3 operating procedure](using-with-t3.md#orchestrating-in-t3).
The owner can enter either child chat to answer or redirect it. Check the child
directly if a question is pending. Automatic wake on a question is unverified.

1. Open the orchestrator chat in the main checkout. Update `develop` and run `./scripts/nogg recover`.
2. Pass the output of `plan delegate` to a planner in a separate worktree.
   The planner adopts it, acquires the lock, validates and commits the plan, materializes
   tasks, fast-forwards local `develop` and releases the lock. The parent checks
   the planning commits and records the result with `plan return`.
3. After the plan returns, use `bead delegate` for a ready task.
   The Lead claims it and adopts its own worktree. It reports commits, tests,
   open points and the branch or pull request. The parent checks them with `bead return`.
4. Obtain independent review and green CI before merging the Lead’s branch. Acceptance stays with the
   Product Owner. T3 manages the chats. Nogging session timers and signals do not apply.

[Editable SVGs and rendering instructions](https://github.com/JoMe92/nogging/tree/develop/maintainers/diagrams)
