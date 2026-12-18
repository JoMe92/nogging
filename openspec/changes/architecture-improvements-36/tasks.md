# Tasks

## 1. Console reader lifecycle

- [ ] TASK-AJP-001 [standard] [security] [~180 loc: bounded security refactor] Isolate reader lifecycle without behavior changes; see design. Tests: small (correlation, fallback, backoff, close); medium (reader process failures and chat reads); large (packed install). Check: `console/test/nogg-client.test.js`, `console/test/reader-frames.test.js`, `scripts/package-manifest.test.sh`, `bin/lib/manifest.js`, `package.json`.
