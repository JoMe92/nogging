## Scope and evidence

`scripts/lib/console_api_watch.py` (416 lines) owns both watch scheduling and the standalone filesystem fingerprint and pane-to-session ownership reads. Extract those two reads into `scripts/lib/console_watch_sources.py`, leaving scheduling, transport and comparison in their existing modules. This is distinct from changes 30 and 33, which extracted transport and comparison respectively. Keep the existing import names available from the watch module to avoid breaking callers.

Preserve record filtering, ordering, duplicate ownership, session scoping, missing files and exception handling exactly; preserve the injection seam for stat and event paths. Do not change watch event formats, timing, privacy, security boundaries or failure behavior. Pane and session identifiers are involved, so the task is security tagged. No new features.

Ship the helper through `bin/lib/manifest.js`, `package.json`, and `scripts/package-manifest.test.sh`. Cover ordinary, closed, malformed or missing records, shared panes, different herdr sessions, and stat failures at the smallest practical test size, plus existing watch integration and a packed install. Existing tests must not be weakened.
