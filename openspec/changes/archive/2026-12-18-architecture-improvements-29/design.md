# Design

## Evidence and scope

`scripts/lib/console_api_chat.py` is 560 lines after architecture-improvements-28; it includes display text sanitization and selected-message filtering as well as transcript source verification, snapshot paging and receipt attribution. `console/web/chat.js` is 601 lines and `console/web/messages.js` is a 2,506-line translation catalog. The configured production Bead range is 400–1000 lines; this small cohesive security-sensitive extraction is deliberately below it for reviewability. Earlier changes 19–28 extracted other chat concerns, not display sanitization.

## Decision

Extract the existing display text cut and selected-message sanitization to a dedicated internal module. Retain existing callable seams and constants where used by callers and tests, without a circular import or duplicated logic. Keep source validation, sender classification, receipt handling and pagination in their current owners. Preserve order and bounds: bounded input, redactor then secret scrubber then email replacement, line-ending normalization and hidden-character cleaning, UTF-8 byte limit and cut flag; preserve non-string input, empty or image-only rows and selection-before-redaction. The unread scanner must use the same safe text behavior. No authorization, identity, send, receipt or policy change. This moves security-sensitive redaction shared with unread and receipt-attributed output, so security review is required. Add the module to both installer and npm package manifests.

## Verification

Keep existing tests intact. Cover redaction ordering and invocation on selected rows, email and hidden character removal, CRLF normalization, UTF-8 boundary truncation, non-string and image-only values, and unread parity. Exercise the existing chat API suite and a packed installed chat read to catch missing modules. Verify behavior rather than source layout. Revert the extraction if parity or package loading regresses.
