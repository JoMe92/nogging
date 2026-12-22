> **Withdrawn 2026-12-22 by change `t3-remove-console`** (stage 2 of the T3 rebuild, epic SPEC-9nrk5). The Product Owner ordered the Console and the dashboard removed, so the remaining tasks are void and this change is archived without applying its spec deltas. Its open Beads are named in `t3-remove-console/design.md` for the operator to close.

## Why

The Pi web-search implementation treats a consent dialog inside Pi as operator approval, while
the host bridge accepts same-user socket callers. A Pi process can therefore request provider
access without an independently verified human decision. The provider key also must not be
readable from the Pi process environment or through same-user process inspection.

## What Changes

- Move the authoritative search approval to the existing owner-authenticated Console, where the
  operator can review the exact normalized, scrubbed query and approve or decline it.
- Make the host search service enforce that approval for one query, one Pi session and one short
  expiry; the Pi process receives results, never an approval capability or provider credential.
- Keep the provider credential inside a host process protected from inspection by the Pi session,
  including through `/proc` process data.
- Update the Pi search requirement, operator guidance and security documentation to describe the
  host-enforced approval boundary.

## Capabilities

### New Capabilities

- `host-owned-search-consent`: require independent host-side approval and process-isolated
  credentials for Pi public search.

## Impact

Changes the existing Console planner research API and UI, host-side Pi search bridge, Pi extension,
tests and operator/security documentation. It adds no persistent service and does not change public
repository analysis, personal Pi settings or model-provider logins.
