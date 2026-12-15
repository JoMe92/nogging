# Copy commands from Console chat

- [ ] TASK-CCC-001 [standard] [security] [~280 loc: focused UI capability, deliberately below the configured production-line minimum] Format chat code and let the owner copy runnable commands on desktop and phone.
  Render Markdown inline code and fenced blocks as distinct monospace, horizontally scrollable code that never wraps. Add a one-tap **Kopieren** control to every fenced block and command-like inline span (a shell prefix or executable path, or a command word followed by arguments). Copy exactly the displayed code text, excluding Markdown delimiters. Use the clipboard API when available; on plain HTTP, API absence or write failure, select only that code element's text for manual copy and show **Kopiert**. Build every part from text nodes; keep hostile HTML and Markdown links inert. Keep copy controls at least 44 px at desktop and 360 × 760 phone sizes. Update `docs/console.md`. Do not change sending, step-up, authentication, the existing unread cursor, session authority, dispatch, loops or session wake.
  Tests: small (rendered chat shows inline and fenced code distinctly; each command control copies only its displayed text; clipboard and selection-fallback paths; hostile HTML and links remain inert; send flow and unread cursor stay unchanged); medium (rendered browser at desktop and 360 × 760: horizontal scrolling without wrapping, 44 px targets, and a short screenshot acceptance of the phone layout).
  Check: console/test/chat.test.js; scripts/console-chat.test.sh; scripts/docs-site.test.sh.

## Dependency contract

TASK-CCC-001 has no prerequisites.
