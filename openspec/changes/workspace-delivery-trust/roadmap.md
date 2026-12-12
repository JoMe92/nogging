# Nogging and Console delivery roadmap

Planning decision record, 2026-12-12. The two new change folders and the existing
console-product-workspace tasks define the executable scope. This document
records how they fit together and what is deliberately left for later. Refer to
each named change by ID in openspec/changes or its dated archive after completion.

## Outcome

The owner should be able to describe an idea, inspect a sourced plan, authorise
a bounded piece of work, resolve a blocker and judge the result. A newcomer
should be able to reproduce a small example from the public README. A returning
owner should immediately know which decisions need attention and how reliable
the underlying facts are.

## What to implement now

First integrate the planning commits into the actual worker base. Check every
required change and task mapping there, including after a squash. Never launch
from a newer local plan that workers cannot see. Use the existing capacity limits,
worktrees, review and CI rules. “Ready” describes dependencies, not an assignment.

| Order | Work | Evidence of value |
| --- | --- | --- |
| Continue | console-product-workspace (NCW), current 32-task plan | Keep the current Lead and its work. The visual foundation merged in #597. Follow the existing dependency table. |
| First available | WDT-001 progress and NPG-001 public README | A reopened task is open. A newcomer can explain the product and identify the first verifiable step. |
| Independent | WDT-003 version diagnosis | A stale page and an old service prompt different remedies. |
| Following those roots | WDT-002 comparison, NPG-002 through 006 documentation and public presentation | A tick is explained accurately, the proof tour matches a real tagged build and the public package has a dated review. |

Do not wait for the full workspace before improving stable guides. Run independent
work when capacity permits. Check actual edited files for conflicts before launch.
Start with accurate counts and the README if slots are scarce. Keep the product
and public guide changes independently reviewable. No publication or new automation.

## Already planned, available after prerequisites

| Work | Entry condition | Exit condition |
| --- | --- | --- |
| WDT-004 acceptance evidence | WDT-001 and NCW-029 integrated | Every criterion shows current, missing or historical proof and separate human judgement. |
| NPG-007 candidate guide | NPG-006 and NCW-032 integrated | Candidate claims reference demonstrated screens and gaps. Promotion requires a matching release and separate owner decision. |

The full executable designs are in workspace-delivery-trust/design.md and
nogging-public-guide/design.md. Keep the proof checklist in the existing Review
guidance and the publication checklist in the release guide.

## Existing work to reuse

| Owner need | Current work | Avoid duplicating |
| --- | --- | --- |
| Understand and navigate | NCW-001 to 006 | Tokens, shell, Overview, Board, Agents, Roadmap and phone navigation |
| Plan privately with a real agent | NCW-007 to 013 | Human-owned threads, Pi, attachments, interview and alternate clients |
| Research and inspect a proposal | NCW-014 to 018 | Local sources, optional web providers, budgets, citations, drafts and previews |
| Commit an approved plan | NCW-019 to 022 | Consent, formal planning, recovery, correct worker base and scoped release |
| Act on blockers and review | NCW-023 to 025 and 029 | Inbox, replies, steering, stop, review and rework |
| Supervise authorised work | NCW-026 to 028 | Existing queue, selection preview, limits, opt-in and pause |
| Verify availability | NCW-030 to 032 | Accessibility, installed build, mobile journey and unsigned acceptance |

A private chat cannot release a plan by itself. A plan release permits only its
confirmed scope. Merging and publishing remain distinct decisions. The project
freeze on new dispatch, loop, session wake and Antigravity features applies.
No extra work in those areas is introduced here.

## Evidence behind the order

- Historical local sample at 9e4fc2ef on 2026-12-12, before this plan. Across
  19 active changes, 173 exact task matches included 113 closed Beads and 94
  checked rows. Nineteen closed tasks lacked a tick. This sample measures drift,
  not a current completion rate. Re-run against a named checkout for comparison.
- A local fixture in console_api_tickets_test.py reproduced stale completion
  after reopening a checked task and an apparent completed change with one of
  three tasks resolved. The path-commit comparison could classify a tick as a
  plan edit. Cover both with regression tests before trusting aggregate progress.
- Six December Console acceptance reports had 59 rows marked open in the
  sample. These include outstanding checks and owner decisions. Do not equate
  them with 59 defects. Preserve dates, tested builds and unsigned status.
- The release tag v3.10.1 already contains a Console. Check the exact release
  each time. The existence of a new source branch is insufficient proof for a
  public claim.

## Next planning candidates

These options have a concrete starting point. They have no execution Beads or
launch permission in this plan. Capture impact, target audience, test evidence,
permissions and retention before deciding on a new change.

| Suggested order | Candidate | Starting point and smallest useful demonstration | Decision to make |
| --- | --- | --- | --- |
| 1 | Feature history | After NCW-004/017/020/029, follow one ticket from two private drafts through one approved revision, PR, rework and acceptance. Reuse existing links and show gaps. | Which draft facts may be shared or retained after deletion? |
| 2 | Decision history | Carry a scoped decision, evidence, owner, revision and expiry into a follow-up draft. Show supersession and conflicts. Keep private notes private. | Who can publish, revoke and inherit a decision? |
| 3 | Planning impact | Use local code, OpenSpec, Beads dependencies and roadmap conflicts to show affected docs, interfaces, tests and open work before approval. Cite each finding and allow an unknown result. | Which high-risk conflicts need human resolution? |
| 4 | Visual review | After WDT-004, compare two redacted views of the same criterion and viewport. Attach an annotated review to the revision and keep stale feedback visible. | Define retention, allowed data and redaction before any hosted preview. |

Optional sequencing decision for the existing workspace, pending explicit approval.
A local-only planning path could let NCW-014 depend on 009 instead of 010,
drop 016 from 019 while retaining 017, and add 010 and 016 to 030. A graph
simulation reduces the prerequisites including 022 from 16 to 13 and the
longest chain to it from 13 to 11 tasks. All 32 remain required through 032.
These are task counts, not time estimates. Keep uploads and web research
mandatory for final acceptance. The current design and Beads graph remain in
force. Recheck the live graph, scope and compatibility before any change.

## Later roadmap

| Topic | What would warrant planning | Guardrail |
| --- | --- | --- |
| Since my last visit | Owners repeatedly reconstruct changes from multiple tabs | Derive on open from existing facts, retain per-user acknowledgement and avoid recurring model calls. |
| Execution impact preview | NCW-026 to 028 are in use and their existing preview leaves material questions | Compare scenarios for capacity, budget, prerequisites and holds on a read-only snapshot. An estimate grants no permission. |
| Delivery effectiveness | Stable criterion links, accepted outcomes and a benchmark baseline exist | Report time waiting, rework and known token cost per accepted change, with missing data and cohort size. Keep deployment and acceptance separate. |
| Agent quality analysis | Comparable samples, opt-in and privacy rules exist | Review comparable task types and confidence first. Avoid ranking individuals, automatic routing or provider claims from sparse data. |

Use the existing NCW guides before adding skills. For a repeated task, first
try a short on-demand checklist with a worked example and a failing example.
Possible triggers are planning impact and plan quality before a handoff, prior
decisions on a revised draft, evidence and visual review on a review request,
and rework or delivery analysis after an accepted change. Keep skills read-only
by default with explicit sources, missing-data behaviour and no new permissions.

## Research informing the choices

- [GitLab requirements](https://docs.gitlab.com/user/project/requirements/) and
  [test reports](https://docs.gitlab.com/ci/testing/unit_test_reports/) informed
  the separation of enduring criteria from individual test runs.
- [Linear Pulse](https://linear.app/docs/pulse) informed the later on-demand
  summary of changes since the owner last checked.
- [Terraform plan](https://developer.hashicorp.com/terraform/cli/commands/plan)
  informed the distinction between previewing effects and authorising action.
- [Vercel review comments](https://vercel.com/docs/comments/using-comments) and
  [Playwright Trace Viewer](https://playwright.dev/docs/trace-viewer) informed
  the proposal for visual feedback tied to a specific build.
- [DORA delivery metrics](https://dora.dev/guides/dora-metrics/) provide
  context for measuring delivery outcomes. Nogging-specific review times and
  token costs need separate definitions and evidence.

## How to decide whether this helped

Before closing the relevant tasks, record the same fixture before and after,
the tested revision and what remains unknown. The progress matrix must have no
false completions. A tick-only comparison must never authorise a stale request.
The build diagnosis must identify both stale cases without an external call.
A fresh reader should be able to locate the first command, the safety boundary,
the result of one example and the recovery route from both entry points. Record
failed or unrun checks. Review whether owners still need to open a terminal to
make the demonstrated decisions before investing in the next candidates.
