## 1. Recover chat and deployed shell

- [ ] TASK-CERCHAT-001 [standard] [~220 loc: focused conversation read recovery] Keep a loaded transcript and usable composer visible under a compact transient read notice; retry first reads, later reads and stale-cursor recovery with capped backoff until success, while preserving correct bounded, gap and disconnected states and existing access restrictions. Preserve the phone full-screen layout and one-tap send.
  Tests: small — red-first initial failure and automatic recovery, loaded failure and recovery with transcript and draft retained, backoff and cancellation, stale snapshot recovery, bounded/gap/disconnected state and access refusals.
  Check: `console/test/chat.test.js`, `console/test/chat-send.test.js`.

- [ ] TASK-CERCHAT-002 [standard] [~250 loc: focused shell freshness and safe update] Detect a restarted Console's changed build in an open page and offer a compact one-tap reload without losing a draft or interrupting an in-flight action; ensure online shell requests never receive an older build after restart, including transition from the existing worker, while retaining coherent offline behavior and private-data cache exclusions. Preserve one-tap send and phone full-screen layout.
  Tests: small — red-first old-worker cache transition across builds, current assets and offline fallback, unchanged build and unavailable status, update notice and safe reload with empty versus nonempty draft and in-flight action, no private-data caching; medium — local server restart with two builds and controlled worker verifies recovery to a consistent new shell.
  Check: `console/test/notifications.test.js`, `console/test/settings-request.test.js`, `console/test/chat.test.js`.
