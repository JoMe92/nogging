![Nogging banner: the Nogging wordmark and the tagline "Structure for a team of agents."](docs/brand/nogging-banner.png)

# Nogging

[![Nogging validation](https://github.com/JoMe92/nogging/actions/workflows/nogging-validate.yml/badge.svg?branch=main)](https://github.com/JoMe92/nogging/actions/workflows/nogging-validate.yml)
[![Latest release](https://img.shields.io/github/v/release/JoMe92/nogging)](https://github.com/JoMe92/nogging/releases/latest)
[![License: ISC](https://img.shields.io/badge/license-ISC-blue)](LICENSE)
[![Node.js 22 or newer](https://img.shields.io/badge/node-%3E%3D22-339933)](docs/compatibility.md)
[![Works with Claude Code, Codex, Pi and Antigravity (experimental)](https://img.shields.io/badge/works%20with-Claude%20Code%20%7C%20Codex%20%7C%20Pi%20%7C%20Antigravity%20%28experimental%29-informational)](docs/compatibility.md#agent-integrations)

**Structure for a team of agents.**

Plan a change with a coding agent, give each task a clear owner, and review the commits and checks behind the result. Nogging connects OpenSpec, Beads and Git so you can pick up work across sessions. It supports Claude Code, Codex and Pi; Antigravity is experimental. The command and installed state are named `nogg`.

For example, ask for a sample app's empty search results to show “No results found”. Agree that a search with no matches displays that message, then review the plan, assigned task and test evidence before deciding whether to accept the result.

> Nogging is a **public release**. Read the [safety warning](#safety-warning)
> and the [security and threat model](docs/security-model.md) before you enable
> `--full-access` or background services.

**Choose the matching guide.** The pinned installer uses [v3.69.0](https://github.com/JoMe92/nogging/tree/v3.69.0/docs).
That release still uses the task checkbox and execution log. On `develop`, progress lives
in Beads, and you can choose [T3 Code threads](docs/using-with-t3.md) or
[supervised sessions](docs/running-work-in-sessions.md). See the [five illustrated guides](docs/guide-diagrams.md).

## Why Nogging?

- **Problem:** several agents on one repository overwrite each other and the plan. **Solution:** one [Git worktree](docs/worktree-workflow.md) and one claimed Bead per agent.
- **Problem:** an agent "fixes" the specification to match its code. **Solution:** only a planning session writes `openspec/`; execution roles are fenced out ([boundaries](#non-negotiable-boundaries)).
- **Problem:** a run dies and the state is lost. **Solution:** claims, notes and worktree records persist, with [documented recovery](docs/failure-recovery.md).
- **Problem:** "done" is a claim, not a record. **Solution:** check the evidence note in Beads and the corresponding commits and test results.
- **Problem:** an agent-written test suite grows until it takes an hour and blocks development. **Solution:** a shipped [test policy](docs/testing-policy.md) and `nogg test changed|commit|bead` with budgets, a full-suite lock and a [test report](docs/test-control.md).
- **Problem:** you use more than one agent CLI. **Solution:** the same loop for Claude Code, Codex and Pi, with Antigravity experimental.

## How it compares

Nogging builds on OpenSpec and Beads rather than replacing them. For sourced comparisons and their review date, see [docs/comparison.md](docs/comparison.md).

## Quick Guide

Try the empty-search example in a sample repository, without enabling background services. These are illustrated steps, not a pre-existing demo or test result.

1. [Install the pinned release](#install). Use bootstrap on a fresh machine or run `init` directly with the toolchain installed. Both examples skip systemd.

2. Run `./scripts/nogg doctor`; resolve missing prerequisites before proceeding ([details](#install)). Ensure the repository has a reachable `origin` with a `develop` branch before planning.
3. In Claude Code run `/plan`, request the empty-search message and criterion above, and review and approve the plan ([details](#plan-a-change)).
4. Run `bd ready` and `bd show <id>`; choose the task implementing and testing that criterion ([details](#launch-a-lead)).
5. Launch `./scripts/nogg session launch --role lead --bead <id>`, then start it with `./scripts/nogg session kickoff <name>` ([details](#launch-a-lead)).
6. Watch with `./scripts/nogg session list` and `./scripts/nogg session log <name> --follow`. If the check fails, ask the Lead to investigate; do not accept a failing result ([details](#watch-and-steer-sessions)).
7. Review the commits and passing check evidence. Restricted Leads hand off committed work without pushing; a trusted Lead can open a PR. Check the closed Bead, review the branch and run `./scripts/nogg sync --now` ([details](#close-out)).
8. Triage discoveries with `/discovery-review` ([details](#close-out)).

## Install

[![Quick start diagram: check the project, choose an installer, verify the installation, agree on a test and review the first change.](docs/brand/guide-quick-start.png)](docs/brand/guide-quick-start.png)

The diagram shows the order; the commands below are the pinned, copyable ones. [Full-size image](docs/brand/guide-quick-start.png) · [the same steps as text](docs/guide-diagrams.md#quick-start).

### Fresh machine (scripts/bootstrap)

Starting from a completely fresh machine? One pinned command provisions the
whole toolchain (Node via `nvm`, the agent CLIs, `bd`, Dolt, `git`/`tmux`/`gh`)
and runs `init`. The piped command is non-interactive. To use the wizard,
download the script first and run it from a terminal.

```bash
curl -fsSL https://raw.githubusercontent.com/JoMe92/nogging/v3.69.0/scripts/bootstrap | bash -s -- --no-systemd
```

Always pin a tagged release in that URL, never `main`/`develop`. Add
`--repo <path>` to target a different (or brand-new) repository and
`--with-pi` to also install the optional Pi coding agent CLI. Review the pinned CLI versions before rerunning bootstrap. It can replace an existing version. See
[docs/installation.md](docs/installation.md#fresh-machine-scriptsbootstrap)
for the full flag reference.

### Existing repository (npx init)

Already have Node 22+ and the rest of the toolchain? Start in a new or
existing Git repository instead. The command is pinned because the initial
distribution is GitHub-only:

```bash
npx github:JoMe92/nogging#v3.69.0 init --no-systemd
./scripts/nogg doctor
./scripts/nogg validate
```

`init` creates the Beads tracker by default and prints a readiness verdict. It
does not require a website. Remove `--no-systemd` only after
reviewing the [safety warning](#safety-warning). The unscoped npm name `nogg`
belongs to another project, so this package is private and is installed from
a GitHub tag only.

`init` copies the tool files verbatim, writes an OpenSpec scaffold only where
one is missing, and merges the guard, `.gitignore` and `AGENTS.md`
idempotently. The pinned release also manages `CLAUDE.md`. On `develop`,
Claude Code reads `AGENTS.md` directly. The installer preserves existing
OpenSpec changes and your `package.json`. It initializes Beads unless you opt out.

Refresh with `npx github:JoMe92/nogging#v3.69.0 update`; remove the managed
payload with `npx github:JoMe92/nogging#v3.69.0 remove`.

The full reference is in [docs/installation.md](docs/installation.md).

## Use it day to day

[![Daily workflow diagram: agree on tasks, choose a ready Bead, build on its branch, close in Beads and review before integration.](docs/brand/guide-daily-workflow.png)](docs/brand/guide-daily-workflow.png)

[Full-size image](docs/brand/guide-daily-workflow.png) · [the same stages as text](docs/guide-diagrams.md#daily-workflow).

**Working in T3 Code on develop?** Start with the [chat diagram](docs/guide-diagrams.md#t3-code-workflow).
Open one orchestrator chat, send the planner and Lead separate worktree briefs,
and enter either chat to answer a question. The parent verifies each return.
T3 manages these chats. The launch, kickoff and signal commands below apply to supervised sessions.

### Plan a change

For the sample app, ask the planner to show “No results found” when a search has no matches, and to include a check for that behavior. Review and approve the plan before execution.

Before any worktree command, use a Git repository with a reachable `origin` remote and a `develop` branch on that remote; the worktree is based on updated `origin/develop`. In Claude Code, run `/plan`. Without it, start the supervised planner, which
gets its own worktree, stays idle until kickoff and takes the canonical planning
lock itself:

```bash
./scripts/nogg session launch --role planning --planning-id <planning-id> --description <description>
./scripts/nogg session kickoff <name>
```

For a manual planner on `develop`, replace the placeholders first. Use kebab-case for the planning ID, description and terminal owner.

```bash
./scripts/nogg worktree plan <planning-id> <description>
cd <printed planning worktree path>
./scripts/nogg plan-begin --owner <label>   # a plain terminal names its owner; a session or T3 thread needs no --owner
# Write stable task IDs, tiers, size estimates, Tests:, Check: and any Depends on: fields.
./scripts/nogg validate <change-name>
openspec validate <change-name> --strict --no-interactive
git add -- openspec/changes/<change-name>
NOGGING_WRITER=planning git commit -m "docs(openspec): <summary>" -m "Nogging-Writer: planning"
./scripts/nogg materialize <change-name>
# Integrate the reviewed planning branch before retiring the worktree.
./scripts/nogg plan-end   # from the planning worktree, as the lock's owner
cd <main checkout>
./scripts/nogg worktree cleanup <record>   # last command, surviving canonical checkout
# If cleanup refuses: ./scripts/nogg session stop <name>, then
# ./scripts/nogg worktree cleanup <record> from the canonical checkout.
```

`plan-end` always precedes worktree retirement.

### Launch a Lead

`bd ready` lists the unblocked Beads and `bd show <id>` shows one. Launch a
Lead on the chosen empty-search Bead with restricted authority:

```bash
./scripts/nogg session launch --role lead --bead <id>
./scripts/nogg session kickoff <name>
```

Replace `<name>` with the launched session name. Full access removes that restriction. Read the
[security and threat model](docs/security-model.md) first; only then add
`--full-access` on a host and repository you trust:

```bash
./scripts/nogg session launch --role lead --bead <id> --full-access
```

### Watch and steer sessions

- `./scripts/nogg session list` shows the running sessions.
- `./scripts/nogg session log <name> --follow` follows a session's output.
- `./scripts/nogg session attach <name> --read-only` looks inside without typing.
- `./scripts/nogg session watch` reports progress and stalls across sessions.
- `./scripts/nogg session send <name> "<message>"` and `session nudge <name>` steer a session.
- `./scripts/nogg session stop <name>` ends it.

An optional always-on Orchestration Agent can drive these for you; see
[Orchestration](docs/operating-model.md#orchestration). Session dispatch is on by
default: it nudges idle Leads, tracks CI and wakes the orchestrator only for decisions.
[Session wake](docs/session-wake.md) says what that costs, how to pause it and how to
switch it off. Recurring work is an approved [scheduled loop](docs/scheduled-loops.md); an optional routing
file picks the agent for a launch ([configuration](docs/configuration.md)); Pi loads [extensions](docs/pi-extensions.md).

### Close out

The Lead runs `./scripts/nogg test changed` while working and `./scripts/nogg test commit`
before each commit. Each subject contains `[<ID>]`. Record the SHAs and checks in
the Bead note. Run `bd close <id>` followed by `./scripts/nogg task-done <id>`.
On `develop` this checks completion without changing the plan. `./scripts/nogg sync --now`
audits mappings and updates local health. For the older workflow, follow the
[tagged guide](https://github.com/JoMe92/nogging/blob/v3.69.0/docs/first-change.md).

A restricted Lead hands back the committed branch. A trusted Lead may push and
open the pull request. Require independent review and green CI before merging.
Triage findings with `/discovery-review`. The Product Owner decides when to archive
a ready change and signs acceptance separately.

## FAQ

**How do I run several coding agents on one repo?** Give each its own worktree and Bead; claims stop two agents taking one task. See [Worktree workflow](docs/worktree-workflow.md).

**How do I stop an AI agent from editing the plan?** Only a planning session holds the lock that opens `openspec/`; execution roles are fenced out. See [the OpenSpec write boundary](docs/architecture.md#the-openspec-write-boundary).

**Does it work with Codex?** Yes, and with Claude Code and Pi; Antigravity is experimental. See [Using Nogging with Codex](docs/using-with-codex.md).

**Does it replace an agent runtime?** No. It supervises the agent CLIs you already have. See [Vision and architecture](docs/vision-and-architecture.md).

**Which OS?** Linux. macOS and Windows are not claimed. See the [compatibility matrix](docs/compatibility.md).

More in [docs/faq.md](docs/faq.md). Questions and show-and-tell go to [GitHub Discussions](https://github.com/JoMe92/nogging/discussions) (Q&A, Show and tell).

## Safety warning

Nogging installs repository instructions and Git hooks, can run a persistent
user service, and can launch coding agents with filesystem, network, and shell
access. Protection differs across Claude Code, Codex, and Pi, so review what is
installed, protect credentials, and start with restricted authority.

Read the [security and threat model](docs/security-model.md),
[the operating model](docs/operating-model.md),
[session guidance](docs/running-work-in-sessions.md), and
[failure recovery](docs/failure-recovery.md) before you enable full access or
always-on operation.

## Project status and audience

Nogging is a **public release**. Its core workflow and Linux installation path
are exercised in CI. Keep target repositories where agents run with full access
private, and read the [safety warning](#safety-warning) before enabling
`--full-access` or background services.

Nogging is for teams and maintainers who want autonomous coding agents to work
from approved specifications with durable task ownership and auditable Git
evidence. It is not an agent runtime, hosted service, or replacement for your
existing Git repository, OpenSpec installation, or Beads tracker.

## Supported environments

- **Platform:** Linux is the supported host; Bash, Git, Python, Node.js,
  OpenSpec, Beads, and Dolt are required for the complete workflow.
- **Agents:** Claude Code, Codex, and Pi, with differing permission and sandbox
  guarantees; Antigravity is experimental.
- **Optional:** systemd for background sync, tmux or herdr for supervised
  sessions (`--no-systemd` skips the former). macOS, Windows, and other service
  managers are not claimed.

See the [compatibility policy and matrix](docs/compatibility.md) for minimum
versions, supported combinations, and evidence. `./scripts/nogg doctor` checks
the current machine against the required tool set.

## Concepts

OpenSpec owns approved product intent, Beads owns executable work, and Git owns
the implementation. On `develop` the sync check reports mapping problems without
editing OpenSpec or committing changes.

### The two phases

1. **Planning:** a Product Owner and Planning Agent create or amend an OpenSpec
   change, validate it, and materialize its stable task IDs as Beads.
2. **Execution:** a Main Worker claims ready Beads, implements and validates
   them, commits code, records discoveries, and closes the Bead.

The phases may run at the same time. Planning is session-based, not a resident
LLM process. The Main Worker and specialist agents must never edit `openspec/`.

### Roles

The **Product Owner** decides what is built; the **Planning Agent** turns that
into an OpenSpec change; the **Lead Agent** executes the Beads tasks and may
ask the code reviewer for a review; an optional **Orchestration Agent** drives both.
The [communication model](docs/guide-diagrams.md#communication-model) ([full-size image](docs/brand/guide-communication-model.png))
and the [tool map](docs/guide-diagrams.md#tool-map) ([full-size image](docs/brand/guide-tool-map.png))
draw who talks to whom and what runs on top of what, each with a text version.

### Non-negotiable boundaries

| Authority | System | May write |
| --- | --- | --- |
| Intent, requirements, decomposition | OpenSpec | Product Owner / Planning Agent during a planning session |
| Task definitions and plan dependencies | Beads | Planner through `materialize` |
| Claims, status, discoveries and evidence | Beads | Lead |
| Implementation and tests | Git worktree | Lead on its own branch |
| Mapping health | Local `.nogging/state/` | Sync audit |

`open → done → archived` is the entire change lifecycle. Product acceptance is
an explicit `accepted: true` record, not another workflow state: a change is not
accepted until a signed acceptance report has been committed, produced by
running [docs/acceptance.md](docs/acceptance.md) and filled in from
[docs/acceptance-report-template.md](docs/acceptance-report-template.md). The
mechanical subset of that runbook runs unattended in the `checks` CI job.

Go deeper in [Vision and architecture](docs/vision-and-architecture.md).

## Documentation

Read it as a website at [jome92.github.io/nogging](https://jome92.github.io/nogging/).
Full index, grouped by concepts / using Nogging / releasing and maintaining:
[docs/README.md](docs/README.md).

Start with [Installation](docs/installation.md), the [operating model](docs/operating-model.md),
[Running work in sessions](docs/running-work-in-sessions.md) and the
[Security and threat model](docs/security-model.md). Agent guides:
[Codex](docs/using-with-codex.md), [Pi](docs/using-with-pi.md), [T3](docs/using-with-t3.md),
[Antigravity (experimental)](docs/using-with-antigravity.md). Also:
[How Nogging compares](docs/comparison.md), [FAQ](docs/faq.md),
[Architecture](docs/architecture.md), [Failure recovery](docs/failure-recovery.md),
[Acceptance runbook](docs/acceptance.md), [Contributing](CONTRIBUTING.md),
[Code of Conduct](CODE_OF_CONDUCT.md) and the [Security policy](SECURITY.md).

## Developing Nogging

Clone the repository, run `./scripts/install-hooks`, and work with the staged
`./scripts/nogg test changed|commit|bead` ([test control](docs/test-control.md));
CI runs the whole suite (`scripts/test`, also `npm test`). The CI job reference is in
[CONTRIBUTING.md](CONTRIBUTING.md#tests-and-ci); maintainers cutting a release
follow [docs/releasing.md](docs/releasing.md).

## Inspiration and related projects

Nogging is conceptually inspired by
[Gas Town](https://github.com/steveyegge/gastown), but it is an independent
implementation and is not affiliated with or endorsed by the Gas Town or Beads
maintainers. [Beads](https://github.com/gastownhall/beads) is the only Gas Town
ecosystem component currently adopted; Nogging does not include Gas Town
runtime components.
