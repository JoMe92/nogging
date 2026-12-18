# Tasks

## 1. Console live-stream transport

- [ ] TASK-AJJ-001 [standard] [security] [~180 loc: bounded security refactor] Isolate live-stream transport; see design. Tests: small (frames); medium (socket, subscription, reconnect); large (packed load). Check: `scripts/lib/console_api_watch_test.py`, `console/test/live.test.js`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
