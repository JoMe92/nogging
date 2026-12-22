# GitHub issue review, 2026-12-12

Reviewed all 23 open issues in JoMe92/nogging, their comments, the v3.10.1
release, the implementation on develop through b68a4c8f and the existing
OpenSpec and Beads decisions. Eight reports describe delivered behaviour.
Twelve remaining issues have scoped work in this plan. Three remain open
for product decisions. No issue was closed solely for its age or for having
a plan. Closure does not sign a human acceptance report.

## Delivered and closed

| Issue | Resolution and evidence |
| --- | --- |
| [#54](https://github.com/JoMe92/nogging/issues/54) | Experimental Antigravity support is shipped. See the [tagged integration guide](https://github.com/JoMe92/nogging/blob/v3.10.1/docs/using-with-antigravity.md) and [core and quota evidence](https://github.com/JoMe92/nogging/blob/v3.10.1/docs/acceptance/2026-10-10-antigravity-core.md). Both sets of implementation tasks are archived. The live report remains unsigned. No claim about newer agent versions. |
| [#283](https://github.com/JoMe92/nogging/issues/283) | The [optional read-only dashboard](https://github.com/JoMe92/nogging/blob/v3.10.1/docs/dashboard.md) provides the table, filters and details. The beads-dashboard change is archived. |
| [#284](https://github.com/JoMe92/nogging/issues/284) | The approved scope uses ordered owner tickets above changes, handoff to planning, release and Bead progress. See [Console decision 5](https://github.com/JoMe92/nogging/blob/b68a4c8f/openspec/changes/nogging-console/design.md), [planning a ticket](https://github.com/JoMe92/nogging/blob/v3.10.1/docs/console.md#planning-a-ticket) and [#486](https://github.com/JoMe92/nogging/pull/486). No new vision store was required. |
| [#285](https://github.com/JoMe92/nogging/issues/285) | The [Board, Roadmap and Graph](https://github.com/JoMe92/nogging/blob/v3.10.1/docs/console.md#board) deliver visual planning in the Console. The separate dashboard stays read-only. A Gantt chart was an example and was excluded by the product decision. |
| [#404](https://github.com/JoMe92/nogging/issues/404) | [#459](https://github.com/JoMe92/nogging/pull/459) and [#460](https://github.com/JoMe92/nogging/pull/460) retain ownership evidence, remove failed own input and warn about stuck delivery. |
| [#406](https://github.com/JoMe92/nogging/issues/406) | The [supported worktree rebase](https://github.com/JoMe92/nogging/blob/v3.10.1/docs/running-work-in-sessions.md) uses the host broker for fenced Leads. [8369a37a](https://github.com/JoMe92/nogging/commit/8369a37a) corrected ownership of allocated checkouts. Raw Git merges remain inappropriate there. The replacement PR bookkeeping case is separate in LCF-002. |
| [#408](https://github.com/JoMe92/nogging/issues/408) | Busy scheduled targets are [deferred within their slot](https://github.com/JoMe92/nogging/blob/v3.10.1/docs/scheduled-loops.md). The verified send holds during work and treats transient delivery failures as retryable. The comments' stale-paste cause is covered by #459 and #460. |
| [#409](https://github.com/JoMe92/nogging/issues/409) | The wait now tolerates transient render states and failure cleanup checks ownership. [Regression coverage](https://github.com/JoMe92/nogging/blob/v3.10.1/scripts/session_composer_delivery_test.py) covers timeouts, partial input, retries and preservation of human text. |

## Keep open until the relevant results can be checked

ORF is repair-operator-workflows, HCP is manage-host-capacity and CCW is
protect-consumer-workflows. The task files and designs define the exact
scope. A partial response leaves the original product question open.

| Issue | Decision | Scope and existing work |
| --- | --- | --- |
| [#382](https://github.com/JoMe92/nogging/issues/382) | Partial, CCW-001 to 003 | The archived consumer-compat-fixes covers points 1 and 6. Plan redaction, writer verification and exact task branches. LCF-001 covers the generated checkbox. Preserve separate integration status from WDT-001. A new Antigravity tool contract is frozen. No alternate cherry-pick authority model or universal delayed tick. |
| [#397](https://github.com/JoMe92/nogging/issues/397) | HCP-001 | Nonfatal storage diagnosis with guidance for inherited environments. No write-heavy startup benchmark. |
| [#398](https://github.com/JoMe92/nogging/issues/398) | HCP-002 | Allow narrowly scoped local test capacity with visible origin. Preserve shared slot locking. |
| [#399](https://github.com/JoMe92/nogging/issues/399) | Partial, HCP-004 | Reuse a comparable timing baseline. Keep the existing CI and explicit full-suite exception policy. |
| [#400](https://github.com/JoMe92/nogging/issues/400) | ORF-003 | Flushed phase diagnostics and a documented wait contract on startup. |
| [#401](https://github.com/JoMe92/nogging/issues/401) | HCP-003 | Optional per-agent admission ceilings independent of usage and heavy-test capacity. Limits are local to the project host. |
| [#402](https://github.com/JoMe92/nogging/issues/402) | ORF-001 | Reject unsafe locations early and safely retire proven empty allocation reservations. |
| [#403](https://github.com/JoMe92/nogging/issues/403) | Partial, ORF-004 | Managed waits and guidance for direct bd use. Changes inside upstream bd require separate upstream work. |
| [#405](https://github.com/JoMe92/nogging/issues/405) | Partial, ORF-006 | Distinguish zero observations on inspection. An empty rollup can precede delayed CI. No automatic readiness, change to scheduling or positive merge signal. |
| [#407](https://github.com/JoMe92/nogging/issues/407) | ORF-002 | Reproduced with temporary definitions and approvals. Validate before writes and permit bounded repair of the invalid entry. |
| [#412](https://github.com/JoMe92/nogging/issues/412) | ORF-005 | Compact filtered CLI reads and guidance. Existing run-quiet remains the wrapper. No wake modifications. |
| [#414](https://github.com/JoMe92/nogging/issues/414) | Partial, HCP-005 | Absolute budgets and test-slimming already exist. Add measured review candidates. The deferred mutation follow-up remains separate. No deletion by ratio or scheduled pruning. |

## Product decisions kept open

- [#282](https://github.com/JoMe92/nogging/issues/282) remains a deferred epic.
  The Console decision retained OpenSpec for now. Replacing the complete spec
  format and migration path is a separate choice. No evidence of a permanent
  cancellation or of a need to start that migration now.
- [#410](https://github.com/JoMe92/nogging/issues/410) requests autonomous
  merging by dispatch. This is a new feature in a frozen area. It would also
  change who can merge. No execution task or implied merge permission.
- [#411](https://github.com/JoMe92/nogging/issues/411) requests new threshold
  compaction and scheduled fresh restarts. Existing idle precompaction does
  not satisfy that request. Keep the issue pending under the freeze. Measure
  the reduction from the shorter CLI reads before revisiting it.

## Order for review

First protect evidence and prevent broken state in CCW-001, ORF-001 and ORF-002.
Review CCW-002 after both prerequisites land. Then address slow startup, host
capacity and compact reads. Keep timing comparisons and test review advisory.
All work uses isolated fixtures. A planning commit is not delivery evidence.
