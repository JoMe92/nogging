# Tasks

## 1. Console chat sender boundary

- [ ] TASK-AJE-001 [standard] [security] [~120 loc: bounded security refactor] Extract sender and paste classification unchanged, preserving seams and installed payload; see design. Tests: small (flags, injected and hidden text, tags, valid and malformed pastes, three runtimes, long inputs); large (packed chat read). Check: `scripts/lib/console_api_chat_test.py`, `scripts/cli.test.sh`, `scripts/package-manifest.test.sh`.
