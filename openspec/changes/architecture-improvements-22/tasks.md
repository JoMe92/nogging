# Tasks

## 1. Console chat question boundary

- [ ] TASK-AJB-001 [standard] [security] [~120 loc: bounded security-sensitive refactor below the range] Separate chat question and answer parsing and pairing from the transcript reader while preserving the existing chat API, bounded lookback, validation, sanitization and installed behavior; see design. Tests: small — valid and invalid question identifiers, malformed choices, hidden metadata, unmatched and repeated answers, earlier-page matching and no identifier leakage; medium — existing chat read and paging through the CLI; large — packed installation loads the chat reader and handles a question and answer. Check: `scripts/lib/console_api_chat_test.py`, `scripts/lib/console_chat_cli_test.py`, `scripts/cli.test.sh`, `scripts/package-manifest.test.sh`. Security review before merge.
