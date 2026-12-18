# Tasks

## 1. Console event stream parsing

- [ ] TASK-AJQ-001 [standard] [security] [~150 loc: bounded security refactor] Share Console event-line parsing without behavior changes; see design. Tests: small (fragmented lines, blanks, malformed and oversized input); medium (watch and planner end, error and cancellation); large (packed install). Check: `console/test/nogg-client.test.js`, `console/test/planner-chat.test.js`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
