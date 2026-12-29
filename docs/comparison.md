# How Nogging compares

Nogging combines OpenSpec and Beads. Each agent has a role and a write boundary.
Task IDs connect the approved plan to Beads. Bead IDs connect each task to its Git commits.

The examples below were checked against the linked upstream documentation
on 2026-12-29. They describe the parts of each tool that overlap with Nogging.

## At a glance

| Tool | Where to start | What Nogging adds or connects |
| --- | --- | --- |
| [Spec Kit](https://github.com/github/spec-kit) | Choose a workflow to turn requirements into implementation tasks. | Nogging uses OpenSpec for its plan and maps task IDs to Beads. |
| [OpenSpec](https://github.com/Fission-AI/OpenSpec) | Review a change’s proposal, design, spec changes and tasks. | The planning lock controls edits. Materialization creates executable work. |
| [Beads](https://github.com/gastownhall/beads) | Inspect tasks, owners, dependencies and ready work. | OpenSpec task IDs connect the plan to Beads. Bead IDs connect tasks to commits. |
| [Claude Code subagents](https://code.claude.com/docs/en/sub-agents) | Delegate a focused job with its own context and tools. | Nogging defines what the reviewer can do and how the Lead returns evidence. |

## spec-kit

[Spec Kit’s spec-driven workflow](https://github.com/github/spec-kit) includes
`/speckit-specify`, `/speckit-plan`, `/speckit-tasks` and `/speckit-implement`.
Nogging follows a similar progression using its own [operating model](operating-model.md).
Its planner commits OpenSpec tasks before handing them to Leads through Beads.

## OpenSpec alone

[OpenSpec](https://github.com/Fission-AI/OpenSpec) groups a change’s requirements,
design and `tasks.md` for review and supports archiving changes. In Nogging, the
planner assigns stable task IDs and names blockers. On `develop`, `nogg materialize`
creates or reconciles Beads. Closing a Bead leaves the plan intact. The
[sync audit](commands.md#sync) reports mapping problems.

## Beads alone

[Beads](https://github.com/gastownhall/beads) stores issues and dependencies in
Dolt. Use `bd ready` to find unblocked work and `bd show <id>` to inspect it.
Nogging adds a [planning and execution boundary](architecture.md#the-openspec-write-boundary)
and conventions for recording checks and linking commits. See
[Inspiration and related projects](https://github.com/JoMe92/nogging#inspiration-and-related-projects).

## Plain Claude Code subagents

[Claude Code subagents](https://code.claude.com/docs/en/sub-agents) have separate
context, instructions and tool permissions. Nogging uses one as an advisory
code reviewer. The Lead owns the Bead, tests and commit. Other runtimes provide
different ways to involve a reviewer, as listed in [Agent capabilities](agent-capabilities.md).

## Choosing

- You want specs only: use OpenSpec or spec-kit.
- You want an agent-native issue tracker only: use Beads.
- You want one agent with helpers inside a single Claude Code session: use
  subagents.
- You want several agents, possibly from different vendors, to work one repo
  from an approved plan with enforced roles and Git evidence: that is Nogging.

Back to the [README](https://github.com/JoMe92/nogging#readme) or the [documentation index](index.md).
