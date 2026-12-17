# Tasks

## 1. Console chat question boundary

- [ ] TASK-AJB-001 [standard] [security] [~120 loc: bounded security-sensitive refactor] Separate chat question parsing and pairing from transcript reading without behavior changes; see design. Security review before merge.

  Tests: small — valid and invalid question identifiers, malformed choices, hidden metadata, unmatched and repeated answers, earlier-page matching and no identifier leakage; medium — existing chat read and paging through the CLI; large — packed installation loads the chat reader and handles a question and answer. Check: `scripts/lib/console_api_chat_test.py`, `scripts/lib/console_chat_cli_test.py`, `scripts/cli.test.sh`, `scripts/package-manifest.test.sh`.
