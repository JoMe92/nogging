## Context

Today `console/web/chat-reply.js` waits for the send response before handing the message to `console/web/chat.js`; `console/web/messages.js` supplies an alarming unverified notice. `console/web/views/chat.js` owns the panel lifecycle. TASK-CWA-003 is concurrently refactoring the same panel and is an explicit execution blocker. Existing transcript attribution and receipts remain authoritative.

## Decisions

Create a display-only, session-scoped outgoing entry at the validated tap, before any asynchronous work. Associate each attempt with its own local identity and transcript baseline, not just text. Reconcile only with eligible new authoritative owner rows, consuming at most one entry per row and never using a pre-existing, other-session, agent, or input row as confirmation. Preserve the existing receipt/sender decision: the optimistic entry must not write receipts or change how transcript rows are classified. Identical messages and refresh/send response races need explicit coverage. If an unambiguous match is unavailable, do not manufacture attribution or hide an unrelated row.

Accepted but unconfirmed, including a transport interruption after posting, is ambiguous rather than a definite failure: show no warning and never auto-retry. A subtle non-alarming mark is optional. Refusals, a known gone session, HTTP errors and pre-post failures may show a compact self-clearing failure notice and remove the failed optimistic entry; preserve the attempted text without overwriting subsequent edits, or offer it for explicit one-tap resend. Do not equate loss of a response with proof of failure. No automatic resend, no extra posts on rerender, polling or double tap; retain existing idempotency and authorization protections. A manual retry is a new deliberate action, never an automatic retry.

The field remains editable throughout, closes the keyboard on send and clears only the sent draft without discarding later edits. No separate sent notice. Page/session disposal must not leak pending entries into another session. Update user-facing documentation without claiming delivery was confirmed.

## Risks / Trade-offs

Optimistic display can briefly imply delivery where none occurred; definite failure corrects it, while ambiguity remains quiet by PO decision. Identical text and concurrent transcript reads make matching sensitive: prefer a conservative match using available evidence and test one-to-one behavior. Existing matching limitations and receipt replay caveat remain; this change does not assert stronger proof than the transcript supplies. Security review is required before merge.
