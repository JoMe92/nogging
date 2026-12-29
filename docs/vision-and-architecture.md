# Vision and architecture

Suppose an empty search should show “No results found”. Before a Lead starts,
the owner should be able to check the agreed wording. During implementation
they should be able to see who is working on it. Afterward they should be able
to find the diff and the test, even if the original conversation is gone.

## Goal

Nogging keeps those answers in three places. The planner records the requirement
and its test in OpenSpec. Beads records the assignment and current status. Git
records the implementation. A task ID joins the first two. A Bead ID in the
commit subject joins the last two.

[Explore the architecture diagram and text version](guide-diagrams.md#tool-map) or open the
[architecture reference](architecture.md) for the exact checks and state files.

## Architecture as built

### From agreement to a pull request

| Step | What changes | How to check it |
| --- | --- | --- |
| Agree | The planner writes the requirement, task, checks and dependencies in its locked worktree. | Review the plan diff. For the example, the criterion names the exact message and the empty result condition. |
| Materialize | The committed change supplies an epic and one Bead per task. The planner’s `Depends on:` fields supply the blocking edges. | `bd ready` shows available work. `bd show <id>` shows the chosen task. |
| Implement | One Lead claims the task, adds the message and test on its branch, and commits with the Bead ID. | Inspect the diff, the test and `./scripts/nogg bead checks <id>`. |
| Close | The Lead records evidence, closes the Bead and runs `task-done`. | Read the status in Beads. On `develop` the task row stays unchanged. |
| Integrate | After independent review and passing CI, the approved branch can reach `develop`. | Check the pull request. Confirm release separately against a tag. |

A failing test goes back to the Lead. A disputed criterion goes back to planning
as a [discovery](operating-model.md#discoveries). Only the Product Owner signs
[acceptance](acceptance.md).

### Two ways to coordinate work

- **[T3 Code](using-with-t3.md).** The owner opens the orchestrator chat and can
  enter any planner or Lead chat. T3 creates each writing child’s worktree.
  Nogging checks it, records its adoption and verifies the returned evidence.
  See the [chat diagram](guide-diagrams.md#t3-code-workflow) and the
  [limits of the live evidence](using-with-t3.md#orchestrating-in-t3).
- **[Supervised sessions](running-work-in-sessions.md).** Launch, kick off and
  monitor named agents with the CLI. Nogging stores records and logs on the host.
  Use tmux or experimental herdr for workers. The optional session orchestrator
  always uses tmux. Session signals, wake and scheduled loops belong to this path.

Both paths can run independent Leads concurrently. Each writer needs a separate
checkout. Only one planner can hold the canonical lock. The reviewer returns
findings to the Lead. See the [communication model](guide-diagrams.md#communication-model).

### The bridge: `scripts/nogg`

The Node installer places a shell/Python launcher and its modules in the
target repository. The CLI checks the planning lock and mappings, allocates or
adopts worktrees, and exposes task context, checks and recovery. The optional
30-second sync timer runs the same mapping audit available on demand. On
`develop`, the audit records local health, skips and failures. It makes no
commit, edits no task and never closes a Bead. Remote Dolt replication is a
separate opt-in operation.

### The write boundary

A Lead reads the approved task and edits implementation files. A planner can
change OpenSpec only while holding the lock for that checkout. The installer
has a narrow exception for the first scaffold. Runtime guards and Git hooks
check different operations. CI checks the resulting branch and commit history.
Their [limits](security-model.md) matter when choosing the agent and access level.

### Distribution: the installer

Use a [tagged release](installation.md). The installer copies managed files,
writes missing scaffolds, merges settings and can render repository-specific
systemd units. An update preserves a locally edited managed file and puts the
incoming version beside it unless you explicitly request an overwrite.
[Compatibility](compatibility.md) separates the bootstrap pins from the
development toolchain. The [v3.69.0 architecture](https://github.com/JoMe92/nogging/blob/v3.69.0/docs/architecture.md)
describes the older task ticks and execution log.

## Status

Follow [Your first change](first-change.md) for commands, [Operating model](operating-model.md)
for role boundaries and [Failure recovery](failure-recovery.md) for interrupted work.
Linux is the supported host. Antigravity and herdr remain experimental.
