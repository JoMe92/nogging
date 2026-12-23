---
description: Force an immediate Nogging reconciliation instead of waiting for the timer.
---

# /sync-now — reconcile now

Reconcile now instead of waiting for the 30-second `nogg-sync.timer` tick:

```bash
scripts/nogg sync --now
```

- **Resident daemon running** (`.nogging/state/sync.pid` names a live process): it is sent `SIGUSR1`
  and reconciles now.
- **No daemon**: a pass runs directly (the normal path).
- **Sync lock held by the timer**: the command says so and exits without retrying. Surface that
  message and stop; do not loop and do not pass `--force`. The next tick reconciles what is left.

Report the command's output to the operator.
