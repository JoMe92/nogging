# Console chat that feels like Claude

## Why

A real phone review at 432 CSS px over HTTPS found that Console chat does not
yet feel like a usable conversation. Markdown syntax appears literally,
floating navigation covers message text, message bubbles feel heavy, and the
step-up code field can be mistaken for the message composer.

## What Changes

- Render a safe Markdown subset for paragraphs, line breaks, inline code,
  fenced code blocks, bold and italic text, and ordered or unordered lists.
- Make code easy to copy, keep jump controls out of message text, and give
  owner and agent messages a calm, readable visual hierarchy.
- Make the step-up code entry visually distinct and compact while keeping the
  message composer visible in its separate, gated area.
- Recheck screenshots using synthetic data at 432 × 900 and 360 × 760.

## Capabilities

### Modified Capabilities

- `console-chat` — render safe Markdown, improve message and navigation
  presentation, and distinguish code entry from the message composer.

## Impact

Console chat and Reply presentation, rendered UI tests, `docs/console.md`, and
an unsigned screenshot re-acceptance report. No send, authentication,
transcript API, session authority, unread cursor, dispatch, loops, session wake,
speech output or Researcher changes.
