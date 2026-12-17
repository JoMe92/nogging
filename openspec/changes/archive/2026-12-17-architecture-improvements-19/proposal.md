## Why

The Console chat hub's `console/web/chat.js` is 816 lines and mixes the transcript panel with date formatting, day labels and message grouping. A focused presentation seam makes the hub easier to maintain without changing its behavior.

## What Changes

- Separate the chat's time and grouping presentation rules from the transcript panel.
- Preserve rendered labels, accessibility, caching, exports and installed Console behavior; cover the boundary with focused tests.

## Capabilities

### New Capabilities
- `console-chat-presentation-seam`: The chat's existing time and grouping presentation stays consistent across the panel and installed Console.

### Modified Capabilities

## Impact

Console web chat and its tests, and the shipped Console payload if necessary. No API, authentication, chat send, cursor, or visible behavior change.
