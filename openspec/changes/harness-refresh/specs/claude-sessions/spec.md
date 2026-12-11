## REMOVED Requirements

### Requirement: A Claude-only hook refuses a blocked launch one step earlier

**Reason**: `scripts/nogg session launch` already refuses a Lead or
specialist launch for a Bead with an unmet blocking dependency, for every
agent and before any side effect (requirement "Launch refuses a Lead or
specialist session for a Bead with an unmet recorded dependency"). The
Claude-only hook repeats the same query and adds no behaviour a caller can
observe.

**Migration**: `npx nogging update` removes the unmodified hook file and its
`PreToolUse` entry (installer requirement "Update retires a removed shipped
file and its settings entry"). A blocked launch is still refused by
`session launch`, with the same blocking Bead IDs in its message.
