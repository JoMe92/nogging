# Console chat for supervised agents

## 1. Read agent conversations

- [ ] TASK-CAG-001 [complex] [security] [~900 loc] Read the selected supervised Claude, Codex or safely supported Pi conversation in the Console.
  From the session list and session page, open the selected recorded Orchestrator, Planning, Lead or specialist conversation in `console/web/chat.js`. Extend `nogg api chat` to return only that session's transcript in the existing bounded message shape, with per-session unread state and reconnect support. Support Pi only when its transcript identity can be matched exactly; otherwise fail closed and document the limitation. Preserve inert text rendering and the current Orchestrator chat and local-dictation behavior. Do not add a Researcher role, sending, terminal scraping, search, session controls, dispatch, loops, session wake or inbox behavior.
  Tests: small (recorded-session eligibility, exact identity match, Pi match/refusal, cursor isolation and hostile text sanitization); medium (authenticated Claude, Codex and Pi reads across available roles, reconnect after a bounded gap, session-list navigation, unread state per session, unsupported-source refusal and proof no session action is sent).
  Check: scripts/lib/console_api_chat_test.py; console/test/chat.test.js; console/test/session.test.js; scripts/console-chat.test.sh.

## 2. Send to Planner and Lead

- [ ] TASK-CAG-002 [complex] [security] [~850 loc] Send one confirmed message to a recorded Planner or Lead through the existing protected chat flow.
  Reuse CVS-002's enrolled-device step-up, explicit per-message confirmation, role and readiness checks, CSRF and same-origin validation, idempotency, single delivery attempt and audit without message text. Permit only recorded Planner and Lead targets for this new path and use the existing session-send mechanism. Refuse messages whose first character is `!` or `/` before delivery. Keep Orchestrator sending on its existing path; do not enable Researcher, arbitrary session targets, shell or runtime commands, new auth settings, dispatch, loops or session wake.
  Tests: small (role allow-list, leading `!` and `/` refusal, grant expiry and binding, confirmation, idempotency, audit redaction and unverified delivery); medium (authenticated Planner and Lead sends once, duplicate requests do not resend, unsupported roles and unready sessions refuse, sentinel absent from audit/log/event records, and existing Orchestrator and local dictation flows remain intact).
  Check: console/test/actions.test.js; console/test/audit.test.js; console/test/csrf-grants.test.js; console/test/chat.test.js; console/test/orchestrator.test.js; scripts/console-chat.test.sh.

## 3. Live acceptance

- [ ] TASK-CAG-003 [complex] [security] [~180 loc: live acceptance report, deliberately small] Record an unsigned delivery-host acceptance of agent chat reads and protected Planner/Lead sends.
  On the delivery host and an enrolled phone, verify Orchestrator, Planner and Lead transcript reads for Claude and Codex; verify Pi reading or record the exact fail-closed limitation; confirm unread state is per session; send one confirmed message to a Planner and one to a Lead; verify step-up, role scoping, refusal of leading `!` and `/`, idempotent retry, delivery status and audit without message text. Confirm existing Orchestrator reply and local dictation still work and send nothing before confirmation. Use existing Console and device configuration only, make no external settings changes, leave `Signed-off-by:` blank, and record unavailable or failed rows honestly.
  Tests: none (manual delivery-host and enrolled-phone acceptance recorded in the unsigned report).
  Check: scripts/docs-site.test.sh.

## Dependency contract

- TASK-CAG-001 <- TASK-CVS-003 (the existing protected chat composer and local dictation are the starting surface).
- TASK-CAG-002 <- TASK-CAG-001, TASK-CVS-002 (session selection and the protected Orchestrator send path are prerequisites).
- TASK-CAG-003 <- TASK-CAG-001, TASK-CAG-002, TASK-CVS-004 (acceptance follows the read/send implementation and existing phone-access acceptance).

The relationships are wired explicitly as Beads edges after materialization.
