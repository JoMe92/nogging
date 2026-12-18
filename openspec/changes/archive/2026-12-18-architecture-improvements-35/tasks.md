# Tasks

## 1. Console watch sources

- [x] TASK-AJO-001 [standard] [security] [~100 loc: bounded identifier-sensitive refactor] Isolate watch input reads without behavior changes; see design. Tests: small (fingerprints, pane ownership, failures); medium (watch resynchronization); large (packed install). Check: `scripts/lib/console_api_watch_test.py`, `scripts/console-api.test.sh`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
