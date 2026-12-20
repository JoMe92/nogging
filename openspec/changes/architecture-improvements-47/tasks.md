# Tasks

## 1. Console chat snapshot and resume answers

- [x] TASK-AKA-001 [standard] [security] [~130 loc: below the range, security refactor] Isolate the chat snapshot and resume rules, no behavior change; see design. Tests: small (page, snapshot, resume, gap, reset); large (packed install). Check: `console_chat_snapshot_test.py`, `console_api_chat_test.py`, `bin/lib/manifest.js`, `package.json`, `package-manifest.test.sh`.
