# Tasks

## 1. Chat display sanitization

- [x] TASK-AJI-001 [standard] [security] [~70 loc: isolated security-sensitive sanitization boundary] Preserve bounded chat display sanitization in a separate module. Tests: small redaction order, Unicode, truncation, images and unread parity; large packed chat read. Check: `scripts/lib/console_api_chat_test.py`, `scripts/cli.test.sh`, `scripts/package-manifest.test.sh`.
