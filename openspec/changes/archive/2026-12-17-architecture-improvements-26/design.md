# Design

## Evidence

The 780-line `scripts/lib/console_api_chat.py` has a cohesive line processing and deduplication block at lines 326–382. It decodes bounded JSON lines, handles incomplete or invalid data, invokes the existing image stripping and question pairing rules, and uses byte cursors to suppress repeated queued rows without crossing read boundaries incorrectly. `console/web/messages.js` is 2,506 lines but is a translation catalog, not the target. The configured production Bead range is 400–1000 lines; this smaller extraction is deliberately limited to one security-sensitive transcript boundary.

## Decision

Move the existing line processing and queued-row deduplication into one module with explicit dependencies, retaining the reader's existing callable seams and constants where needed. Keep byte offsets, image and line limits, malformed UTF-8/JSON handling, partial-line behavior, sender-aware queued matches, question pairing and boundary semantics exactly as before. Avoid circular imports and avoid duplicating the rules. Ship the module in the installer and package payload. Do not move or revise the existing image, sender, time or question modules, nor path and receipt handling.

## Verification and risk

Keep existing tests and add direct boundary regressions for invalid and partial lines, image-sized records, cursor offsets, queued repeats with matching and different senders, and page boundaries; confirm the installed chat reader works. Cursor or sender mistakes could misrepresent messages, so require security review before merge. Revert the extraction together if compatibility regresses.
