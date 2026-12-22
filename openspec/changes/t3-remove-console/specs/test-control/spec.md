## REMOVED Requirements

### Requirement: A changed Console test file runs alone

**Reason**: The Product Owner removed the Console and the dashboard in stage 2 of the T3 rebuild (epic SPEC-9nrk5).

**Migration**: There are no Console test files any more; `scripts/test --only <path>` runs a named shell or Python test as before.
