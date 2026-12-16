## 1. Direct dictation

- [x] TASK-CVD-001 [standard] [security] [~180 loc: narrowly scoped security and usability fix] An enrolled, logged-in owner dictates into the chat draft without a terminal code; cloud remains off by default and needs explicit one-use in-app consent.
  Scope: Keep the identity, request, privacy and send-confirmation protections described in the spec; remove the dictation-only code prompt where unused and update `docs/console.md` and `docs/security-model.md`. This is one vertical slice with server and web regression tests, and requires a read-only security review before merge.
  Tests: small — red-first code-prompt regression, direct microphone and draft preservation, cloud consent and send confirmation; medium — local and cloud route success without grant, absent/expired login, absent/ambiguous/revoked device, CSRF and origin rejection before recognition, disabled cloud, denied/missing/replayed/expired or mismatched consent, recognizer failure, no automatic fallback and no implicit send.
  Check: `console/test/chat-voice.test.js`, `console/test/chat.test.js`, `console/test/chat-send.test.js`.

## Dependencies

Execute only after the overlapping `console-chat-ux-2` tasks TASK-CPY-001 through TASK-CPY-004 are integrated; explicit Beads blockers enforce serialization. The composer task changes `console/web/chat-reply.js` and the others share the view, styles and messages. No TTS or dispatch, loops or session wake changes.
