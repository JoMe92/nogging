# Tasks

## 1. Console chat source-time boundary

- [ ] TASK-AJC-001 [standard] [~60 loc: bounded pure normalization boundary] Separate recorded source-time normalization from chat transcript reading without behavior changes; see design. Tests: small — valid zoned times, numeric milliseconds, invalid and missing inputs, fallback order and all runtime adapters; large — packed installation reads a chat with source time. Check: `scripts/lib/console_api_chat_test.py`, `scripts/cli.test.sh`, `scripts/package-manifest.test.sh`.
