## 1. Preserve an explicit decision through dispatch

- [ ] TASK-REB-001 [complex] [~360 loc: one bounded queue lifecycle bug with inseparable evidence and delivery tests] Preserve unresolved explicit Lead blockers through turns and holds until verified delivery or same-session done.
  Follow design Decisions 1–4 across scripts/nogg and scripts/lib/session_{signals,dispatch,wake}.py. Document the distinction between text, signal and digest in docs/session-wake.md. Tests: small injected-clock replay of SPEC-540h, pre-tick turn, same-second order, head changes, coalescing, inferred recovery, unrelated done, same-session done clearing only the blocker, CI, conflict and stall controls. Medium temporary session store with Pi, Claude and Codex events, stop, missing evidence, old queue, restart, busy hold, failed then verified send, overflow, redaction and no duplicate on next pass. Stub delivery at the process boundary and never contact production. Check: scripts/lib/session_signals_test.py, scripts/lib/session_dispatch_test.py, scripts/lib/session_wake_test.py, scripts/session-wake-digest.test.sh and scripts/session-wake-integration.test.sh.

## 2. Explain delivery outcomes

- [ ] TASK-REB-002 [standard] [~180 loc: a bounded correction to existing audit reasons] Explain why each dispatch decision was delivered, superseded or cleared without delivery.
  Follow Decision 5 in scripts/lib/session_wake.py and scripts/nogg. Include a redacted example in docs/session-wake.md. Tests: small replay of pending recovery, replacement, verified then cleared, unknown evidence, old rows, failed and unverified sends, overflow and secret filtering. Medium temporary dispatch store through restart, inbox JSON and pause summary. Check: scripts/lib/session_wake_test.py, scripts/session-wake-digest.test.sh and scripts/session-wake-integration.test.sh.

## 3. Finish legitimate work without a task checkbox

- [ ] TASK-REB-003 [standard] [~130 loc: tightly scoped completion guard with existing classification] Complete valid closed standalone and follow-up Beads without a false mapping blocker.
  Follow Decision 6. Align the operator guide, AGENTS.md and shipped agent instructions. Tests: small classification matrix including discovery-only labels and malformed pairs. Medium direct and brokered calls in temporary repos for repeated success without writes, missing or open Bead, unreadable labels, mapped tick and duplicate, change-only failure, disabled or oversized fast lane. Check: scripts/nogg.test.sh, scripts/task-done-broker.test.sh and scripts/ceremony-quick.test.sh.

## 4. Verify the existing final report path

- [ ] TASK-REB-004 [standard] [~230 loc: narrowly scoped regression fix for the existing no-PR delivery path] Deliver an explicit final report without a PR through the existing verified digest.
  Follow Decision 7. Document the worker command, its limits and an operator verification example in docs/session-wake.md and docs/using-with-pi.md. Tests: small explicit done versus plain text, restricted unpushed completion, duplicate ticks, later PR, unknown checks, no-signal nudge and normal holds. Medium isolated Pi-shaped lifecycle and CLI signal through dispatch, queue, restart, worker stop, failed then verified idle delivery, redaction, inbox and audit correlation with a stub transport. Check: scripts/lib/session_dispatch_test.py, scripts/lib/session_wake_test.py, scripts/session-dispatch.test.sh and scripts/session-wake-integration.test.sh.
