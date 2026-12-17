## Why

The shared Console identifier expressions accept a final newline when a caller uses a prefix match. SPEC-0q88k recorded the weakness after a behaviour-preserving extraction. Ticket authorization and other paths use those values in sensitive operations.

## What Changes

- Require the whole input for shared Bead, change and session identifiers, and correct other Console validators whose prefix matches have the same defect.
- Preserve valid identifier formats, refusals and the address-redaction search behaviour.
- Replace the existing weakness-recording expectations with regression coverage and verify representative sensitive boundaries.

## Capabilities

### New Capabilities
- `console-identifier-boundaries`: Whole-input validation of Console identifiers and other affected security-sensitive tokens.

### Modified Capabilities

## Impact

Console Python validators, their callers and targeted tests. No changes to chat optimistic sending, dispatch, loops or session wake.
