# Tasks

## 1. Console command runner

- [ ] TASK-AJR-001 [standard] [security] [~110 loc: bounded security refactor] Share the systemctl and Tailscale runner without behavior changes; see design. Tests: small (cap, status, throwing start, time-out); medium (contract, service); large (packed install). Check: `console/test/capped-run.test.js`, `console/test/contract.test.js`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
