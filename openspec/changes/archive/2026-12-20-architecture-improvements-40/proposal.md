## Why

`console/server/nogg-client.js` is the Console's largest server module (516 lines). About 140 of them are the planning chat's four calls (`planner capabilities`, `web-search`, `source` and `turn`), each with its own argument validation and, for a turn, a grant check, the message sent on standard input, a cancel channel and two timers. The chat hub's planning conversation is reviewed inside a file that also holds the process starter, the read and ticket calls, the stream reader and the systemctl, Tailscale and recognizer runners.

## What changes

Move the planner calls into their own module and keep the existing import path and the client's public surface working. Every validation, argument vector, limit, timer, event and error code stays exactly as it is. Ship the module in the installed payload and cover it with focused tests.

## Non-goals

No change to a verb, grant, argument, limit, timeout, cancel behaviour, event contract or error code; no change to the single process-starting module rule; no new feature; no dispatch, loop or session-wake changes.
