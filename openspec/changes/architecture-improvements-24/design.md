# Design

## Evidence and scope

`scripts/lib/console_api_chat.py` has 897 lines; its inline-image data patterns and `strip_image_data` are a self-contained byte transformation used when parsing large transcript lines. `console/web/chat.js` has 601 lines and `console/web/messages.js` 2506; this change stays server-side. Improvements 19–23 addressed different chat responsibilities. The original chat reader discovery SPEC-bgz9 stresses bounded processing and installed payload coverage.

## Decision

Move only the existing byte-level image-data stripping patterns and transformation into a focused Python module; retain the reader's existing callable seam. Preserve the exact patterns, substitution results, linear scanning properties, line size limits, image counts and treatment of malformed or non-image data. Keep selection, redaction, sender attribution, source verification and receipt matching untouched. Add the module to both `package.json` and `bin/lib/manifest.js`.

## Risks and verification

A changed pattern or boundary could leak inline data, discard message text or make processing unbounded. Exercise Claude and Pi data blocks, Codex data URLs, escaped slashes, short and malformed inputs, large lines and existing reader limits, and check a packed installation. Preserve existing tests. Roll back the extraction and manifest entries together; no migration is needed. Security review is required before merge.
