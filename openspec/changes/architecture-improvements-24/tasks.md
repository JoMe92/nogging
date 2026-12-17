# Tasks

## 1. Console chat image-data boundary

- [x] TASK-AJD-001 [standard] [security] [~45 loc: bounded security refactor] Extract inline-image removal unchanged, preserving limits, callable seam and installed payload; see design. Tests: small — Claude/Pi blocks, Codex URLs, escapes, malformed and short input, large-line limits, surrounding text; large — packed install reads image chat. Check: `scripts/lib/console_api_chat_test.py`, `scripts/cli.test.sh`, `scripts/package-manifest.test.sh`.
