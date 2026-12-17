# Tasks

## 1. Console chat transcript line processing

- [ ] TASK-AJF-001 [standard] [security] [~100 loc: bounded security-sensitive transcript refactor] Separate bounded transcript line processing and queued-row deduplication without changing output, cursor boundaries, existing reader seams or installed behavior; see design. Tests: small (invalid and partial lines, image-sized records, byte cursors, same and different senders, queued repeats across page boundaries); large (packed chat read). Check: `scripts/lib/console_api_chat_test.py`, `scripts/cli.test.sh`, `scripts/package-manifest.test.sh`.
