# Copy commands from Console chat

- [ ] TASK-CCC-001 [standard] [~190 loc: focused UI capability, deliberately below the configured production-line minimum] Copy an explicitly fenced shell command from a Console conversation without running it.
  Recognize closed `bash`, `sh` and `shell` blocks in transcript messages, show each as selectable inert text with its own accessible Copy command action, and announce clipboard success or failure while leaving the text visible. Preserve line breaks and spacing, exclude fence markers, and apply the existing unsafe-control sanitization to the displayed and copied content. Keep unmatched or other-language fences and all surrounding transcript text inert and unchanged. Update `docs/console.md` to explain the manual copy behavior and that Chat never runs copied commands.
  Tests: small (recognition of supported and unsupported fences; inert rendering of HTML-looking text; exact per-block copy content with preserved spacing; multiple blocks keep separate controls; clipboard refusal leaves text selectable and reports failure; keyboard-accessible labels and status).
  Check: console/test/chat.test.js; scripts/console-chat.test.sh; scripts/docs-site.test.sh.

## Dependency contract

TASK-CCC-001 has no prerequisites.
