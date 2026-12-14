# Console chat send privacy and phone verification

## Why

The recorded chat-send review found that message text briefly passes through a
single-use grant file before it reaches the existing session-send path. The
file is private and removed after use, but message content should stay in
memory while the Console delivers it. The protected phone flow also needs a
live check of this boundary on the delivery host.

## Assumption for review

This plan addresses the recorded send-text privacy finding and verifies the
updated path on a phone. It does not add general transcript presentation,
navigation, dictation or new chat controls; those remain in the existing
Console chat plans.

## What Changes

- Pass confirmed chat text to the existing send command through standard input
  so the message is not written to a grant file, command arguments, environment,
  receipts, audits or logs.
- Preserve the current enrolled-device step-up, explicit confirmation,
  same-origin and CSRF checks, target checks, idempotency and one-attempt
  delivery behavior.
- Record an unsigned delivery-host phone acceptance that verifies the updated
  send path and the absence of retained message text.

## Capabilities

### Modified Capabilities

- console-chat — require confirmed message text to remain ephemeral while it
  passes through the protected send path.

## Impact

The existing Console chat send route and command boundary, their tests, and
docs/console.md and docs/security-model.md. The live check uses the existing
tailnet-only Console phone setup and enrolled device. It adds no public access,
speech output, new login setting, session control, dispatch, loop or wake
behavior.
