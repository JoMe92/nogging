# Harden planner evidence handling

## Why

Security reviews of the merged project attachment and project evidence work
left seven low-severity findings on SPEC-rvu2 and SPEC-nuo0. They concern PDF
classification, source filtering and display, query argument handling, and
resource use during freshness checks. Each finding is confirmed in its review
note and has a focused regression scenario.

## What Changes

- Preserve correct image classification and active-content checks for bounded
  PDF dictionary and filter edge cases.
- Keep sensitive project files out of source search, search only scrubbed text,
  safely pass option-like queries, and remove control characters from claims.
- Bound simultaneous project-source freshness checks.

## Capabilities

### New Capabilities

- `planner-evidence-hardening` specifies safe handling and bounded inspection
  of evidence used by the private Planner.

### Modified Capabilities

None.
