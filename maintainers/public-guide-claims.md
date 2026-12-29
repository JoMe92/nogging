# Public guide claims review

## Current guide and release channels

Reviewed 2026-12-29 against `develop` at `56b524ef` and the installer tag
`v3.69.0`. [Installation](../docs/installation.md) uses the tagged commands.
The [workflow diagrams](../docs/guide-diagrams.md) describe the development
branch. Recheck both before promoting a new release. These checks cover source
and documentation. A live acceptance run needs its own report.

| Claim | What the reader can verify | Evidence and limits |
| --- | --- | --- |
| C1 | Install a tag on Linux with background services off | [Install commands](../docs/_data/install.yml), `scripts/bootstrap` and `bin/` at the tag. Bootstrap calls init. Direct init assumes the tools are installed. |
| C2 | Follow a task from an approved plan to a commit | [Architecture](../docs/architecture.md) and [operating model](../docs/operating-model.md). On `develop`, Beads owns status. Completion and sync leave the plan unchanged. The tag still uses task ticks. |
| C3 | Choose what a supervised Lead can do | [Sessions](../docs/running-work-in-sessions.md) and [security model](../docs/security-model.md). Restricted Leads hand back commits. A trusted Lead may push and open a PR. |
| C4 | Check agent and role availability | [Agent capabilities](../docs/agent-capabilities.md) and [compatibility](../docs/compatibility.md). Antigravity and herdr are experimental. Pi has no filesystem or network sandbox. |
| C5 | Inspect the task and its commits | `bd show <id>` and `git log --all --fixed-strings --grep="<id>"` work across the two channels. The Console belongs to the old release. [T3 delegation](../docs/using-with-t3.md) is a development workflow with explicit limits on wake-up behaviour. |
| C6 | Compare the responsibilities of the tools | [Comparison](../docs/comparison.md) links to the upstream sources. Check those sources again before quoting a comparison. |

The five current illustrations have [editable sources and a refresh procedure](diagrams/README.md).
The daily workflow and the empty-search example are illustrative. Keep the original
four PNGs available for old links. Only use the `guide-*.png` files for current instructions.

## Historical review of v3.10.1

The following records the original review and its approval status at that time.
For current guidance use the table above.

Reviewed 2026-12-12 for TASK-NPG-001. `gh release view` reported v3.10.1 as the latest release, neither draft nor prerelease; the local tag and `v3.10.1:docs/_data/install.yml` agree. Recheck before promotion: a checkout, merged PR, release candidate and published release are different evidence. This is a maintainer review, not owner approval or proof of a new live run.

| User outcome | Audience | Channel | Verified source and check |
| --- | --- | --- | --- |
| Install from GitHub with services off; check prerequisites | New operator | Released | v3.10.1 `docs/_data/install.yml`, `docs/installation.md` and `docs/compatibility.md`; compared literal pins and `--no-systemd`. Bootstrap is an alternative and its wizard must be reviewed. |
| Plan, assign a Bead, inspect commits and mirror evidence | Product owner / operator | Released | v3.10.1 `README.md`, `docs/operating-model.md` and `docs/running-work-in-sessions.md`; checked plan, launch, kickoff and sync descriptions. The search example is illustrative, not a recorded run. |
| Run a restricted Lead or explicitly choose trusted authority | Operator | Released | v3.10.1 `docs/running-work-in-sessions.md` and `docs/security-model.md`; checked profile restrictions and kickoff. Permissions differ by agent. |
| Use Claude Code, Codex or Pi; try Antigravity | Operator | Released for first three; experimental for Antigravity | v3.10.1 `docs/compatibility.md#agent-integrations`; checked Linux support and Pi sandbox/Node limitations. This is not a claim that every role works on every agent. |
| Observe work in Console | Operator | Retired in 4.0 | The Console was released in v3.10.1 and removed in 4.0; no current page describes it. |
| Compare related tools | Evaluator | Released | v3.10.1 `docs/comparison.md`; third-party descriptions were reviewed 2026-10-26 and must be rechecked at their linked sources before relying on them. Avoid blanket claims of exclusivity. |

### Diagram review at the time

**Original assets (2026-12-12, TASK-NPG-001).** Visual inspection of `docs/brand/nogging-quick-start.png`, `nogging-daily-workflow.png`, `nogging-communication-model.png` and `nogging-tool-map.png` found stale release, commands, specialist permissions and tool/state claims. They stay in `docs/brand/` byte for byte (SHA-256 values pinned in `scripts/docs-site.test.sh`) and are no longer referenced from the README, the guides or the home page.

**Corrected assets (TASK-GDR-001, checked against `v3.10.1`).** Replacements in the existing brand, each with an editable source in `maintainers/diagrams/`, a rendered `docs/brand/guide-*.png`, concise alt text, a full-size link and a text equivalent in `docs/guide-diagrams.md`. Refresh recipe: `maintainers/diagrams/README.md`.

| Diagram | Original fault | Correction | Checked source and limit |
| --- | --- | --- | --- |
| Quick start | "Pre-public release candidate" banner; `v1.6.0` pin and a "validated 1.6.x baseline"; "install every component yourself", which ignores the bootstrap path | No pin or long command in the picture; bootstrap versus `init --no-systemd` as one choice; required, optional and experimental marked by label and border style; Linux hosts only; `doctor` installs nothing | `docs/compatibility.md`, `docs/installation.md`, `docs/first-change.md`. Version numbers are the validated baseline, not a promise for newer releases. |
| Daily workflow | A dark-mode example with simulated output and `bd claim`; no test stages; no restricted or trusted distinction | Approval, assigned work, checks and review with the real commands; test stages from `docs/test-control.md`; restricted Lead hands back a branch, trusted Lead may open a PR | `docs/operating-model.md`, `docs/running-work-in-sessions.md`, `docs/testing-policy.md`. Illustrative, not a recorded run; permissions differ per agent. |
| Communication model | All six specialists "read-only"; "never claim, close, or commit" as the only distinction | The Lead implements, commits and closes; the one specialist, `code-reviewer`, is advisory (lean-instruction-set Decision 15 removed the other five); Orchestration Agent shown as optional and Claude-only | `AGENTS.md`, `docs/operating-model.md`, `.claude/agents/*.md`. |
| Tool map | Six tools, no herdr, `.nogging/` "safe to delete" | tmux default and herdr experimental, records to keep versus the few recoverable local files, no blanket delete advice | `docs/compatibility.md`, `docs/architecture.md`, `docs/using-with-herdr.md`, `docs/failure-recovery.md`. |

**Rendered evidence and approval.** Local rendering was in the pinned Playwright container (`scripts/docs-site-build`). Screenshots and the manual pixel, zoom and no-image review are recorded in the Bead evidence note, not in the repository. This is a maintainer proposal: owner brand approval and release approval are outstanding, nothing was published, and the site was not deployed. Recheck the release (`gh release view`) before promotion; the diagrams carry no pin, so only a change to the cited statements requires a redraw.

Reviewed README anchors: `#install`, `#plan-a-change`, `#launch-a-lead`, `#watch-and-steer-sessions`, `#close-out`, `#safety-warning`, `#non-negotiable-boundaries`, and `#inspiration-and-related-projects`. The release pin checks and manual read-through accompany the Bead evidence.
