# Tasks

## 1. Console session attention

- [ ] TASK-AJN-001 [standard] [security] [~100 loc: bounded security refactor] Isolate session attention reads without behavior changes; see design. Tests: small (session item parity, privacy and failures); medium (attention aggregation); large (packed attention read). Check: `scripts/lib/console_api_attention_test.py`, `scripts/cli.test.sh`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
