# Tasks

## 1. Console Bead id rule

- [ ] TASK-AKH-001 [standard] [security] [~50 loc: below the range, security refactor] Share the Bead id rule with the server's seven copies; see design. Tests: small (ids, named exports); medium (route refusals); large (packed install). Check: `bead-id.test.js`, `action-body.test.js`, `tickets.test.js`, `planner-transfer.test.js`, `bin/lib/manifest.js`, `package.json`, `package-manifest.test.sh`.
- [ ] TASK-AKH-002 [standard] [security] [~45 loc: below the range, security refactor] Use the shared Bead id rule in the page's thirteen copies; see design. Tests: small (routes, waiting list, session card, links). Check: `bead-id.test.js`, `routing.test.js`, `cockpit.test.js`, `session-intervention.test.js`, `ticket-results.test.js`.
