# Tasks

## 1. Console reader frames

- [x] TASK-AJK-001 [standard] [security] [~100 loc: bounded security refactor] Isolate reader response framing without behavior changes; see design. Tests: small (fragmented, invalid, oversized frames); medium (pending calls, fallback, restart); large (packed chat read). Check: `console/test/nogg-client.test.js`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
