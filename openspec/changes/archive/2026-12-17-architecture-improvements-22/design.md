# Design

## Evidence and scope

`scripts/lib/console_api_chat.py` is 993 lines; its question formatting, validation and pairing occupy approximately lines 348–437, while transcript reading, cursor paging and runtime adaptation remain elsewhere. The module's question answer path uses shared text extraction and visible-text filtering; these must continue to have one implementation and must not form an import cycle. `console/web/chat-history.js` and `console/web/chat-status.js` already handle client-side presentation; this change does not repeat those extractions. Earlier architecture improvements 16 and 17 changed chat classification and read performance, not this separation.

## Decision

Move the cohesive question and answer formatting, validation and pairing logic into a dedicated Python module. Supply any shared extraction and visibility operations explicitly or place existing shared helpers behind an acyclic boundary, without duplicating their rules. Preserve existing module entry points used by callers and tests, including private seams already exercised, and retain the adapter's sender checks and the bounded lookback in the existing transcript reader. Ship the new module via both `package.json` and `bin/lib/manifest.js`. Do not change request and response fields, identifier checks, limits, lookback, pagination, sanitization, redaction or machine-message filtering.

## Risks and verification

A mismatched or duplicate answer must never be shown as an owner answer, and identifiers must not leak into output. Preserve existing tests and cover invalid identifiers, unmatched and repeated answers, bounded earlier-page pairing, hidden metadata, and normal rendering through the existing chat API. Verify the packed installation loads the extracted module. Security review is required before merge. Roll back the module move and its manifest entries together; no data migration is needed.
