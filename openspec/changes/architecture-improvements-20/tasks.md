# Tasks

## 1. Transcript row presentation

- [ ] TASK-AIZ-001 [standard] [security] [~160 loc: bounded security-sensitive presentation seam] The Console chat renders regular, folded system and first-message rows through a separate presentation boundary, while preserving the existing sender labels, safe Markdown, source times, accessibility, cursor callbacks and unread behavior; sending, receipt and identity rules remain untouched. Tests: small — regular sender and runtime labels, untrusted text, system fold/unfold and first-message callback without changing read state; large — packed Console includes and loads the extracted module. Check: `console/test/chat.test.js`, `console/test/chat-markdown.test.js`, `scripts/cli.test.sh`. Security review is required before merge.
