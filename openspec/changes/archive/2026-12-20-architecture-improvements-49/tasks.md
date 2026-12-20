# Tasks

## 1. Console request body parsing

- [x] TASK-AKD-001 [standard] [security] [~45 loc: below the range, security refactor] Share the JSON body rule, no behavior change; see design. Tests: small (body shapes, refusal); medium (send, voice, action parsers); large (packed install). Check: `body-doc.test.js`, `chat-send.test.js`, `chat-voice.test.js`, `action-body.test.js`, `bin/lib/manifest.js`, `package.json`, `package-manifest.test.sh`.
