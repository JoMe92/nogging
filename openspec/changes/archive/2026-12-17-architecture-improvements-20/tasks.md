# Tasks

## 1. Transcript row presentation

- [x] TASK-AIZ-001 [standard] [security] [~160 loc: bounded security-sensitive seam] Separate chat row presentation without changing behavior or send, receipt and identity rules; see design. Tests: small — labels, untrusted text, folding, first-message callback and unchanged read state; large — packed Console loads the module. Check: `console/test/chat.test.js`, `console/test/chat-markdown.test.js`, `scripts/cli.test.sh`. Security review required before merge.
