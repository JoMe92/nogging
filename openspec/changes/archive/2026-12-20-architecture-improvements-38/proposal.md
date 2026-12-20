## Why

The Console's one process-boundary module, `console/server/nogg-client.js`, carries two near-identical command runners (the service's `systemctl --user` call and the Tailscale Serve call) next to the nogg client the chat hub reads through. A single shared output-collecting runner makes the boundary that every chat read, send and voice call passes through shorter and easier to review, without changing what is started.

## What changes

Extract the duplicated start, collect, cap and time-out logic of the systemctl and Tailscale runners into a bounded helper that is handed an already-built child start. The command words, argument vectors, spawn calls, environments, limits and messages stay as they are. Ship the helper in the installed payload and cover it with focused tests.

## Non-goals

No change to the nogg command allow-lists, chat send, grants, authorization, the speech recognizer runner, the reader or planner streams; no new process imports; no user-facing change; no dispatch, loop or session-wake features.
