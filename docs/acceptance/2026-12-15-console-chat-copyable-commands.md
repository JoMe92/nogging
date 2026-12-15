# Nogging Console chat with copyable commands — screenshot re-acceptance — 2026-12-15

Unsigned review evidence for TASK-CCC-005 (`SPEC-ztppl`), change `console-chat-copyable-commands`.
The screenshots show the Console's own web files and server code at `develop` commit `145c9f6f`
(TASK-CCC-001 to -004 merged), in a headless browser on the delivery host. Every API answer was
synthetic: no real session, transcript, login code, device identifier or network address was read or
shown. A screenshot review cannot accept the real phone path; the Product Owner rows below stay open.

## Run metadata

| Field | Value |
| --- | --- |
| Date | 2026-12-15 |
| Host | delivery host |
| Operator (Lead part) | Nogging-supervised Pi Lead `sf-lead-spec-ztppl-20261215t104248-e68b` |
| Operator (live part) | _Product Owner: fill in_ |
| Code under review | `develop` at `145c9f6f` |
| Browser | Playwright's cached `chromium_headless_shell` build 1148, driven over the DevTools protocol |
| Viewports | Desktop 1366 × 860 CSS px; phone 432 × 900 and 360 × 760 CSS px at device scale 2 with mobile emulation |
| Console language | German (the Console default); times come from the browser locale, here `en-US` |
| Server | `createConsoleServer` with the real `static` route and web assets on a loopback port. A throwaway route answered `/api/v1/*` with synthetic data, and a fixed session check stood in for login |

### Synthetic data

- Session: one Orchestrator, `nogg-orchestrator-example` (Claude), plus example Planner and Lead
  entries for the selector.
- Transcript: 63 messages labelled `[synthetic 1]` to `[synthetic 63]`, alternating owner and agent,
  90 seconds apart. They cycle through six Markdown texts: a numbered list with **bold**, *italic*
  and an inline command; a fenced `sh` block holding one 150-character example command
  (`nogg-example check --synthetic …`) and an inline script call; literal `<b>`, `<img src=x>` and a
  Markdown link to the reserved `example.invalid` domain; a bulleted list. The snapshot holds
  messages 21–60.
- Unread: the desktop run stores a read cursor of 50, so messages 51–60 are unread. On a phone, a
  pane at the bottom marks the newest message read by design. There the reader scrolled up first, and
  then messages 61–63 arrived through the synthetic `/events` answer.
- Send: each run typed `[synthetic] Bitte führe Schritt 2 aus.`, opened the confirmation, went back,
  confirmed once, and the synthetic route answered `queued`. No terminal code was asked for or entered.
- Clipboard: the browser was granted clipboard access for the loopback origin, so the
  `navigator.clipboard` path was used. The selection fallback was not exercised here; its unit tests
  cover it (TASK-CCC-001).

The harness (`serve.mjs`, `shoot.mjs`) and the browser libraries stayed under `/tmp` and are not
part of this commit. No service, device, Tailscale or Console setting was changed.

## Screenshot review `[S]`

The measured values come from the DOM of the rendered page at each size, read right after each
screenshot.

| # | What | Desktop 1366 × 860 | Phone 432 × 900 | Phone 360 × 760 | Evidence |
| --- | --- | --- | --- | --- | --- |
| S1 | Safe Markdown: paragraphs, bold, italic, ordered and unordered lists, inline and fenced code | pass | pass | pass | [desktop-01](2026-12-15-console-chat-copyable-commands/desktop-01-chat-latest.png), [phone432-01](2026-12-15-console-chat-copyable-commands/phone432-01-chat-latest.png), [phone360-01](2026-12-15-console-chat-copyable-commands/phone360-01-chat-latest.png). At all three sizes, the 40 loaded messages render 6 `strong`, 6 `em`, 6 ordered and 7 unordered lists, and 20 inline code spans. |
| S2 | HTML, links and images stay inert | pass | pass | pass | Message 59 shows `<b>HTML</b>`, `<img src=x>` and `[einem Link](https://example.invalid)` as literal text ([desktop-03](2026-12-15-console-chat-copyable-commands/desktop-03-code-scrolled-copied.png)). The transcript holds 0 `img`, 0 `a` and 0 `b` elements at every size. |
| S3 | Copy controls, at least 44 px | partial | partial | partial (360 px: see below) | 20 visible **Kopieren** controls (each fenced block and each command-like inline span) at every size; the smallest side of any control is 44 px on desktop and both phones. **Partial:** the header controls (**Zum Anfang**, `← Sitzungsdetails`) are 24 px high on desktop and 32 px on phones, under the 44 px target. |
| S4 | Copy writes exactly the displayed code | pass | pass | pass | [desktop-03](2026-12-15-console-chat-copyable-commands/desktop-03-code-scrolled-copied.png), [phone432-03](2026-12-15-console-chat-copyable-commands/phone432-03-code-scrolled-copied.png), [phone360-03](2026-12-15-console-chat-copyable-commands/phone360-03-code-scrolled-copied.png): after a tap, the control reads **Kopiert**. The clipboard held exactly the code element's text, with no backtick delimiters. |
| S5 | Long code scrolls sideways, without wrapping, in monospace | pass | pass | pass | All 7 fenced blocks overflow and scroll horizontally at each size (`white-space: pre`, `ui-monospace` stack). On both phones the long block was scrolled 220 px to the side (phone432-03, phone360-03); on desktop the block shows its horizontal scrollbar at the start. |
| S6 | Jump navigation clear of the text | partial | partial | partial (360 px: see below) | **Zum Anfang** sits in the conversation header at every size, with no separate jump row above the pane. The round **↓** latest control (40 × 40 px, `border-radius: 50%`) is hidden at the bottom and shown once the reader is away from it. It stays inside the viewport and overlaps no message text: [desktop-02](2026-12-15-console-chat-copyable-commands/desktop-02-unread-jump.png), [phone432-02](2026-12-15-console-chat-copyable-commands/phone432-02-unread-jump.png), [phone360-02](2026-12-15-console-chat-copyable-commands/phone360-02-unread-jump.png). **Partial:** the round latest control is 40 × 40 px, under the 44 px target, at every size. |
| S7 | Unread messages | pass | pass | pass | desktop-02 shows the `Ungelesene Nachrichten` divider before message 51. phone360-02 shows the divider, `3 ungelesene Nachrichten` and `Neueste Nachricht als gelesen markieren` before message 61. |
| S8 | Calm sender-specific layout | pass | pass | pass | Agent messages span the pane width (1025, 338 and 266 px) with no side border and no background. Owner messages are compact right-aligned bubbles (330, 297 and 234 px wide, flush with the pane's right edge, rounded `24px 24px 8px`, light green). Every message keeps its sender and source time (40 of 40). |
| S9 | In-app send confirmation | pass | pass | pass | [desktop-04](2026-12-15-console-chat-copyable-commands/desktop-04-send-confirmation.png), [phone432-04](2026-12-15-console-chat-copyable-commands/phone432-04-send-confirmation.png), [phone360-04](2026-12-15-console-chat-copyable-commands/phone360-04-send-confirmation.png): `Diese Nachricht senden?`, the target (`An Claude in nogg-orchestrator-example · 39 Bytes`), the exact text, **Jetzt senden** and **Zurück zum Bearbeiten**, both 44 px high. No one-time-code field appears. |
| S10 | Back sends nothing; confirm sends once | pass | pass | pass | After **Zurück zum Bearbeiten**, the composer returned with the draft kept, and the synthetic route logged no send. After **Jetzt senden**, it logged one send for that confirmation, and the page showed `Eingereiht: …` ([desktop-05](2026-12-15-console-chat-copyable-commands/desktop-05-sent.png), [phone432-05](2026-12-15-console-chat-copyable-commands/phone432-05-sent.png), [phone360-05](2026-12-15-console-chat-copyable-commands/phone360-05-sent.png)). |

**360 px findings (S3, S6).** At 360 × 760 the header's status line, **Zum Anfang** and `← Sitzungsdetails` share one row: **Zum Anfang** wraps onto two lines and its text touches the arrow of `← Sitzungsdetails` ([phone360-02](2026-12-15-console-chat-copyable-commands/phone360-02-unread-jump.png)). The 32 px header controls and the 40 px latest control are under 44 px here as well.


## Observations (not defects found against the task)

The partial results for S3 and S6 are recorded in the table above.

- At 360 px, a fenced block next to its **Kopieren** control shows only about 20 characters of code at
  a time (phone360-03). The code scrolls, but the visible slice is short.
- While the confirmation is open on a phone, it takes the lower half of the screen above the phone
  navigation bar (phone360-04). Its two buttons stay visible.

## Delivery-host phone path `[PO]`

The supervised Lead has no phone or enrolled device, and it did not read or change Tailscale Serve,
the Console service or device enrolment. These rows remain unverified.

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| P1 | Prerequisite: the Console is reachable from the phone over the existing Tailscale Serve HTTPS address, and the phone is an enrolled, logged-in device | unverified | Prerequisite available (yes/no): |
| P2 | On the phone, a fenced command shows **Kopieren**. A tap copies only the code, and it pastes correctly into a terminal app | unverified | Result: |
| P3 | On the phone, **Antworten** opens the composer without a terminal code. **Jetzt senden** sends one message after the in-app confirmation, and **Zurück zum Bearbeiten** sends nothing | unverified | Result (no message text, code or device id here): |
| P4 | On the phone, the round latest control appears away from the bottom, covers no text and reaches the latest message | unverified | Result: |

## Outcome

- **Overall:** open
- **Summary:** S3 and S6 are partial at every size (controls under 44 px; at 360 px **Zum Anfang** wraps and touches the arrow). The other scenarios pass at all three sizes. At 1366 px, 432 px and 360 px with synthetic content, the updated chat shows the
  in-app send confirmation, safe Markdown, 44 px copy controls that copy exactly the displayed code,
  sideways-scrolling long code, the round jump control clear of the text, unread messages and the
  calm owner/agent layout. The real phone path waits for the Product Owner.

## Sign-off

This report remains unsigned until the Product Owner reviews the phone path.

Signed-off-by:
