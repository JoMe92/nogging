# Tasks

## 1. Console chat choices

- [ ] TASK-AJX-001 [standard] [security] [~65 loc: below the range, security refactor] Isolate chat conversation-choice rules, no behavior change; see design. Tests: small (choices, route, reply); medium (panel, ticket link); large (packed install). Check: `console/test/chat-choices.test.js`, `console/test/chat.test.js`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
