# Design

## Evidence and scope

`scripts/nogg task-sizing` gives a 400–1000 production-line Bead range. `console/server/nogg-client.js` is 733 lines and combines process spawning, chat reads and sends, reader lifecycle, and response envelope interpretation. The chat view polls its API while active (`console/web/views/chat.js`); `chat` and `chat-unread` share this client. `console/web/messages.js` is larger but is a translation catalog. Previous improvements 19–31 extracted other chat helpers, watch transport and reader framing; response envelope interpretation remains in the client. A small isolated contract is preferable to artificially expanding this refactor.

## Decision

Move the pure API version, error type, version mismatch and envelope interpretation into `console/server/nogg-envelope.js`, re-exporting existing public names from `nogg-client.js` so existing consumers and `instanceof` continue to work. Both the reader and one-shot paths must use the same type and interpretation. Preserve status handling, malformed JSON, version exceptions, error messages, data and error precedence exactly. The client remains the only process spawner and retains all command allow-lists, input handling, timeouts, framing, fallback and authorization decisions. This is security-sensitive because the same error contract covers chat send; no send policy changes.

List the new module in `bin/lib/manifest.js`, `package.json` and the `scripts/package-manifest.test.sh` module list, following existing packaging conventions. Keep existing tests and cover any missing behavioral cases. No dependency on another Bead is required.

## Verification

Small tests cover successful and malformed envelopes, version mismatch and exceptions, error and status precedence, compatibility of exported error identity. Medium tests cover reader and direct-process paths and chat-send error propagation. A packed installation test proves the installed client loads and reads chat. If contracts change, revert the extraction; do not broaden the task to change behavior.
