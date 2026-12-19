## Why

The Console's shared Nogging client carries duplicated newline-delimited event parsing alongside process management. A focused shared parser makes the live updates that support the chat hub easier to maintain without changing their behavior.

## What changes

Extract the common event-line parsing into a bounded helper used by both watch and planning streams. Preserve their distinct validation, lifecycle, limits and errors. Ship the helper in the installed payload and cover compatibility with focused tests.

## Non-goals

No chat send, authorization, command allow-list, reader framing or lifecycle changes; no new user-facing behavior and no dispatch, loop or session-wake features.
