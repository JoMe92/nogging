# Tasks

## 1. Console watch comparison

- [ ] TASK-AJM-001 [standard] [security] [~100 loc: bounded watch comparison refactor] Isolate live watch comparison without behavior changes; see design. Tests: small (event parity and duplicates); medium (refresh and reconnect); large (packed watch read). Check: `scripts/lib/console_api_watch_test.py`, `scripts/cli.test.sh`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
