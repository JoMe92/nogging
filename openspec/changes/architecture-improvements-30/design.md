# Design

## Evidence and scope

`scripts/lib/console_api_watch.py` has 591 lines; its socket validation and newline-framed herdr subscription transport occupy roughly 170 lines before the watcher's state and timer logic. `console/server/live.js` consumes the watch stream for live sessions, while `console/web/chat-switcher.js` uses session data to offer conversations. The configured production Bead range is 400–1000 lines; this one bounded transport move is intentionally smaller to keep its security review focused. Architecture-improvements-9 optimized liveness reads per rebuild; it did not extract this transport. Changes 19–29 cover different chat concerns. `console/web/messages.js` is larger but is a translation catalog, not this seam.

## Decision

Extract the existing herdr event stream transport, socket checks, protocol exceptions and closely related framing helpers to `scripts/lib/console_watch_transport.py`. Keep orchestration, subscriptions policy, liveness caching, reconnection, snapshots and timers in the watch module. Preserve public/imported seams used by callers and tests, injection points and exception identity without circular imports. Do not change any decision, error, request, size cap, ordering, timeout, cleanup, receipt verification, API output or fallback. In particular retain absolute socket path length, symlink, ownership, mode and receipt identity checks, bounded fragmented frames, malformed-frame refusal and subscription rejection handling. This touches receipt verification and identifiers and is security-sensitive. This is not a change to dispatch, loops, session wake or Antigravity.

Add the new module to `bin/lib/manifest.js`, `package.json` and the module list in `scripts/package-manifest.test.sh`; installed and packed consumers must continue to load the live watcher. Keep existing tests; do not weaken them.

## Verification and recovery

Exercise socket refusals and accepted identity, fragmented and oversized or malformed frames, rejected subscriptions, reconnect and snapshots through existing behavioral suites; add focused parity tests only where missing. Verify packed installation can load the watcher. Existing snapshot and live session behavior must remain identical. Revert the extraction if security checks, stream recovery or package loading regress.
