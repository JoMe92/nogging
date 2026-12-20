# Tasks

## 1. Console chat retry and pace

- [x] TASK-AJV-001 [standard] [~90 loc: below the range, a bounded refactor] Isolate chat retry and read-pace rules, no behavior change; see design. Tests: small (delays, one retry, pace); medium (view retry and polling cases); large (packed install). Check: `console/test/chat-pace.test.js`, `console/test/chat.test.js`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
