# Design

## Evidence and scope

`scripts/lib/console_api_chat.py` has 924 lines; its source-time normalization at lines 174–199 is independent of transcript access and sender classification. `console/web/chat.js` has 601 lines and `console/web/messages.js` 2506; this change stays outside the frontend. Architecture improvements 19–22 extracted frontend time, rows, status and server question parsing respectively, not this server normalization.

## Decision

Move the existing source-time normalization to one focused module and keep the existing chat reader entry point compatible. Preserve accepted zoned ISO strings and numeric epoch milliseconds, first-usable-value selection, UTC millisecond output, invalid or unzoned values, bounds and absence behavior exactly. Keep every adapter wired to the same rule. Do not change timestamps' presentation, transcript loading, sender classification, authorization, send, receipts or identifiers. Ship the module in `package.json` and `bin/lib/manifest.js`.

## Risks and verification

A subtle change in timezone, invalid-value or rounding handling could misrepresent a conversation. Exercise normalization and the existing runtime adapters, including missing and malformed inputs, and a packed installation. Preserve existing tests. Roll back the module move and payload entries together; no migration is needed.
