# Design

## Context

The two incidents are closed. Use them as regression fixtures. Base 4b73a3a3.

- SPEC-rse4, NPG-001. Pi created the README and claims commits. After task-done
  updated tasks.md the Lead reported a conflict between the blanket OpenSpec
  prohibition and the required final commit. A different runtime completed
  delivery in PR #604. The incident demonstrates an ambiguous instruction.
  There is no evidence that a specific Git command was rejected by the Pi
  extension. Its write/edit checks and shell checks are distinct. Separately,
  scripts/hooks/pre-commit rejects all staged OpenSpec paths for ordinary
  writers when installed. This checkout did not have that optional hook active.
- SPEC-p8wi, NCW-002. PR #600 closed after a rebase. PR #602 carried the
  rebased tip on another branch. Two done signals named #602. session_git_facts
  prefers origin/<local-branch> over the configured tracking branch. An old
  ref therefore produced an unpushed gap. _dispatch_evidence skips the normal
  PR refresh on that gap. _observe_checks also searches by the local branch.
  The Lead received more gap nudges despite the replacement being green.

## Goals / Non-Goals

Restore the documented completion behaviour for these two cases. Execution
roles still cannot author plans. No change to release consent, command floor,
role authority, offline policy, wake reasons, timing, budgets, session lifetime
or merge authority. No remote writes by the fixes. No new dispatcher feature.
Leave the original Beads, historical commits, PRs and worktrees alone.

## Decisions

### 1. Complete a mapped task through the existing mechanical path

Reproduce the two environments first. Exercise a Pi Lead with the real
instruction block and task-done, once with project hooks installed and once
without. Capture which step refuses and distinguish an instruction conflict
from a tool refusal. Preserve Pi guard checks for direct write/edit. Do not
add planning authority, use writer overrides, disable hooks or ask another
runtime to finish.

Keep scripts/nogg task_done, its classification and the existing broker
request as the only tick path. The operation must establish exactly one
eligible closed Bead, matching live task, assigned Lead and registered
checkout for this completion. Use the same byte-preserving checkbox transform
for generating and validating the expected result. Prevent prefix collisions,
duplicate rows and line-ending churn. A mechanical tick changes exactly the
one space to x. Keep the existing rules for standalone, follow-up, fast,
archived, malformed and unassigned cases. Never auto-close a Bead.

Bind a successful generated change to the trusted task-done operation, the
checkout, Bead, base commit and old and expected blob identities. Reuse trusted
local state for the binding, excluded from Git and public output. Do not trust
an arbitrary message, caller-supplied path, diff, environment flag or unverified
receipt. Recheck the mapping and exact staged result at the commit boundary
using the registered checkout and trusted verifier. The shipped pre-commit
hook must still fail closed on every other OpenSpec delta. Ordinary tested
implementation files may share that commit. Reject extra paths under openspec,
edits to the text, deletion, rename, mode or link changes and conflicting index
entries. Check pre-existing dirt before writing. Do not stage unrelated work.
Retain existing commit-msg, identity and test requirements. If the broker,
tracker or proof is unavailable, explain what remains and leave prior work
and index entries untouched.

Make interruption safe. An unchanged pending tick may be verified again from
the same proven operation. Once committed, a repeat is a no-op. An already
ticked clean base needs no new proof or commit. Discard stale proof on a
changed base, reassignment or contradictory state. No automatic amend, force
push or history rewrite. Restricted Leads commit locally and use the existing
handoff. A specialist cannot invoke a Lead commit path.

Align AGENTS.md, both managed agent blocks, Pi guidance and applicable kickoff
text. Explain that only task-done generates the checkbox, how the Lead checks
and includes the verified result with its last commit, and what to do on a
real mismatch. Keep instructions within existing size limits. Include the
verifier in shipped hooks and installed files. Test the actual checkout and
broker paths with isolated state. Include a short disposable Pi acceptance
record using a fixture transport where possible. Identify any missing live
evidence explicitly. No production session or provider access is required
for the regression suite.

### 2. Resolve a delivered revision before nudging again

Use the existing session, checkout, Bead and PR evidence. Preserve the normal
same-branch path and plain push without upstream. A tracking branch that still
points to origin/develop is insufficient proof of feature delivery. Recognise
a configured remote feature branch at the exact local HEAD when the same-name
ref is stale. Keep the synchronous stop guard local and bounded. A fresh
verified observation for the same checkout and revision may be reused. No
provider query on the stop path.

For the contradictory case, allow the existing bounded observation path to
verify a replacement before the unpushed gap prevents that check. Use the
latest applicable explicit done event of this Lead instance and its PR number
as a lookup hint. Reuse the PR reference grammar with no notes fallback.
In “PR #602 open, CI green (supersedes #600)” the candidate is 602.
Never treat prose, a branch suffix, the newest PR globally or a Bead title as
proof. Preserve a later explicit blocker. Keep the normal no-signal path.

Verify the candidate through the existing provider adapter in the canonical
repository. Require the expected base, same head repository, exact full
headRefOid matching the current checkout, and one unambiguous work identity.
Reject a fork, unrelated Bead, conflicting live candidates, untrusted URL,
stale revision or uncertain response. A closed unmerged PR cannot attest to
successful delivery. Only confirmed facts can remove the false unpushed gap.
Re-read local identity before applying the observation. A real dirty tree,
unrelated ahead commit, changed target or explicit blocker remains actionable.

Feed one coherent observation into completion, CI, dispatch and sweep. Keep
the existing cache interval and call budget, replacing a wrong branch lookup
instead of adding repeated probes. Invalidate stale final observations when
the candidate or head changes, including a closed old PR at the same SHA.
Bind cache and deduplication to the verified PR and revision. Keep dry-run
read-only and offline, retain the current unknown/error policy and preserve
the CI fingerprint rules for retries. Never transfer an acknowledgement to
a different PR. No new queues, signals, scheduling, auto-merge or cleanup.
Apply existing retirement safeguards only to verified merged work.

### Dependencies and allocation

| Task | Requires | Reason |
| --- | --- | --- |
| TASK-LCF-001 | None | Fix the tick path and role guidance in isolation |
| TASK-LCF-002 | None | Reproduce the branch mismatch with an independent fixture |

The two fixes have independent acceptance. Prioritise 001. Serialise edits
to scripts/nogg and recheck the integrated worker base before the next change.
Keep risky code small and test the actual optional hooks. Assign an eligible
Lead that can run the relevant checks when scripts/nogg changes. Reproduce Pi
as the subject of the regression, regardless of the implementing runtime.

## Risks / Trade-offs

An overbroad exception could permit an edited plan. Compare exact paths,
contents and modes against the trusted operation and include negative cases.
A misleading PR signal could hide work. Require independent verified identity
and invalidate on change. Offline uncertainty can delay confirmation. Preserve
the work and the existing manual inspection route.

## Migration Plan

Keep the existing CLI and broker request formats. Absence of new evidence
must never be interpreted as success. Update shipped documentation, hooks and
manifest together. Revert either fix independently without altering existing
plans, session events, branches or remote records.
