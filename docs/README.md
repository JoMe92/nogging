# Documentation

Use this index to browse Nogging's documentation on GitHub. The published
documentation site is available at <https://jome92.github.io/nogging/>.

## Start here

Every route below uses the same example, a sample app that shows nothing for an
empty search, followed from request to reviewed result in
[Your first change](first-change.md).

| I am... | Read first | Then |
| --- | --- | --- |
| New to Nogging | [Installation](installation.md), then [Your first change](first-change.md) | [Compatibility](compatibility.md), [FAQ](faq.md) |
| A product owner | [Plan a change](first-change.md#2-plan-a-change) and [review the result](first-change.md#6-review-the-pull-request) | [Operating model](operating-model.md), [Console](console.md) |
| An operator | [Using Nogging with Claude Code](using-with-claude-code.md) or your agent's guide, then [Running work in sessions](running-work-in-sessions.md) | [Security and threat model](security-model.md), [Failure recovery](failure-recovery.md) |
| A contributor | [Contributing](../CONTRIBUTING.md) | [Testing policy](testing-policy.md), [Worktree workflow](worktree-workflow.md) |

**I am stuck:** run `./scripts/nogg doctor`, then see
[If a step fails](first-change.md#if-a-step-fails), [Troubleshooting](troubleshooting.md) and
[Failure recovery](failure-recovery.md). Terms are defined in the [Glossary](glossary.md).

## Getting started

| Guide | Covers |
| --- | --- |
| [Installation](installation.md) | Install Nogging into another repository and understand what it changes |
| [Compatibility](compatibility.md) | Supported operating systems, tools, versions, and agent integrations |
| [Your first change](https://jome92.github.io/nogging/first-change/) | Follow one example change from plan to review, with expected output, a failure and its recovery, Console actions and permissions |
| [FAQ](faq.md) | Short answers to common questions about Nogging |

## Concepts

| Guide | Covers |
| --- | --- |
| [Vision and architecture](vision-and-architecture.md) | The problem Nogging solves and its architecture |
| [Operating model](operating-model.md) | Roles, lifecycle, and handoffs |
| [Worktree workflow](worktree-workflow.md) | How isolated Git worktrees keep agent changes independent |
| [Security and threat model](security-model.md) | Authority levels, protections, and security limits |
| [How Nogging compares](comparison.md) | Nogging compared with other specification and agent workflows |

## Guides

| Guide | Covers |
| --- | --- |
| [Product tour](product-tour.md) | One sample change from request to review decision on a tagged release, as plain text, with its image evidence gaps and a recapture recipe |
| [Using Nogging with Claude Code](https://jome92.github.io/nogging/using-with-claude-code/) | Run Nogging workflows from Claude Code |
| [Using Nogging with Codex](using-with-codex.md) | Run Nogging workflows from OpenAI Codex |
| [Using Nogging with Pi](using-with-pi.md) | Run Nogging workflows from Pi |
| [Pi as the primary runtime](pi-primary.md) | Preview, enable and remove the reversible Pi-first routing preset |
| [Pi extensions](pi-extensions.md) | Optional Pi extensions, including the `glm-usage` Z.ai quota footer |
| [Pi as the primary runtime](pi-primary.md) | Prefer Pi for Lead and specialist work, and what that means for isolation |
| [Agent capabilities by runtime](agent-capabilities.md) | What Claude Code, Codex, Pi and Antigravity each enforce, and with which mechanism, OS isolation and model providers included |
| [Using Nogging with Antigravity](using-with-antigravity.md) | Experimental Antigravity integration |
| [Running work in sessions](running-work-in-sessions.md) | Start, monitor, and steer supervised agent sessions |
| [Using Nogging with herdr](using-with-herdr.md) | Experimental herdr session backend |
| [Session wake](session-wake.md) | Dispatch, the wake digest, pause and quiet hours; on by default |
| [Testing policy](testing-policy.md) | What to test, at which level, and what not to test |
| [Scheduled loops](scheduled-loops.md) | Recurring work as approved loop definitions |
| [Test control](test-control.md) | One command per testing moment, with budgets, a full-suite lock and heavy slots |
| [Work context](work-context.md) | `nogg bead context`: one sourced, read-only task brief of a Bead for every runtime |
| [Dashboard](dashboard.md) | The retired `nogg dashboard`: what moved to the Console's Dashboard page and how to end an old exposure |
| [Console](console.md) | A browser view of every agent in this repository, behind a login, reading Nogging only through `nogg api` |
| [Console Cockpit](console.md#cockpit) | The Console's read-only start page: what needs you, the system's health, delivery, discoveries, [usage](console.md#usage) and release readiness |
| [Console tickets](console.md#board) | The Board, Roadmap and ticket view: hand a ticket to a planner, release its plan to Leads and see their results |
| [Console board actions](console.md#creating-a-ticket) | [Create](console.md#creating-a-ticket), [move and order](console.md#moving-and-ordering) tickets on the Board; [accept or reject](console.md#accepting-a-result) a result and [send it back](console.md#sending-a-result-back) |
| [Console settings](console.md#settings) | Models per tier, Routing and Defaults; [request a model or effort change](console.md#changing-a-setting) for one tier as tracked work |
| [Console session page](console.md#session) | One session's live state, latest signal, output pane and lifecycle, refreshed while it runs |
| [Console agents, order and graph](console.md#agents) | The [Agents](console.md#agents) page with one session state, the Roadmap's [order of work](console.md#the-order-of-work) and [how to change it](console.md#changing-the-order), and the [Graph](console.md#graph) of every Bead and its history |
| [Model selection](model-selection.md) | Choose a model and effort level for a session; [override a tier's model or effort](model-selection.md#project-overrides) for a project |
| [Agent identities](agent-identities.md) | Configure GitHub identities for agent personas |

## Operations

| Guide | Covers |
| --- | --- |
| [Troubleshooting](https://jome92.github.io/nogging/troubleshooting/) | Diagnose common installation and workflow problems |
| [Failure recovery](failure-recovery.md) | Recover from interrupted work and inspect project health |
| [Usage limits](usage-limits.md) | How Nogging detects agent usage limits and reset times |
| [Token usage](token-usage.md) | Understand token accounting across agent sessions |

## Reference

| Guide | Covers |
| --- | --- |
| [Commands](https://jome92.github.io/nogging/commands/) | Nogging command reference, including [`nogg ticket settings`](commands.md#ticket) |
| [Configuration](https://jome92.github.io/nogging/configuration/) | Configuration keys and defaults |
| [Glossary](https://jome92.github.io/nogging/glossary/) | Terms used in Nogging documentation |
| [Architecture](architecture.md) | Detailed contracts, boundaries, and safety gates |
| [Console API](console-api.md) | `nogg api`: the versioned, read-only JSON interface the Console reads, including `tickets`, `ticket`, `roadmap`, `graph`, `evidence`, [`insights`](console-api.md#insights), [`routing`](console-api.md#routing), [`session`](console-api.md#session) and the Cockpit's `attention`, `health`, `usage`, `delivery`, `discoveries` and `release` |
| [Console design system](console-design-system.md) | The Console's tokens, shared components and states, and the `#/design` reference page |

## Project & maintainers

| Guide | Covers |
| --- | --- |
| [Releasing Nogging](releasing.md) | Prepare and publish a release |
| [Acceptance runbook](acceptance.md) | Run the release acceptance procedure |
| [Project identity](project-identity.md) | Canonical project names, repositories, and identifiers |
| [Contributing](../CONTRIBUTING.md) | Contribution process |
| [Code of Conduct](../CODE_OF_CONDUCT.md) | Community expectations |
| [Security policy](../SECURITY.md) | Report a security issue |
| [Changelog](../CHANGELOG.md) | Release history |
| [Releases](https://github.com/JoMe92/nogging/releases) | Published releases |

## Internal

The `acceptance/` directory and `acceptance-report-template.md` contain
internal release records and templates. The public cutover checklist is
historical: the project went public with v3.0.0. These files remain in the
repository but are not part of the published documentation site.

## Assets

[`brand/`](brand/) holds the logo, banner, social card, and project diagrams.
