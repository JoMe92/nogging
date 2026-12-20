# Tasks

## 1. Console chat choices

- [ ] TASK-AJX-001 [standard] [security] [~65 loc: below the range, a bounded security refactor] Isolate the chat conversation-choice rules, no behavior change; see design. Tests: small (choices, route, reply); medium (panel and ticket link); large (packed install). Check: `console/test/chat-choices.test.js`, `console/test/chat.test.js`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
