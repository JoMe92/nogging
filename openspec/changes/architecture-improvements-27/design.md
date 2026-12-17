# Design

## Evidence and scope

`scripts/lib/console_api_chat.py` is 734 lines after the line-processing extraction in architecture-improvements-26. Its runtime row adapters and their text/image helpers occupy roughly lines 124–150 and 173–291, interspersed with sanitization and compatibility exports. `console/web/chat.js` is 601 lines and `console/web/messages.js` is 2,506 lines but is a translation catalog; `console/web/chat-rows.js` already owns row presentation. The configured Bead production range is 400–1000 lines; a small, isolated adapter move is safer to review than combining unrelated boundaries.

## Decision

Move the Claude, Codex and Pi transcript row interpretation and its private content/image helpers into a dedicated module. Preserve the existing reader's importable adapter seams and constants where used; avoid cycles and duplicate implementations. Keep existing sender, paste, question, time, image-stripping and line-processing modules as the owners of those rules. Do not move transcript path selection, file I/O, sanitization, paging, receipt matching or chat sending. Include the new module in installer and package manifests.

All observable output and refusal behavior must remain unchanged, including malformed rows, image counts and caps, timestamps, queued prompts, runtime errors, metadata, questions and answers, and sender classification. In particular, owner/input/system classification and question identifiers must not change; receipt-based sender adjustment remains in the reader. Security review is required before merge.

## Verification

Keep existing tests intact. Add small behavioral tests at the adapter boundary for each runtime, malformed input, queued/paste and metadata classification, image-only and capped images, timestamps, questions/answers and runtime notices. Exercise the reader with receipt matching and cursor handling through existing relevant tests. A packed-install chat-read check must prove the new module ships and imports. Tests check outputs, not source layout. Revert the extraction together if parity or package loading regresses.
