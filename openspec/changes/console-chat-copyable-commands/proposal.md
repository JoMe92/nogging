# Console chat that feels like Claude

## Why

A real phone review at 432 CSS px over HTTPS found that Console chat does not
yet feel like a usable conversation. Markdown syntax appears literally,
floating navigation covers message text, and message bubbles feel heavy. The
owner also wants to reply from an enrolled phone without entering a terminal
code for every message.

## What Changes

- Let an owner send a chat message from a valid Console login on an enrolled
  device after an explicit in-app confirmation, without a terminal code for
  each message.
- Render a safe Markdown subset for paragraphs, line breaks, inline code,
  fenced code blocks, bold and italic text, and ordered or unordered lists.
- Make code easy to copy, keep jump controls out of message text, and give
  owner and agent messages a calm, readable visual hierarchy.
- Recheck screenshots using synthetic data at 432 × 900 and 360 × 760.

## Capabilities

### Modified Capabilities

- `console-chat` — render safe Markdown, improve message and navigation
  presentation, and distinguish code entry from the message composer.

## Impact

Console chat and Reply presentation, rendered UI tests, `docs/console.md`, and
an unsigned screenshot re-acceptance report. Chat sends keep enrollment,
Console-login expiry, request protections, size limits, target eligibility,
idempotency and audit behavior. Step-up remains in place for other privileged
actions. No transcript API, unread cursor, dispatch, loops, session wake,
speech output or Researcher changes.
