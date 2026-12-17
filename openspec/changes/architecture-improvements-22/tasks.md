# Tasks

## 1. Console chat question boundary

- [x] TASK-AJB-001 [standard] [security] [~120 loc: bounded security-sensitive refactor] Separate question parsing and pairing from chat transcript reading without behavior changes; see design. Tests: small — invalid IDs, malformed choices, hidden metadata, unmatched and repeated answers, paging and no ID leaks; medium — CLI chat paging; large — packed chat question and answer. Check: `scripts/lib/console_api_chat_test.py`, `scripts/lib/console_chat_cli_test.py`, `scripts/cli.test.sh`. Security review before merge.

  Preserve `package.json` and `bin/lib/manifest.js` payload coverage; also check `scripts/package-manifest.test.sh`.
