# Design

## Evidence and scope

`scripts/nogg task-sizing` sets the Bead range to 400–1000 production lines. `console/server/nogg-client.js` is 757 lines and combines process spawning, read and write calls, planner turns and reader response framing. The Console chat hub uses its `chat` and `chat-unread` read verbs. `console/web/messages.js` is larger but is a translation catalog; `console/web/chat.js` has already been split repeatedly. Architecture-improvements-12 introduced the reader, and 30 extracted the distinct Python herdr watch transport; neither isolates this JavaScript reader's response decoder. This deliberately small refactor is one bounded protocol/security seam rather than an artificial 400-line expansion.

## Decision

Extract only the incremental response framing logic from `console/server/nogg-client.js` to a new pure `console/server/reader-frames.js`. The client remains the only module that spawns processes and retains pending-request ownership, timeouts, failure counts, cleanup, fallback, envelope parsing and all authorization/allow-list and chat-send decisions. Supply the pending-request lookup to the decoder; preserve byte-for-byte header and body handling, maximum header and per-request body limits, request identifier validation, partial frames, multiple frames, and malformed, unknown or duplicate identifiers. Preserve the existing failure/fallback sequence and externally visible error codes, timeouts and ordering. The move touches request identifiers and is security-sensitive. Keep existing exports and callers compatible; no dependency cycle.

List the new module in `bin/lib/manifest.js`, `package.json`, and the `scripts/package-manifest.test.sh` module list, respecting the existing directory-based packaging where applicable; prove the packed installation loads the client and decoder. Keep existing tests and add behavioral coverage only for gaps. There are no other tasks or prerequisite Beads for this change.

## Verification and recovery

Small tests exercise fragmented and coalesced frames, unknown or duplicate identifiers, invalid lengths and oversized headers. Medium client tests exercise reader failure, concurrent pending calls, fallback and restart, keeping existing process tests. A large packed-install check verifies the shipped client can read chat with the new module present. Revert the extraction if framing, fallback, security checks or package loading change.
