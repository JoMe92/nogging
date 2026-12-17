# Tasks

## 1. Console chat sender boundary

- [ ] TASK-AJE-001 [standard] [security] [~120 loc: bounded security-sensitive refactor] Isolate the existing chat sender and paste-wrapper classification from the transcript reader, preserving all caller seams, attribution, installed payload and behavior; see design. Tests: small (machine flags, injected and harness-only text, visible and hidden characters, valid and malformed paste identifiers, unmatched and nested wrappers, Claude/Codex/Pi attribution, long adversarial tags); large (packed install reads a chat transcript with sender classification). Check: `scripts/lib/console_api_chat_test.py`, `scripts/cli.test.sh`, `scripts/package-manifest.test.sh`.
