## Scope and evidence

`console/server/nogg-client.js` (693 lines) handles persistent reader startup, request correlation, fallback, shutdown and backoff as well as other client operations. Move the reader management into `console/server/nogg-reader.js`; this differs from architecture-improvements-31, which moved only response framing to `reader-frames.js`. Keep framing there and keep all public exports and call signatures of `nogg-client.js` compatible.

The client remains the only module that imports `node:child_process` and controls what commands may run. Inject the reader spawn operation, clock and needed settings into the helper; do not broaden the allowed commands or transfer ticket, planner or chat-send behavior. Keep the environment and sandbox eligibility checks, request IDs, response size and deadlines, version handling, fallback, concurrent pending calls, close, restart delay, failure threshold, errors and process cleanup behavior unchanged. Request IDs and read restrictions make this a security-sensitive refactor.

Ship the new module via `bin/lib/manifest.js`, `package.json` and `scripts/package-manifest.test.sh`. Cover ordinary and concurrent reads, malformed frames, refused reads, timeouts, process exits, fallback, backoff and close with focused tests; preserve existing tests and include a packed-install check. No behavior changes or test weakening.
