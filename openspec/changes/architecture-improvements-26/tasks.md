# Tasks

## 1. Console chat transcript line processing

- [ ] TASK-AJF-001 [standard] [security] [~100 loc: bounded security refactor] Extract transcript line processing unchanged; see design. Tests: small (malformed lines, images, cursors and queued repeats); large (packed chat read). Check: `scripts/lib/console_api_chat_test.py`, `scripts/cli.test.sh`, `scripts/package-manifest.test.sh`.
