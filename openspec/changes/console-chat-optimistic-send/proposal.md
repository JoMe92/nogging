## Why

On 2026-12-17 the Product Owner saw the alarming unconfirmed-delivery notice on a phone and asked for an optimistic chat: “wird schon gutgehen”. The message should appear immediately rather than wait for a delivery result.

## What Changes

- Display the owner's outgoing message immediately on the tap, without a success or unconfirmed warning notice.
- Reconcile the display-only bubble with the authoritative transcript; retain the sender and receipt rules and never automatically resend.
- Show a compact self-clearing notice only for a definite failure, preserving the text for an explicit retry.

## Capabilities

### New Capabilities
- `console-chat-optimistic-send`: immediate, safe optimistic chat feedback and reconciliation.

### Modified Capabilities

## Impact

Console chat composer, transcript panel, localized messages, styling, focused tests and user documentation. No dispatch, loop, session wake or delivery-protocol feature changes.
