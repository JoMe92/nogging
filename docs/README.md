# Documentation

Use this index to browse Nogging's documentation on GitHub. The published
documentation site is available at <https://jome92.github.io/nogging/>.

The [tagged guides](https://github.com/JoMe92/nogging/tree/v3.69.0/docs) match the pinned installer.
On `develop`, the [T3 workflow](using-with-t3.md) and [Beads completion check](commands.md#task-done)
are available ahead of that release.

## Start here

Every route below uses the same example, a sample app that shows nothing for an
empty search, followed from request to reviewed result in
[Your first change](first-change.md).

| I am... | Read first | Then |
| --- | --- | --- |
| New to Nogging | [Installation](installation.md), then [Your first change](first-change.md) | [Compatibility](compatibility.md), [FAQ](faq.md) |
| A product owner | [Plan a change](first-change.md#2-plan-a-change) and [review the result](first-change.md#6-review-the-pull-request) | [Operating model](operating-model.md) |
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
| [Your first change](first-change.md) | Follow one example change from plan to review, with expected output, a failure and its recovery, and permissions |
| [FAQ](faq.md) | Short answers to common questions about Nogging |

## Concepts

| Guide | Covers |
| --- | --- |
| [Guide diagrams](guide-diagrams.md) | Setup, workflow, roles, architecture and T3 handoffs, with text versions |
| [Vision and architecture](vision-and-architecture.md) | The problem Nogging solves and its architecture |
| [Operating model](operating-model.md) | Roles, lifecycle, and handoffs |
| [Worktree workflow](worktree-workflow.md) | How isolated Git worktrees keep agent changes independent |
| [Security and threat model](security-model.md) | Authority levels, protections, and security limits |
| [How Nogging compares](comparison.md) | Nogging compared with other specification and agent workflows |

## Guides

| Guide | Covers |
| --- | --- |
| [Product tour](product-tour.md) | One sample change from request to review decision, as plain text |
| [Using Nogging with Claude Code](using-with-claude-code.md) | Run Nogging workflows from Claude Code |
| [Using Nogging with Codex](using-with-codex.md) | Run Nogging workflows from OpenAI Codex |
| [Using Nogging with Pi](using-with-pi.md) | Run Nogging workflows from Pi |
| [Pi as the primary runtime](pi-primary.md) | Preview, enable and remove the reversible Pi-first routing preset |
| [Pi extensions](pi-extensions.md) | Optional Pi extensions, including the `glm-usage` Z.ai quota footer |
| [Nogging with T3 Code](using-with-t3.md) | Adopt worktrees, delegate to Planner and Lead chats and verify their returns |
| [Agent capabilities by runtime](agent-capabilities.md) | What Claude Code, Codex, Pi and Antigravity each enforce, and with which mechanism, OS isolation and model providers included |
| [Using Nogging with Antigravity](using-with-antigravity.md) | Experimental Antigravity integration |
| [Running work in sessions](running-work-in-sessions.md) | Start, monitor, and steer supervised agent sessions |
| [Using Nogging with herdr](using-with-herdr.md) | Experimental herdr session backend |
| [Session wake](session-wake.md) | Dispatch, the wake digest, pause and quiet hours; on by default |
| [Testing policy](testing-policy.md) | What to test, at which level, and what not to test |
| [Scheduled loops](scheduled-loops.md) | Recurring work as approved loop definitions |
| [Test control](test-control.md) | One command per testing moment, with budgets, a full-suite lock and heavy slots |
| [Work context](work-context.md) | `nogg bead context`: one sourced, read-only task brief of a Bead for every runtime |
| [Model selection](model-selection.md) | Choose a model and effort level for a session; [override a tier's model or effort](model-selection.md#project-overrides) for a project |
| [Agent identities](agent-identities.md) | Configure GitHub identities for agent personas |

## Operations

| Guide | Covers |
| --- | --- |
| [Troubleshooting](troubleshooting.md) | Diagnose common installation and workflow problems |
| [Failure recovery](failure-recovery.md) | Recover from interrupted work and inspect project health |
| [Usage limits](usage-limits.md) | How Nogging detects agent usage limits and reset times |
| [Token usage](token-usage.md) | Understand token accounting across agent sessions |

## Reference

| Guide | Covers |
| --- | --- |
| [Commands](commands.md) | Nogging command reference, including the session and worktree commands |
| [Configuration](configuration.md) | Configuration keys and defaults |
| [Glossary](glossary.md) | Terms used in Nogging documentation |
| [Architecture](architecture.md) | Detailed contracts, boundaries, and safety gates |

## Project & maintainers

| Guide | Covers |
| --- | --- |
| [Releasing Nogging](releasing.md) | Prepare and publish a release |
| [Acceptance runbook](acceptance.md) | Run the release acceptance procedure |
| [Measuring a change](measuring-changes.md) | Check whether an instruction change helps or only costs more |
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
