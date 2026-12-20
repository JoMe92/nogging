# Tasks

## 1. Console chat landing

- [ ] TASK-AKC-001 [standard] [security] [~60 loc: below the range, security refactor] Isolate the chat landing rules, no behavior change; see design. Tests: small (newest first, fallthrough, login refusal, list, guide, close); medium (view uses it, page loads module); large (packed install). Check: `console/test/chat-landing.test.js`, `console/test/chat.test.js`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
