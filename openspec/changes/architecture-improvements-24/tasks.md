# Tasks

## 1. Console chat image-data boundary

- [ ] TASK-AJD-001 [standard] [security] [~45 loc: bounded security-sensitive extraction kept separate for review] Separate inline-image data removal from transcript reading without behavior changes, preserving existing size limits, callable compatibility and installed payload; see design. Tests: small — Claude and Pi data blocks, Codex data URLs, escaped slashes, short and malformed inputs, large-line limits and unchanged surrounding text; large — packed installation reads an image-bearing chat transcript. Check: `scripts/lib/console_api_chat_test.py`, `scripts/cli.test.sh`, `scripts/package-manifest.test.sh`.
