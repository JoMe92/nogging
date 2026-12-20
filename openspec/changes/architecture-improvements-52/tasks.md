# Tasks

## 1. Console session name rule

- [ ] TASK-AKG-001 [standard] [security] [~45 loc: below the range, security refactor] Share the session name rule with the server's action body, Pi search and chat and session routes; see design. Tests: small (names, route patterns); medium (route refusals); large (packed install). Check: `session-name.test.js`, `action-body.test.js`, `chat.test.js`, `session.test.js`, `bin/lib/manifest.js`, `package.json`, `package-manifest.test.sh`.
- [ ] TASK-AKG-002 [standard] [security] [~20 loc: below the range, security refactor] Use the shared session name rule in the page router and question card; see design. Tests: small (conversation routes, blocked-session card). Check: `session-name.test.js`, `routing.test.js`, `worker-answer.test.js`.
