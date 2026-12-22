## REMOVED Requirements

### Requirement: Console identifiers consume the entire input

**Reason**: The Product Owner removed the Console and the dashboard in stage 2 of the T3 rebuild (epic SPEC-9nrk5); T3 Code is where agents run and are watched.

**Migration**: Watch and steer agents in T3 Code and read state with `bd` and the `nogg` commands that stay; `update` and `remove` retire an installed Console or dashboard service.

### Requirement: Other security-sensitive Console tokens consume the entire input

**Reason**: The Product Owner removed the Console and the dashboard in stage 2 of the T3 rebuild (epic SPEC-9nrk5); T3 Code is where agents run and are watched.

**Migration**: Watch and steer agents in T3 Code and read state with `bd` and the `nogg` commands that stay; `update` and `remove` retire an installed Console or dashboard service.
