# Copy commands from Console chat

- [ ] TASK-CCC-001 [standard] [security] [~650 loc] Render safe Markdown in Console chat and make runnable code easy to copy.
  Render paragraphs, line breaks, inline code, fenced blocks, bold and italic text, and ordered or unordered lists. Use only text nodes and allow-listed elements; keep HTML-looking content, links and images inert. Show code in distinct monospace elements with horizontal scrolling and no wrapping. Give every fenced block and command-like inline span (shell prefix, executable path, or command word followed by arguments) a one-tap **Kopieren** control. Use `navigator.clipboard` when available; if the page is plain HTTP, the API is absent, or writing fails, select only the code text for manual copying. Show **Kopiert** and copy exactly the displayed code without Markdown delimiters. Keep controls at least 44 px at desktop and phone sizes. Update `docs/console.md`.
  Tests: small (rendered chat shows each supported Markdown element; hostile HTML, links and images stay inert; each code control copies only the displayed code; clipboard and selection-fallback paths; existing send and unread behavior stay unchanged).
  Check: console/test/chat.test.js; scripts/console-chat.test.sh; scripts/docs-site.test.sh.

- [ ] TASK-CCC-002 [standard] [~220 loc: focused layout fix] Keep jump controls clear of the transcript text.
  Remove the separate jump-control row above the message pane. Keep **Zum Anfang** in the compact conversation header. Place **Zur neuesten Nachricht** in a reserved corner as a small round floating button, shown only while the reader is away from the bottom. Keep every bubble unobscured, preserve the current jump and read-cursor behavior, and ensure the button remains reachable on phone and desktop.
  Tests: small (rendered chat has no stray row; the floating control appears only away from the bottom, does not cover a message and reaches the latest message; jumping does not change read state unexpectedly).
  Check: console/test/chat.test.js; scripts/console-chat.test.sh.

- [ ] TASK-CCC-003 [standard] [~240 loc: focused visual fix] Give owner and agent messages a calm, readable chat layout.
  Render agent messages full-width without heavy borders or a side bar. Render owner messages as compact right-aligned bubbles. Keep sender and source time visible in small subdued text, with comfortable spacing and line length on desktop and narrow phones. Preserve message order, text and unread markers.
  Tests: small (rendered chat distinguishes owner and agent messages, keeps sender and time visible, and preserves long-message reading and unread behavior).
  Check: console/test/chat.test.js; scripts/console-chat.test.sh.

- [ ] TASK-CCC-004 [standard] [security] [~260 loc: focused security UI fix] Make step-up code entry distinct from the message composer.
  Make the existing one-time-code field short and clearly labeled for a Console confirmation code or pasted login link. Keep the separate message-composer area visible in the chat dock and visibly locked until the existing step-up succeeds. Verify the page does not present the code field as a place to type a message. Preserve the existing authentication, submit, cancel, confirmation and send outcomes; change presentation only.
  Tests: small (rendered step-up state clearly labels the short code field, keeps the composer in a separate locked area, and preserves existing gated and ready states without changing send requests or outcomes).
  Check: console/test/chat.test.js; scripts/console-chat.test.sh.

- [ ] TASK-CCC-005 [complex] [security] [~150 loc: screenshot re-acceptance, deliberately small] Record screenshot re-acceptance of the updated Console chat.
  Capture synthetic chat data at desktop 1366 × 860 and phone 432 × 900 and 360 × 760. Show safe Markdown formatting, copy controls, unobstructed jump navigation, calm sender-specific message layout, and the distinct step-up code field with the separate locked composer. Exercise long code, unread messages and the open step-up state. Use no real transcript, login code, device identifier or network address. Write an unsigned report under `docs/acceptance/` and leave `Signed-off-by:` blank.
  Tests: medium (local Console and rendered browser at the three viewports; verify code scrolling, 44 px controls, bubble layout, jump-button visibility and distinct step-up presentation using synthetic data).
  Check: scripts/docs-site.test.sh.

## Dependency contract

- TASK-CCC-002 depends on TASK-CCC-001.
- TASK-CCC-003 depends on TASK-CCC-002.
- TASK-CCC-004 depends on TASK-CCC-003.
- TASK-CCC-005 depends on TASK-CCC-001, TASK-CCC-002, TASK-CCC-003 and TASK-CCC-004.
