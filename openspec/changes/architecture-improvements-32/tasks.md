# Tasks

## 1. Console API envelopes

- [ ] TASK-AJL-001 [standard] [security] [~100 loc: bounded shared response contract] Isolate Console API envelope interpretation without behavior changes; see design. Tests: small (envelope and error identity); medium (reader, direct read, chat-send errors); large (packed chat read). Check: `console/test/nogg-client.test.js`, `scripts/cli.test.sh`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
