# Tasks

## 1. Console live-stream transport

- [ ] TASK-AJJ-001 [standard] [security] [~180 loc: bounded security-sensitive transport refactor] Isolate the Console live-stream transport without behavior changes; see design. Tests: small (frame parsing and refusals); medium (socket identity, subscription and reconnect); large (packed watcher load). Check: `scripts/lib/console_api_watch_test.py`, `console/test/live.test.js`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
