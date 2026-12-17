## 1. Optimistic chat

- [ ] TASK-COS-001 [complex] [security] [~300 loc: bounded frontend send and reconciliation security slice] On a valid one-tap send the selected chat immediately shows the owner's message; ambiguous delivery is quiet, definite failures preserve text and show compact self-clearing notices, and authoritative transcript rows replace display-only entries without duplicate delivery or changed sender attribution.
  Scope: Keep the field editable, preserve later edits, close the keyboard, retain authorization, receipts and idempotency, and update Console guidance. Requires read-only security review before merge.
  Tests: small (red-first immediate display before response; accepted unconfirmed and lost response without warning or resend; definite refusal, gone session, HTTP and pre-post failures with self-clearing notice and recoverable text; edit during flight and keyboard blur; same-text attempts, existing and unrelated rows, transcript-before-response and session switch/disposal; one-to-one settlement, unchanged sender decision and no extra post on double tap, refresh or retry-free polling). Check: `console/test/chat.test.js`, `console/test/chat-send.test.js`, `console/test/messages.test.js`.

## Dependencies

TASK-COS-001 is blocked by TASK-CWA-003 (SPEC-4s2u6): both change the chat panel and its pending/alignment paths. Integrate the refactor before this slice.
