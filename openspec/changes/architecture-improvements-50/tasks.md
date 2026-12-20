# Tasks

## 1. Console chat addresses

- [ ] TASK-AKE-001 [standard] [security] [~60 loc: below the range, security refactor] Share the chat read, events and history addresses, no behavior change; see design. Tests: small (encodings, suffixes); medium (view and landing reads); large (packed install). Check: `chat-routes.test.js`, `chat.test.js`, `chat-landing.test.js`, `bin/lib/manifest.js`, `package.json`, `package-manifest.test.sh`.
- [ ] TASK-AKE-002 [standard] [security] [~30 loc: below the range, security refactor] Share the chat page address and the reply send path, no behavior change; see design. Tests: small (page address); medium (reply send, landing route). Check: `chat-routes.test.js`, `chat-choices.test.js`, `chat-send.test.js`, `chat-landing.test.js`.
