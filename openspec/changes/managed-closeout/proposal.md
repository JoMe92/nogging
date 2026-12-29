# Close short child tasks and retire merged work

## Why

One-off reviews and checks stay in the orchestrator's workspace long after their results have
reached the parent. Merged task branches and checkouts accumulate on the host and on origin.

## What Changes

- Give the orchestrator one rule for keeping or retiring a child and a durable Bead trail.
  T3 archives a short chat. Session hosts such as Herdr keep their native cleanup boundary.
- Add a preview and guarded application for one merged branch or the backlog. Teach the
  orchestrator to finish the branch it just integrated and report anything still held.

## Impact

Affects orchestration-agent and agent-worktrees, the shipped CLI, prompts and guides.
No new service, timer, dispatch rule, merge authority or change to a host's private data.
