## Evidence and scope

`scripts/lib/console_api_watch.py` (430 lines) handles transport recovery, refresh scheduling and state comparison. Its `emit_changes` compares named sessions and unmanaged agent multisets and decides between incremental events and a resynchronizing snapshot. `console/web/live-state.js` consumes the watch state; chat relies on that live session context. Earlier architecture-improvements-30 extracted transport, not this comparison.

## Decision

Extract the pure comparison and event-selection logic into `scripts/lib/console_watch_diff.py`, leaving the watcher responsible for reading, snapshot emission, caches, timing, transport, redaction and output. Preserve compatibility for existing imports and test seams if relevant. Preserve existing ordering and multiplicity exactly, including the current behavior for duplicate unmanaged entries, removals triggering one snapshot, sorted removed session names, unchanged entries, and comparison of canonical JSON values. No new process or persistent state.

The task is security-tagged because session names/identifiers cross the existing event boundary; it must not alter identification, redaction, event schemas, authorization or receipts. Ship the new module via `bin/lib/manifest.js`, `package.json`, and the `scripts/package-manifest.test.sh` module list.

## Verification and risk

Exercise identical and changed sessions, sorted removals, unmanaged additions, duplicates and removal-triggered snapshots as small in-process tests. Exercise watcher refresh and reconnect as medium tests using the existing controlled sources, and a packed watch read as large coverage where supported by existing package tests. Compare emitted event order and payloads, not just counts. Keep current tests and assertions. A regression in live state is mitigated by direct parity tests and the existing watcher suite; revert the isolated move if parity fails.
