# Tasks

## 1. Console action body rules

- [ ] TASK-AJS-001 [standard] [security] [~260 loc: bounded security refactor] Move the Console action body rules and parser into their own module without behavior changes; see design. Tests: small (every rule's refusals, unknown action, steer and stop); medium (answer, intervene, release and board actions through the old import path); large (packed install). Check: `console/test/action-body.test.js`, `console/test/actions.test.js`, `console/test/worker-answer.test.js`, `console/test/session-intervention.test.js`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
