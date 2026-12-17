# Tasks

## 1. Chat status presentation

- [ ] TASK-AJA-001 [standard] [security] [~100 loc: bounded security-sensitive presentation seam below the range] Separate chat session-status and unanswered-question presentation from transcript panel orchestration while preserving existing imports, encoded session links, accessible announcements and all chat behavior; see design. Tests: small — working, limit and input status transitions, repeated updates, unanswered and answered questions, encoded session links and missing session; large — packed Console loads the new module. Check: `console/test/chat.test.js`, `scripts/cli.test.sh`. Security review required before merge.
