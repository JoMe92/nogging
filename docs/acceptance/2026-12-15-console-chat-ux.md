# Nogging Console chat-first experience — screenshot review — 2026-12-15

Unsigned review evidence for TASK-CCU-007 (`SPEC-vldf6`), change `console-chat-ux`.
The screenshots show the Console's own web files and server code at `develop` commit `1bb64318`,
in a headless browser on the delivery host. Every API answer was synthetic: no real session,
transcript, login code, device identifier or network address was read or shown. A screenshot review
cannot accept the phone path. The Product Owner rows below stay open.

## Run metadata

| Field | Value |
| --- | --- |
| Date | 2026-12-15 |
| Host | delivery host (`raspberrypi`) |
| Operator (Lead part) | Nogging-supervised Pi Lead `sf-lead-spec-vldf6-20261215t024308-e32d` |
| Operator (live part) | _Product Owner: fill in_ |
| Code under review | `develop` at `1bb64318` (TASK-CCU-001, -003, -004, -005, -006, -008 and -009 merged) |
| Browser | Playwright's cached `chrome-headless-shell` build 1255, driven over the DevTools protocol |
| Viewports | Desktop 1366 × 860 CSS px; phone 360 × 760 CSS px at device scale 2 with mobile emulation |
| Console language | German (the Console default); times come from the browser locale, here `en-US` |
| Server | `createConsoleServer` with the real `static` route and web assets on a loopback port. A throwaway route answered `/api/v1/*` with synthetic data, and a fixed session check stood in for login |

### Synthetic data

- Sessions: one Orchestrator (`nogg-orchestrator-example`, Claude), one Planner (`sf-plan-example`,
  Codex) and three Leads (`sf-lead-empty-example`, `sf-lead-error-example`, `sf-lead-slow-example`).
- Transcript: 60 messages, labelled `[synthetic 1]` to `[synthetic 60]`, each with an alternating
  owner or agent sender and a source time 90 seconds after the previous one. The snapshot holds
  messages 21–60. Messages 1–20 sit behind `Ältere Nachrichten laden`.
- Read state: a stored read cursor of 50 in `localStorage`, so messages 51–60 are unread.
- Error: the error Lead's transcript answers `transcript_missing`. Loading: the slow Lead's
  transcript never answers.
- Step-up: the reply flow was opened, but no code was entered and no message was sent.

The harness and browser libraries stayed under `/tmp` and are not part of this commit. No service,
device, Tailscale or Console setting was changed.

## Screenshot review `[S]`

| # | What | Result | Evidence |
| --- | --- | --- | --- |
| S1 | Desktop Chat destination: `#/` opens the newest Orchestrator conversation, and **Chat** is selected in the desktop navigation | pass | [desktop-01](2026-12-15-console-chat-ux/desktop-01-chat-default.png): the route resolved to `#/chat/nogg-orchestrator-example`, and the sidebar marks Chat. |
| S2 | Selected Orchestrator and session switcher | pass | desktop-01 shows the selector (`Orchestrator · Claude · nogg-orchestrator-example`) and the `Angezeigt:` line. [phone-05](2026-12-15-console-chat-ux/phone-05-switcher.png) shows the selector at 360 px. The selector cuts the long name with an ellipsis, and the line below shows the full name. |
| S3 | Sender and time bubbles | pass | [desktop-02](2026-12-15-console-chat-ux/desktop-02-unread-divider.png) and [phone-02](2026-12-15-console-chat-ux/phone-02-unread-divider.png): owner bubbles (`Du`) on the right, agent bubbles (`Claude`) on the left, each with its source time. Long text wraps inside the bubble at 360 px. |
| S4 | First and latest boundaries | pass | desktop-01: the summary card shows `Erste Nachricht` (message 1, from before the loaded page) and `Neueste Nachricht` (message 60), with their senders and times. |
| S5 | Unread divider and unread count | pass (desktop); not in frame (phone) | desktop-02: `10 ungelesene Nachrichten` in the card, and an `Ungelesene Nachrichten` divider between messages 50 and 51. The phone capture opened at the latest messages, so the divider is not in its frame. |
| S6 | Jump controls | pass | desktop-02 shows `Zum Anfang` and `Zur neuesten Nachricht`. [desktop-03](2026-12-15-console-chat-ux/desktop-03-jump-start.png): after `Zum Anfang`, the pane is at message 21 and offers `Ältere Nachrichten laden`. The status line says it stopped at the oldest *loaded* message. In the empty state ([desktop-07](2026-12-15-console-chat-ux/desktop-07-empty.png)), both controls are disabled. |
| S7 | Loading state | pass | [desktop-09](2026-12-15-console-chat-ux/desktop-09-loading.png): `Lade das aufgezeichnete Gespräch …`, with the selector already showing the chosen Lead. No transcript or Reply area is shown. |
| S8 | Empty state | pass | desktop-07: `Keine Nachrichten aufgezeichnet.` for first and latest, and `Keine ungelesenen Nachrichten`. |
| S9 | Error state | pass | [desktop-08](2026-12-15-console-chat-ux/desktop-08-error.png) and [phone-08](2026-12-15-console-chat-ux/phone-08-error.png): `Kein aufgezeichnetes Gespräch` notice. It says the Console starts no session. It shows no transcript, raw error code or path. |
| S10 | Step-up-gated composer | pass | desktop-01 and [phone-01](2026-12-15-console-chat-ux/phone-01-chat-default.png): the Reply dock (`Antworten`) explains that each message needs a fresh confirmation from the enrolled device. [desktop-06](2026-12-15-console-chat-ux/desktop-06-step-up-gate.png) and [phone-06](2026-12-15-console-chat-ux/phone-06-step-up-gate.png): `Antworten` opens `Bestätige, dass du es bist`, with a one-time-code field, `Bestätigen` and `Abbrechen`. No text composer appears before step-up. |
| S11 | Reply area reachable at the edge on a phone | pass | phone-01 and phone-02: the Reply dock stays above the phone navigation bar (`Chat`, `Wartet auf dich`, `Arbeit`, `Mehr`), both at the top of the page and while reading the transcript. |

## Observations (not defects found against the task)

- The time format follows the browser locale (`en-US` here) and the labels follow the Console
  language (German). An owner with a German browser gets German dates.
- On desktop, the summary card, the jump controls and the Reply dock take most of an 860 px-high
  window. The scrollable transcript pane starts below them, so the reader scrolls the page once
  before most bubbles are visible (desktop-01 compared with desktop-02).
- While the step-up form is open on a phone (phone-06), it fills the lower half of the screen and
  covers the phone navigation bar. `Abbrechen` closes the form.
- On the error state (desktop-08), the notice box reaches slightly past the right edge of the page
  content above it.

## Delivery-host phone path `[PO]`

The supervised Lead has no phone or enrolled device. It did not read or change Tailscale Serve, the
Console service or device enrolment. The real phone path was **not reachable from this session**. It
needs Tailscale Serve exposure of the Console, and a phone that is enrolled and logged in. Those rows
remain unverified.

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| P1 | Prerequisite: the Console is reachable from the phone over the existing Tailscale Serve HTTPS address, and the phone is an enrolled, logged-in device | unverified | Prerequisite available (yes/no): |
| P2 | On the phone, `#/` opens Chat with the newest Orchestrator conversation and the Chat tab selected | unverified | Phone/browser and result: |
| P3 | On the phone, switch to a Planner or Lead conversation and back. Bubbles show sender and time; first/latest, unread divider and both jump controls work | unverified | Result: |
| P4 | On the phone, `Antworten` asks for a fresh step-up. After the step-up, one confirmed message reaches the Orchestrator once | unverified | Result (no message text, code or device id here): |
| P5 | With the on-screen keyboard open, the code field and composer stay visible above the keyboard | unverified | Result: |

## Outcome

- **Overall:** open
- **Summary:** All eleven chat-first elements appear as specified at 1366 px and 360 px with
  synthetic content. The phone divider frame and the real phone path over Tailscale Serve wait for
  the Product Owner.

## Sign-off

This report remains unsigned until the Product Owner reviews the phone path.

Signed-off-by:
