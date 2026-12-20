# Tasks

## 1. Console chat pending sends

- [ ] TASK-AJU-001 [standard] [security] [~110 loc: security refactor] Isolate pending-send rules, no behavior change; see design. Tests: small (rules); medium (panel cases); large (packed install). Check: `console/test/chat-pending.test.js`, `console/test/chat.test.js`, `console/test/chat-send.test.js`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
