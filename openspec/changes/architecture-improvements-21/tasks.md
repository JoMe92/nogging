# Tasks

## 1. Chat status presentation

- [ ] TASK-AJA-001 [standard] [security] [~100 loc: bounded security-sensitive seam] Separate chat status and question presentation while preserving imports, encoded links, accessibility and behavior; see design. Tests: small — status transitions, repeated updates, answered and unanswered questions, encoded links, missing session; large — packed Console loads the module. Check: `console/test/chat.test.js`, `scripts/cli.test.sh`. Security review before merge.
