## REMOVED Requirements

### Requirement: Closing a Bead can tick its task line immediately

**Reason**: No command ticks a task row while a change is live; status lives only in Beads
(`beads-sync` requirement "Task status lives only in Beads"). `task-done` checks a closure and
changes no file (`beads-sync` requirement "task-done checks a closure and changes no file").

**Migration**: None. `task-done` keeps its name. It no longer sends a request to the sandbox
broker, so a session whose broker predates checkout-aware ticks needs no relaunch for it.
