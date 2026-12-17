# Design

## Evidence and boundary

The 889-line `scripts/lib/console_api_chat.py` has a cohesive sender/paste block at lines 167–278, used by all three runtime adapters. Its `_shown` rule uses the same hidden-character and line-ending cleaning as today; its classifier distinguishes injected text, harness-only tags and ordinary owner text. Claude alone unwraps paste wrappers and handles malformed leading tags. `console/web/chat.js` is 601 lines and consumes the resulting sender; it is not the target of this round. The configured production Bead range is 400–1000 lines; this smaller extraction is intentionally bounded to a single security-sensitive rule.

## Decision

Move the existing sender and paste classification together to a dedicated Python module. Preserve existing reader imports and callable seams used by callers and tests; avoid duplicating the rule or introducing a circular import. Keep exact behavior including hidden and blank-looking characters, machine flags, bounded forward scanning, valid and malformed pasted wrappers, and owner/system/agent attribution. Do not move transcript path validation, source adapters, receipt matching, redaction or chat sending. Include the new module in the shipped installation and package payload.

## Verification and risk

Sender attribution is a trust signal: mistakes could make injected content appear to be from the owner. Preserve existing tests and add direct boundary and adapter regressions, including malformed paste identifiers and adversarial tags. Verify an installed package can import and read chat; security review the resulting change. No authorization or trust policy is changed. Roll back the extraction as one unit if compatibility regresses.
