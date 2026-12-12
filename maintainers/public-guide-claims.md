# Public guide claims review

Reviewed 2026-12-12 for TASK-NPG-001. `gh release view` reported v3.10.1 as the latest release, neither draft nor prerelease; the local tag and `v3.10.1:docs/_data/install.yml` agree. Recheck before promotion: a checkout, merged PR, release candidate and published release are different evidence. This is a maintainer review, not owner approval or proof of a new live run.

| User outcome | Audience | Channel | Verified source and check |
| --- | --- | --- | --- |
| Install from GitHub with services off; check prerequisites | New operator | Released | v3.10.1 `docs/_data/install.yml`, `docs/installation.md` and `docs/compatibility.md`; compared literal pins and `--no-systemd`. Bootstrap is an alternative and its wizard must be reviewed. |
| Plan, assign a Bead, inspect commits and mirror evidence | Product owner / operator | Released | v3.10.1 `README.md`, `docs/operating-model.md` and `docs/running-work-in-sessions.md`; checked plan, launch, kickoff and sync descriptions. The search example is illustrative, not a recorded run. |
| Run a restricted Lead or explicitly choose trusted authority | Operator | Released | v3.10.1 `docs/running-work-in-sessions.md` and `docs/security-model.md`; checked profile restrictions and kickoff. Permissions differ by agent. |
| Use Claude Code, Codex or Pi; try Antigravity | Operator | Released for first three; experimental for Antigravity | v3.10.1 `docs/compatibility.md#agent-integrations`; checked Linux support and Pi sandbox/Node limitations. This is not a claim that every role works on every agent. |
| Observe work in Console | Operator | Released | v3.10.1 `docs/console.md` and tagged README; Console access and actions have their documented limitations. The new Planner workspace is development, not a release claim. |
| Compare related tools | Evaluator | Released | v3.10.1 `docs/comparison.md`; third-party descriptions were reviewed 2026-10-26 and must be rechecked at their linked sources before relying on them. Avoid blanket claims of exclusivity. |

## Diagram review

Visual inspection of `docs/brand/nogging-quick-start.png`, `nogging-daily-workflow.png`, `nogging-communication-model.png` and `nogging-tool-map.png` found stale release, commands, specialist permissions and tool/state claims. They are withheld from the README, not deleted or regenerated; replacing owner-supplied assets needs a separate brand decision. The banner remains. README text and linked references supersede those diagrams.

Reviewed README anchors: `#install`, `#plan-a-change`, `#launch-a-lead`, `#watch-and-steer-sessions`, `#close-out`, `#safety-warning`, `#non-negotiable-boundaries`, and `#inspiration-and-related-projects`. The release pin checks and manual read-through accompany the Bead evidence.
