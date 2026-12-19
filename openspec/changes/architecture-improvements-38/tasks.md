# Tasks

## 1. Console command runner

- [ ] TASK-AJR-001 [standard] [security] [~110 loc: bounded security refactor below the range] Share the Console's systemctl and Tailscale output-collecting runner without behavior changes; see design. Tests: small (output cap, exit status, throwing start, missing command, time-out kill and message); medium (service and Tailscale flows, process-boundary contract); large (packed install). Check: `console/test/capped-run.test.js`, `console/test/contract.test.js`, `console/test/service.test.js`, `console/test/tailscale-serve.test.js`, `bin/lib/manifest.js`, `package.json`, `scripts/package-manifest.test.sh`.
