# Tasks

## 1. Receipt attribution evidence

- [ ] TASK-CXH-001 [routine] [security] [~0 loc: security documentation only] Explain the digest-replay limit in `docs/console-api.md` and the Console chat guidance: a started receipt counts as sent even if delivery is not established, so a later identical short text for the same session and conversation can be shown as owner; digest matching is not proof of authorship. Tests: none (documentation only; review wording against the existing receipt rule). Check: docs/console-api.md, docs/console.md

- [x] TASK-CXH-002 [standard] [security] [~0 loc: targeted integration test only] A real `nogg api chat` invocation over isolated temporary state reads a Pi transcript and the correctly located private send receipt: the matching user row is owner and an unmatched row is input. The test must fail if the CLI passes a wrong or absent receipt directory. Tests: medium (CLI process with temporary state, transcript and receipt; assert both returned senders). Check: scripts/lib/console_chat_cli_test.py

## 2. Sender and unread regressions

- [ ] TASK-CXH-003 [standard] [security] [~0 loc: sender-boundary tests only] Exercise the sender wrapper for specialists across Claude, Codex and Pi, and rerun hidden-character and paste cases through it so machine input never becomes owner. Tests: small (runtime matrix; matched and unmatched receipts; hidden prefixes and paste cases through wrapped reads). Check: scripts/lib/console_api_chat_test.py

- [ ] TASK-CXH-004 [standard] [~0 loc: focused unread regression test only] Prove that sender wrapping and receipt matches do not alter the unread count or the newest-agent cursor. Tests: small (compare matched and unmatched user input around agent messages, including later input, and assert identical unread counts and newest-agent cursor). Check: scripts/lib/console_api_chat_test.py, console/test/chat.test.js
