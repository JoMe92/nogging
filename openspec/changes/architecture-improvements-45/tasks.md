# Tasks

## 1. Console chat pinned cards

- [ ] TASK-AJY-001 [standard] [security] [~60 loc: below the range, security refactor] Isolate the chat pinned cards and fallback rules, no behavior change; see design. Tests: small (not-running check, reference text, card show and stop); medium (view re-export, page loads module); large (packed install). Check: `console/test/chat-pinned.test.js`, `console/test/chat.test.js`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
