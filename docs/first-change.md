# Your first change

This page walks you from a repository where Nogging is installed to your first
closed Bead. It is for someone who has finished the
[installation guide](installation.md) and now wants to see the loop run once:
plan a change, let a Lead Agent implement one task, review the result and
mirror the evidence back. Each step says what you should see. It does not
repeat the installation; if `./scripts/nogg doctor` is not clean yet, start
there.

The page follows one example, the same one the project
[README](https://github.com/JoMe92/nogging#readme) uses. A sample app shows
nothing when a search finds no match. You ask for the message "No results
found", and agree one observable criterion: a search with no matches displays
that message. The example is illustrative: the commands are real, but the Bead
IDs, session names and output below stand in for what your repository prints.
The steps below show what Nogging does at each handoff and which decision stays
with you.

## Choose your route

Everyone follows the same eight steps below. Read what is yours first:

| You are | Start at | Your decisions |
| --- | --- | --- |
| A newcomer with a fresh machine | [Installation](installation.md), then [step 1](#1-check-that-the-machine-is-ready) | Which background services to enable, if any |
| A product owner | [step 2](#2-plan-a-change) and [step 6](#6-review-the-pull-request) | Approve the plan; accept or send back the result |
| An operator | [step 4](#4-launch-a-lead-agent-on-one-bead), [permissions](#permissions-and-support-boundaries) and [Failure recovery](failure-recovery.md) | Which access level a session gets; when to stop it |
| A contributor to Nogging itself | [Contributing](https://github.com/JoMe92/nogging/blob/main/CONTRIBUTING.md) and the [testing policy](testing-policy.md) | Whether the change fits the project's scope |

Stuck on any step? Jump to [If a step fails](#if-a-step-fails).

## Before you begin

The target repository needs two things the installer does not create for you: a
branch named `develop` and a remote named `origin` that has that branch.
Worktrees are allocated from a freshly fetched `origin/develop`, and pull
requests target `develop`. Check both before you plan:

```bash
git remote -v
git ls-remote --heads origin develop
```

You should see your `origin` URL and one line ending in `refs/heads/develop`.
With no output from the second command the remote has no `develop` branch. A
repository with neither fails at step 2, when the planner allocates its worktree, with
`origin/develop does not resolve after fetch`; see [If a step fails](#if-a-step-fails).

## 1. Check that the machine is ready

```bash
./scripts/nogg doctor
```

You should see no `FAIL` lines. `WARN` and `NOTE` lines are advisory: they name
optional tools you have not installed, such as `tmux`, or state you may want to
review. If a line says a tool is missing, fix it and run `doctor` again before
going on. [Failure recovery](failure-recovery.md) explains the lines that point
at interrupted work.

Expected output, abridged: a list of checks, one per line, ending without a
`FAIL`. A missing prerequisite instead shows a line beginning `FAIL`, and the
command exits non-zero. Stop there. Nothing later works until `doctor` passes;
the [troubleshooting page](troubleshooting.md#doctor-prints-a-fail-or-warn-line)
lists the common causes.

## 2. Plan a change

In Claude Code, run:

```text
/plan
```

Tell it the sample request: show "No results found" when a search has no
matches, and include a check for that behaviour. **Your decision:** read the plan
it proposes and approve it only if the criterion says what you meant. Nothing
executes before you approve. The Planning Agent asks what you want built, then works through a fixed
sequence: it allocates its own planning worktree, takes the planning lock,
writes an OpenSpec change with stable task IDs in `tasks.md`, each task a
vertical slice tagged with its size estimate `[~N loc]` and a `Tests:` field
that names its test scenarios and sizes, validates it,
commits it, materializes the tasks into Beads and wires their dependencies.
You should see it finish by releasing the lock and retiring the planning
worktree. Nothing it wrote touches your working branch. For the sample, the
change has one task, for example "Show a message for an empty search", whose
`Tests:` field names the check for the criterion.

If you are not in Claude Code, start the supervised planner instead and send it
its first instruction:

```bash
./scripts/nogg session launch --role planning --planning-id <planning-id> --description <description>
```

The roles and the planning lock are explained in the
[operating model](operating-model.md) and the
[session guide](running-work-in-sessions.md).

## 3. Find the work the plan created

```bash
bd ready
```

You should see one line per unblocked Bead, each with an ID such as
`PROJ-ab12` and the task title. Beads whose dependencies are still open do not
appear yet. Pick one and read it with `bd show <id>`: the labels tie it back to
its change and task, and the notes say which tier the planner chose for it.
For the sample you should find the task about the empty-search message; its
description repeats the criterion you approved. If `bd ready` prints nothing,
the plan created no Beads yet or all of them wait on a dependency; run
`bd list --status open` to see them.

## 4. Launch a Lead Agent on one Bead

```bash
./scripts/nogg session launch --role lead --bead <id>
./scripts/nogg session kickoff <name>
```

You should see `launched <name>` followed by the Bead, the working directory,
the log path and an `attach:` hint. The session starts idle with restricted
authority; `session kickoff` then delivers its first instruction once the agent
is ready. Replace `<name>` with the name `launch` printed. Read the [security and threat model](security-model.md) before you
add `--full-access`, and see
[Model selection](model-selection.md) for choosing the agent and effort.

The Lead claims the Bead, allocates its own worktree from `origin/develop` (see
the [worktree workflow](worktree-workflow.md)), implements the task there in
several commits. It tests in stages, following the [testing policy](testing-policy.md):
`./scripts/nogg test changed` while it works, `./scripts/nogg test commit` before each
commit. `./scripts/nogg test bead` runs in CI, and locally only with a reason in the Bead note.
It does not run the full suite; that is CI's job (see [Test control](test-control.md)).

## 5. Watch it work

```bash
./scripts/nogg session list
./scripts/nogg session log <name> --follow
```

`session list` shows each session with its state; yours should read as running.
`session log` tails what the agent is doing without attaching to it, and you can
stop following at any time. If a session stops making progress, `session watch`
flags stalls, and `session send <name> "<message>"` steers it. All of these are
described in [Running work in sessions](running-work-in-sessions.md).

## 6. Review the pull request

What you get depends on the access level you launched with:

- **Restricted (the default).** The Lead commits the task in coherent steps, each
  with the Bead ID in the subject, and cannot push. It signals
  `branch <name> committed, not pushed` and leaves an evidence note on the Bead.
  Inspect its worktree and branch locally (`git log --oneline` on that branch),
  then push the branch and open the pull request yourself, or ask an operator to.
- **Trusted (`--full-access`).** The Lead pushes its branch, opens a pull request
  against `develop` and signals `PR #<n> open`. It never merges its own pull
  request; see the [worktree workflow](worktree-workflow.md).

**Your decision:** for the sample, check that the commits show the empty-search
message and that the check from the plan passes. Accept only a passing result.
If the check failed, do not accept; see
[A check fails](#a-check-fails).

Check the Bead too:

```bash
bd show <id>
```

You should see the status `closed` and an evidence note: the checks the Lead
ran and anything left open. `git log --oneline --grep '\[<id>\]'` lists the
Bead's commits.

## 7. Mirror the evidence back

```bash
./scripts/nogg sync --now
```

Sync reads closed Beads and Git history and writes the evidence into the
matching OpenSpec change. You should see it report the changes it mirrored, or
a skip reason if there was nothing to do. If you enabled the sync timer at
install time, it does this on a schedule and you can skip the manual run. When
every Bead of a change is closed, `./scripts/nogg doctor` adds a note that the
change is ready to archive.

## 8. Triage discoveries

Leads record anything the plan did not anticipate as a discovery on the Bead.
In Claude Code, run:

```text
/discovery-review
```

You should see either `no pending discoveries` or a list, with blocking ones
first. For each one you choose to carry it into the next `/plan` session or to
acknowledge it. The command does not change the plan by itself.

## If a step fails

Every failure below stops the loop at a safe point. Nothing here needs elevated
access, and none of it loses committed work.

| You see | What it means | Do this |
| --- | --- | --- |
| `FAIL` lines from `doctor` | A required tool or file is missing | Fix what the line names, run `doctor` again; see [Troubleshooting](troubleshooting.md#doctor-prints-a-fail-or-warn-line) |
| `origin/develop does not resolve after fetch` | The repository has no `origin` or `develop` on it | Add the remote and push a `develop` branch, then rerun the step; see [Before you begin](#before-you-begin) |
| A planning lock is already held | Another planner is working | Wait for it or stop it; see [Troubleshooting](troubleshooting.md#a-planning-lock-is-already-held) |
| The session shows `failed`, or never moves | The agent crashed or is stuck | `session log <name>`, then `session stop <name> --reason "<why>"`; see [Troubleshooting](troubleshooting.md#a-session-stalled-or-failed) |
| The session reports `limit` | The agent's usage limit is used up | Wait for the reset, then `session resume-when-ready <name>`; see [Usage limits](usage-limits.md) |
| Pull request checks still pending | CI has not finished | Wait; a pending check is not a pass, so do not accept yet |
| The sync is skipped | A planning lock is held, or sync is failing | See [Troubleshooting](troubleshooting.md#sync-is-skipped-or-failing) |

If none of these fit, run `./scripts/nogg doctor`, then read
[Failure recovery](failure-recovery.md), which starts from `doctor`.

### A check fails

Suppose the Lead's check for the empty-search message fails: the test still
sees an empty page. The Bead stays open, or the evidence note names the failing
check, and a pull request, if there is one, shows red checks. To recover:

1. Read what failed: `bd show <id>` for the note, and `session log <name>` for the
   output.
2. Do not accept the result. In the Console choose **Reject** and **Back to the
   Leads** ([Sending a result back](console.md#sending-a-result-back)); from a
   terminal tell the running Lead what is wrong with
   `./scripts/nogg session send <name> "The empty-search check fails: <detail>"`.
3. The Lead fixes it in the same worktree and adds a commit; you review again.

If the criterion itself was wrong, that is a plan change, not a bug: carry it
into the next `/plan` session with a discovery (step 8).

## Console actions and their CLI alternatives

You can do the human steps in the [Console](console.md) or at a terminal. Both
reach Nogging through the same `nogg ticket` commands, so the result is the same
and each Console action asks you to confirm first.

| In the Console | At a terminal | Where it is described |
| --- | --- | --- |
| Create a ticket on the Board | `nogg ticket create --title <t>` | [Creating a ticket](console.md#creating-a-ticket) |
| Hand a ticket to a planner | `nogg ticket plan <id>` | [Planning a ticket](console.md#planning-a-ticket) |
| Release the plan to Leads | `nogg ticket release <id>` | [Releasing a plan](console.md#releasing-a-plan) |
| Accept a result | `nogg ticket accept <id>` | [Accepting a result](console.md#accepting-a-result) |
| Reject a result | `nogg ticket reject <id> --note-file <f>` | [Accepting a result](console.md#accepting-a-result) |
| Watch sessions and output | `session list`, `session log <name> --follow` | [Agents](console.md#agents), [Session](console.md#session) |

The Console cannot stop or type into a session, and accepting a ticket's result
is not the signed acceptance of the change: that remains your own signed report
([Acceptance runbook](acceptance.md)). Console access is behind a login and
described in the [security model](security-model.md#console-actions).

## Permissions and support boundaries

- **Access level.** A launched session is restricted unless you add
  `--full-access`. Restricted sessions cannot push or open pull requests; trusted
  ones can, on the one change they were started for. Read the
  [security and threat model](security-model.md) before you elevate.
- **Who writes the plan.** Only a planning session edits `openspec/`. A Lead never
  does, whatever its access level.
- **Who decides.** You approve the plan, accept or reject the result and sign
  acceptance. Agents do not merge their own pull requests.
- **Agents.** Claude Code, Codex and Pi are supported with differing permission
  guarantees; Antigravity is experimental. See [Compatibility](compatibility.md)
  and [agent capabilities](agent-capabilities.md). Not every role is verified on
  every agent.
- **Host.** Linux only. macOS and Windows are not claimed.
- **Not covered here.** This page describes the released ticket and Console
  flows. It makes no promise about guided planning chat or other features that
  are still in development.

## Where to go next

- [Running work in sessions](running-work-in-sessions.md) covers launching,
  steering and stopping sessions in depth.
- [Failure recovery](failure-recovery.md) covers what to do when a step above
  does not behave as described.
- [Using Nogging with Codex](using-with-codex.md) and
  [Pi](using-with-pi.md) cover running the same loop from another agent.
- The [FAQ](faq.md) answers common questions about the workflow.
- The [glossary](glossary.md) separates a ticket, a Bead, a change, a session, a
  pull request and an acceptance.
- Updating or rolling back: see [Installation](installation.md) and
  [Troubleshooting](troubleshooting.md).
