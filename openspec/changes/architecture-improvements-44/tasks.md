# Tasks

## 1. Console chat choices

- [ ] TASK-AJX-001 [standard] [security] [~65 loc: below the range, a bounded security refactor] Isolate the chat conversation-choice rules and share the route, no behavior change; see design. Tests: small (eligibility, order, route, reply); medium (chat panel and ticket link cases); large (packed install). Check: `console/test/chat-choices.test.js`, `console/test/chat.test.js`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
