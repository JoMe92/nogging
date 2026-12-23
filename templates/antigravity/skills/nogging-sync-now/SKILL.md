---
name: nogging-sync-now
description: Force an immediate Nogging reconciliation instead of waiting for the timer.
---

# /sync-now — reconcile now

Run `scripts/nogg sync --now` instead of waiting for the 30-second
`nogg-sync.timer` tick. It signals a live resident daemon (`.nogging/state/sync.pid`)
or runs one pass directly. When it prints that the timer holds the sync lock,
report that and stop: do not loop and do not pass `--force`; the next tick
reconciles the rest.

**Done**: the command's output is reported to the operator.
