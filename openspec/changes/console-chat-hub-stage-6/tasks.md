# Tasks

## 1. A Codex conversation can be read

- [x] TASK-HS6-001 [standard] [~70 loc: PO-sized slice below the range] A Codex rollout is found whatever its header size (up to 1 MiB) or session count (the start day's directory first), so a Codex chat opens instead of `transcript_missing`; `docs/console.md` says so. Tests: small (19 KB header, over-cap header, 2100 sessions, ambiguous match refused); medium (stub `nogg api chat`). Check: `scripts/lib/console_chat_source_test.py`, `scripts/lib/console_api_chat_test.py`.

## 2. A message from a machine or another agent is never "Du"

- [x] TASK-HS6-002 [standard] [security] [~60 loc: PO-sized slice below the range] A Claude `cross-session-message` and a machine-made Codex user row (`<recommended_plugins>`, `<codex_internal_context>`, `<hook_prompt>`, `<send_user_message_queue>`, `client_authored: false`) are System rows, never Du; a human row stays Du; `docs/console.md` lists them. Tests: small (each shape red-first, a quoted tag stays Du). Check: `scripts/lib/console_api_chat_test.py`.

## 3. A quiet stretch never moves the cursor backwards

- [x] TASK-HS6-003 [standard] [~80 loc: PO-sized slice below the range] When the bounded tail holds no message, snapshot and resume take the newest messages from the older-page reader, so a cursor inside the file gets no reset, no messages and a cursor not lower; a cursor past the file still resets. Tests: small (red-first: 2.4 MB of tool rows after 3 messages; new message after; shrunk file). Check: `scripts/lib/console_chat_snapshot_test.py`, `scripts/lib/console_api_chat_test.py`.

## 4. A Console send settles however its row arrives

- [x] TASK-HS6-004 [standard] [security] [~80 loc: PO-sized slice below the range] In a Planner or Lead chat a row matching a `pending` send receipt is already Du, and a "Wird gesendet" bubble settles once on its row, also when a gap, older or latest read brings it. Tests: small (pending gives Du; settle on gap, page, latest); medium (route, stub store). Check: `scripts/lib/console_api_chat_test.py`, `console/test/chat-pending.test.js`.

## 5. A stalled read ends instead of freezing the chat

- [x] TASK-HS6-005 [standard] [security] [~90 loc: PO-sized slice below the range] A chat read, form-token read and send POST end after 25 s and release their lock, so polling and resend carry on (an aborted send is the unconfirmed one, same key); a Planner or Lead chat polls and sends without waiting for the sessions list. Tests: small (hung read, hung POST then resend, Lead with a hung sessions read). Check: `console/test/chat.test.js`, `console/test/chat-send.test.js`.

## 6. A very long recovery keeps its missing range

- [ ] TASK-HS6-006 [standard] [~70 loc: PO-sized slice below the range] A recovery holding more than 1000 messages keeps the dropped oldest range as a marked gap and the read cursor never passes its start. Tests: small (red-first: 22000-unit gap, recovery rounds, no unseen message marked read; recovery under the bound unchanged). Check: `console/test/chat.test.js`.

## 7. The reading position holds

- [ ] TASK-HS6-007 [standard] [~100 loc: PO-sized slice below the range] A gap, older or latest read keeps the top visible message at its offset (not the distance from the bottom), also past 1000 held messages and with a live message arriving meanwhile; pinned stays pinned; `docs/console.md` says so. Tests: small (three red-first cases with the fake DOM; pinned reader). Check: `console/test/chat.test.js`, `console/test/chat-pinned.test.js`.

## 8. "neu" and the open conversation agree

- [ ] TASK-HS6-008 [standard] [~60 loc: PO-sized slice below the range] A never-opened conversation starts from its first-seen baseline (0 if started here), so the switcher's "neu" matches the unread divider; the switcher re-reads the sessions list when older than 15 s and on "Erneut versuchen". Tests: small (baseline 30, newest 80; no baseline; started here; re-read after 16 s and on retry). Check: `console/test/chat.test.js`.

## 9. Code, tables and unread marks fit a phone

- [ ] TASK-HS6-009 [routine] [~40 loc: PO-sized CSS slice below the range] Inline code wraps inside its message, table cells wrap within a bound, and every unread row, grouped ones included, carries a named unread mark, so nothing pans the transcript at 390 px; `docs/console.md` says so. Tests: small (CSS rules as `touch-targets.test.js` asserts them; grouped unread row). Check: `console/test/touch-targets.test.js`, `console/test/chat.test.js`.

## 10. Agent markdown renders as written

- [ ] TASK-HS6-010 [standard] [~110 loc: PO-sized slice below the range] A table right after a paragraph line, a one-level nested list, a fence indented in a list item and an underscore inside a word (`my_var`) render as written; nothing else changes. Tests: small (each input red-first; old cases; 128 KiB hostile input stays fast). Check: `console/test/chat-markdown.test.js`.

## Dependencies

- TASK-HS6-002 follows TASK-HS6-001 (both change `docs/console.md` and `scripts/lib/console_api_chat_test.py`).
- TASK-HS6-004 follows TASK-HS6-002 (shares `scripts/lib/console_api_chat_test.py` and `docs/console.md`).
- TASK-HS6-005 follows TASK-HS6-004 (shares `console/test/chat.test.js` and `docs/console.md`).
- TASK-HS6-006 follows TASK-HS6-005 (shares `console/test/chat.test.js`).
- TASK-HS6-007 follows TASK-HS6-006 (both change `console/web/chat.js`, `console/web/chat-history.js` and `docs/console.md`).
- TASK-HS6-008 follows TASK-HS6-007 (shares `console/web/views/chat.js` and `console/test/chat.test.js`).
- TASK-HS6-009 follows TASK-HS6-008 (shares `console/test/chat.test.js` and `docs/console.md`).
- TASK-HS6-010 follows TASK-HS6-009 (shares `docs/console.md`).
- TASK-HS6-003 stands alone (only `console_chat_snapshot.py` and its tests).
