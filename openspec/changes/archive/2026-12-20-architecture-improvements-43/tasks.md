# Tasks

## 1. Console chat paging

- [x] TASK-AJW-001 [standard] [~110 loc: below the range, a bounded refactor] Isolate the chat backward reading rules, no behavior change; see design. Tests: small (line start, lookback, page bounds); medium (older page, snapshot over a temporary transcript); large (packed install). Check: `scripts/lib/console_chat_paging_test.py`, `scripts/lib/console_api_chat_test.py`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
