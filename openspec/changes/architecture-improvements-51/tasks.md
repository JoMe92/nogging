# Tasks

## 1. Console chat message limits

- [x] TASK-AKF-001 [standard] [security] [~45 loc: below the range, security refactor] Share the chat message size limit, command prefix and byte count with the sender and dictation, no behavior change; see design. Tests: small (byte count, prefix, limit); medium (send refusals, dictation draft); large (packed install). Check: `chat-text-rules.test.js`, `chat-send.test.js`, `chat-voice.test.js`, `bin/lib/manifest.js`, `package.json`, `package-manifest.test.sh`.
- [ ] TASK-AKF-002 [standard] [security] [~25 loc: below the range, security refactor] Use the shared message limits in the reply dock and load the module in the page, no behavior change; see design. Tests: small (dock limit and prefix refusals); medium (counter, send). Check: `chat-text-rules.test.js`, `chat.test.js`.
