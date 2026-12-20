# Tasks

## 1. The resend sentence says what the code does

- [x] TASK-HS4-001 [routine] [~30 loc: PO-sized docs slice below the range] `docs/security-model.md` and `docs/console.md` say the resend is offered 90 s after the unconfirmed answer until 8 min after the tap, inside the server's 10 min in-memory window, and that a Console restart inside it forgets the key; neither says "never twice". Tests: none (documentation). Check: `scripts/security-docs.test.sh`, `scripts/docs-site.test.sh`.

## 2. A shortened message can be read in full

- [ ] TASK-HS4-002 [standard] [security] [~150 loc: PO-sized slice below the range] `nogg api chat <name> --message <cursor>` and `GET /api/v1/chat/<name>/message?cursor=<n>` answer the one message ending at that cursor, text up to 128 KiB, under the other chat reads' login, sender rule and scrub; `message_missing` otherwise. Tests: small (whole, cut, scrubbed, bad cursors); medium (route, stub nogg). Check: `scripts/lib/console_api_chat_test.py`, `console/test/chat-routes.test.js`.
- [ ] TASK-HS4-003 [standard] [~130 loc: PO-sized slice below the range] A row shown "shortened" gets a "Ganzen Text lesen" button that reads the route once and shows the whole text in place; a failure keeps the cut text with a fixed German retry; no read cursor moves; `docs/console.md` says so. Tests: small (tap, failure and retry, repaint keeps it, bound keeps the note, unread unchanged). Check: `console/test/chat.test.js`, `console/test/chat-routes.test.js`.

## 3. Unread elsewhere is visible in the open conversation

- [ ] TASK-HS4-004 [standard] [~100 loc: PO-sized slice below the range] The open conversation's title shows a dot and the number of other conversations with unread agent messages (not itself; none at zero; in its accessible name), also full screen on a phone; `docs/console.md` says so. Tests: small (excludes the open one; a Lead's message raises it, reading clears it; zero). Check: `console/test/chat.test.js`, `console/test/touch-targets.test.js`.

## Dependencies

- TASK-HS4-003 follows TASK-HS4-002 (it reads the route that task adds, and both change `console/web/chat-routes.js`).
- TASK-HS4-003 follows TASK-HS4-001 (both change `docs/console.md`).
- TASK-HS4-004 follows TASK-HS4-003 (shares `console/web/messages.js`, `console/web/views/chat.css`, `console/test/chat.test.js` and `docs/console.md`).
