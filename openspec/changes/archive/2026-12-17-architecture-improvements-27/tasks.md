# Tasks

## 1. Console chat adapters

- [x] TASK-AJG-001 [standard] [security] [~170 loc: bounded security refactor] Isolate runtime chat adapters without behavior changes; see design. Tests: small (runtime rows, sender, images, questions); large (packed chat read). Check: `scripts/lib/console_api_chat_test.py`, `scripts/cli.test.sh`, `scripts/package-manifest.test.sh`.
