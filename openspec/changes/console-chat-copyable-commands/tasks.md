# Copy commands from Console chat

- [ ] TASK-CCC-004 [complex] [security] [~700 loc] Send a chat message from an enrolled phone after in-app confirmation.
  Let an owner with a valid Console login on an enrolled device compose and send to the existing eligible, ready chat targets. Require a clear in-app confirmation for every message, and send nothing when it is cancelled. Remove only the per-message terminal-code step-up requirement for chat sends; keep step-up for other privileged actions. Preserve login expiry, device revocation, CSRF and same-origin checks, the message-size limit, target eligibility and readiness, idempotency, and the audit trail without message text. Pass message text through standard input only, never command-line arguments, environment variables, files or logs. Do not retry unverified delivery. Update `docs/console.md` and `docs/security-model.md`.
  Tests: medium (rendered Console UI on a temporary session: a valid enrolled-device login reaches an in-app confirmation and sends once; cancel sends nothing; expired login, revoked device, invalid origin or CSRF, oversized text and ineligible targets refuse; retry does not duplicate a send; audit output contains no message text; other privileged actions still request step-up).
  Check: console/test/chat.test.js; scripts/console-chat.test.sh; scripts/docs-site.test.sh.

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

- [ ] TASK-CCC-005 [complex] [security] [~150 loc: screenshot re-acceptance, deliberately small] Record screenshot re-acceptance of the updated Console chat.
  Capture synthetic chat data at desktop 1366 × 860 and phone 432 × 900 and 360 × 760. Show the in-app send confirmation, safe Markdown formatting, copy controls, unobstructed jump navigation and calm sender-specific message layout. Exercise long code and unread messages. Use no real transcript, login code, device identifier or network address. Write an unsigned report under `docs/acceptance/` and leave `Signed-off-by:` blank.
  Tests: medium (local Console and rendered browser at the three viewports; verify in-app confirmation, code scrolling, 44 px controls, bubble layout and jump-button visibility using synthetic data).
  Check: scripts/docs-site.test.sh.

## Dependency contract

- TASK-CCC-001 depends on TASK-CCC-004.
- TASK-CCC-002 depends on TASK-CCC-001.
- TASK-CCC-003 depends on TASK-CCC-002.
- TASK-CCC-005 depends on TASK-CCC-001, TASK-CCC-002, TASK-CCC-003 and TASK-CCC-004.
