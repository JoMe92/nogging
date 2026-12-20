# Tasks

## 1. Console chat transcript lookup

- [ ] TASK-AJZ-001 [standard] [security] [~120 loc: below the range, security refactor] Isolate the chat transcript lookup rules, no behavior change; see design. Tests: small (Pi refusals, Claude path, Codex search and bound, no import back); medium (reader and unread keep resolving transcripts); large (packed install). Check: `scripts/lib/console_chat_source_test.py`, `scripts/lib/console_api_chat_test.py`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
