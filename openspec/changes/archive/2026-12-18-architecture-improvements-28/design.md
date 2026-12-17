# Design

## Evidence and scope

`scripts/lib/console_api_chat.py` is 605 lines after architecture-improvements-27. Its final unread section combines selection, lifecycle ordering and a bounded backwards scan in roughly 80 lines, alongside the full chat snapshot reader. `console/web/chat.js` is 601 lines; `console/web/messages.js` is 2,506 lines but is a translation catalog, not the target. The configured Bead production range is 400–1000 lines; this single cohesive security-sensitive boundary is deliberately smaller.

## Decision

Move unread conversation selection and backwards scanning to a dedicated internal module, with dependencies on transcript opening, source verification, line parsing and safe text explicitly provided without a circular import or duplicated implementation. Preserve the existing reader's callable seams and defaults where callers or tests use them. Keep transcript identity validation, safe descriptor handling, redaction, receipt handling, full snapshot and pagination in their existing owners. Preserve selection order, lifecycle handling, limits, cursor and identity values, bounded reads, incomplete and oversized lines, unavailable sources and per-conversation unknown results exactly. No chat send, authorization or security policy changes. This touches identifiers and needs security review before merge. Ship the module in installer and package manifests.

## Verification

Keep existing tests intact. At the unread boundary cover selection and ended ordering, valid and invalid identities, no message and newest visible message, read budget and partial or oversized lines, failures isolated to one conversation, and redaction. Exercise existing chat API tests and verify the installed package can import and execute the unread path. Test behavior, not source layout. Revert the extraction if parity or package loading regresses.
