## Context

Pi lifecycle excerpts describe a turn. Only session-signal events state the Lead's
decision. The shared current_signal helper intentionally forgets a signal at turn_start.
The wake reconciler currently interprets absence from the next action set as clearance.

## Goals / Non-Goals

Fix the loss of an unresolved decision within the existing dispatcher. Keep the freeze
on new wake features. Preserve stop guards, session classification, scheduler cadence,
CI retries, conflict handling, stall detection and existing delivery limits.
TASK-CER-002 separately covers intentionally unmapped fast-lane tasks. Keep invalid mappings visible. Do not introduce a general worker reply channel.

## Decisions

1. In scripts/nogg read the latest explicit signal in append order for each eligible
   Lead from the already bounded event evidence. Keep current_signal unchanged for
   guard and watch. A later turn alone cannot erase a blocker even before the first
   pass. Keep automatic actions idle-only. Never target a stopped worker for a send.
2. In session_dispatch and session_wake distinguish explicit signals from inferred
   Bead state. Persist provenance and stable identity in existing local queue state.
   Scope identity to the session instance and signal occurrence, independent of Git
   head. Handle equal timestamps in append order. Coalesce successive unresolved
   reports per session with the latest reason and original quiet clock.
3. Reconcile retained entries even when the session leaves the target set. Check
   available later signals for that session before sending. A later explicit done
   supersedes its pending blocker. A different session on the same Bead cannot do so.
   Keep the recorded, sanitized report through absent evidence, restart and failed
   sends. Describe the report as historical when stopped. Preserve the existing
   send verification, overflow, redaction, audit, pause and reminder rules. Only
   acknowledge items actually covered by verified delivery. Suppress replay from
   unchanged evidence across ticks and restarts, including after a head change.
4. Read old queues without assuming every blocked item was explicit. Upgrade entries
   only with matching evidence. Never replay previously cleared history on deployment.
   Keep dry runs read-only and use existing local state writes. Document rollout and
   the risk that older binaries may drop pending reports after rollback.

## Risks / Trade-offs

A stopped Lead can leave a stale report. The digest must identify the originating
session so the operator can judge it. The guarantee begins with readable evidence
or an already queued item. Deleted logs before first observation cannot be recovered.
Verified transport does not prove a human read the message. No new acknowledgement API.

## Additional decisions

5. The existing dispatch audit requires reasons. Today _audit_item copies a worker
   excerpt even on clearance. Carry the cause from reconciliation and distinguish
   pending removal from post-delivery clearance. Correlate with the exact keys in
   verified sends. Preserve the existing action and outcome fields, pause summary,
   rotation and inbox compatibility. Use fixed, sanitized explanations. Do not infer
   receipt from a failed send or invent evidence for legacy rows.
6. In task_done retain the closed-state check, then use classify_mapping. Reject
   unreadable tracker responses, malformed mappings and any ambiguous fast-lane
   labels. Run the existing fast-lane checks first for eligible fast work. A disabled
   fast lane cannot fall through. Valid standalone and follow-up closures have no
   checkbox. Keep the existing mapped path, restricted broker identity and write
   boundaries. Preserve the change-only refusal test. This fixes completion only.
7. PR #577 (71c64550) supersedes the earlier local assumption of silence for
   explicit done without a PR. Use the existing done reason for an operator-requested
   final report. A worker can give the result and a safe evidence reference in
   300 characters. Preserve normal batching, usage holds and idle-only delivery.
   Ensure a queued report survives a worker turn or stop before delivery. A later
   PR for that work replaces the pending no-PR report with normal PR tracking.
   Never convert assistant excerpts, inbox acknowledgements or progress into wakes.
   Free-form interim reporting remains outside this fix under the feature freeze.

## Dependencies

REB-002 consumes REB-001's resolution evidence. REB-004 uses REB-001's retained
queue identity and REB-002's verified disposition evidence. REB-003 is independent.
