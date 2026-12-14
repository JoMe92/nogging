# Console chat send privacy and phone verification

## 1. Keep confirmed text out of persisted send inputs

- [ ] TASK-CCU-001 [standard] [security] [~300 loc: focused privacy fix] A confirmed chat message reaches the existing protected send command through standard input and is never persisted as plaintext.
  Keep the existing step-up, confirmation, same-origin, CSRF, size, idempotency, recorded-target, readiness and single-attempt checks. Do not put message text in a grant file, command arguments, environment variables, receipts, audit records, Console logs or session events. Keep only the existing non-text delivery facts in receipts and audits. Update docs/console.md and docs/security-model.md with the transport and retention boundary.
  Tests: small (in-process: bounded input parsing; missing, oversized and reused input is refused; receipts and audit records contain no text); medium (temporary Console and command stub: a confirmed Orchestrator, Planner or Lead send delivers the exact standard-input text once; a unique sentinel is absent from files, arguments, environment, logs, receipts, audit and session events; delivery failure is unverified and is not retried).
  Check: console/test/chat-send.test.js; console/test/chat.test.js; scripts/console-chat.test.sh.

## 2. Verify protected sending from an enrolled phone

- [ ] TASK-CCU-002 [complex] [security] [~180 loc: live phone acceptance report, deliberately small] An unsigned delivery-host acceptance records the updated phone chat send path and its message-retention boundary.
  Using the existing tailnet-only HTTPS endpoint and enrolled phone, complete step-up, confirm and send one recognizable message to a recorded supported Orchestrator, Planner or Lead conversation. Verify the message arrives once, refusal and unverified outcomes do not cause a retry, and the unique text is absent from Console state, logs, receipts, audit records and session events. Make no service, device, port or external-provider changes. Record unavailable or failed rows honestly and leave Signed-off-by blank.
  Tests: none (manual delivery-host and enrolled-phone acceptance recorded in the unsigned report).
  Check: scripts/docs-site.test.sh.

## Dependency contract

Explicit Beads edges (A <- B means A depends on B):

- TASK-CCU-002 <- TASK-CCU-001.

The live acceptance follows the privacy fix. No other dependency is inferred
from task-list order or from association with another change.
