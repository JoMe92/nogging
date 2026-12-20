# Tasks

## 1. Console planner calls

- [x] TASK-AJT-001 [standard] [security] [~150 loc: below the range, a bounded security refactor] Move the Console planner calls into their own module without behavior changes; see design. Tests: small (refusals, argument vectors, turn and cancel); medium (old import path); large (packed install). Check: `console/test/nogg-planner.test.js`, `console/test/nogg-client.test.js`, `console/test/contract.test.js`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
