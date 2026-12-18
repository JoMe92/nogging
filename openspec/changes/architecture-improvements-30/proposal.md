# Console live-stream transport boundary

## Why

The Console's live session stream supports choosing and observing conversations. Its 591-line Python watch module mixes the herdr socket trust and frame protocol with snapshot, incremental update and timer orchestration. Separating the transport makes this security-sensitive seam easier to review without changing the chat hub's behavior.

## What changes

Move the existing verified herdr subscription transport into one internal module, keeping the watch output, reconnection behavior and security checks unchanged. Ship the module in installed packages and retain behavioral tests. This is a refactor, not a feature; no dispatch, loop, session wake or Antigravity feature changes are in scope.

## Capabilities

No spec-level behavior changes; existing Console live-stream contracts remain in force.

## Impact

Console watch transport, its existing tests, and package distribution manifests. No public API or configuration changes.
