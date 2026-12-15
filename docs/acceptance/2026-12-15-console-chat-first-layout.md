# Nogging Console full-height Chat surface — screenshot re-acceptance — 2026-12-15

Unsigned review evidence for TASK-CCL-002 (`SPEC-ffez9`), change `console-chat-first-layout`.
The screenshots show the Console's own web files and server code at `develop` commit `6109b9da`
(TASK-CCL-001 merged), in a headless browser on the delivery host. Every API answer was synthetic:
no real session, transcript, login code, device identifier or network address was read or shown.
Several rows **fail**; the Product Owner decides on follow-up work and signs.

## Run metadata

| Field | Value |
| --- | --- |
| Date | 2026-12-15 |
| Host | delivery host |
| Operator (Lead part) | Nogging-supervised Pi Lead `sf-lead-spec-ffez9-20261215t050559-30d0` |
| Code under review | `develop` at `6109b9da` |
| Browser | Playwright's cached `chrome-headless-shell` build 1255, driven over the DevTools protocol |
| Viewports | Desktop 1366 × 860 CSS px; phone 360 × 760 CSS px at device scale 2 with mobile emulation |
| Console language | German (the Console default); times come from the browser locale, here `en-US` |
| Server | `createConsoleServer` with the real `static` route and web assets on a loopback port. A throwaway route answered `/api/v1/*` with synthetic data, and a fixed session check stood in for login |

### Synthetic data

- Sessions: one Orchestrator (`nogg-orchestrator-example`), one Planner and three Leads
  (`sf-lead-empty-example`, `sf-lead-error-example`, `sf-lead-slow-example`).
- Transcript: 60 messages labelled `[synthetic 1]` to `[synthetic 60]`; the snapshot holds 21–60,
  and 1–20 sit behind `Ältere Nachrichten laden`. A stored read cursor of 50 makes 51–60 unread.
- New messages: a harness-only route appended one `[synthetic N]` message, which the Console's
  normal three-second poll then picked up.
- Error: the error Lead answers `transcript_missing`. Loading: the slow Lead never answers.
- Step-up: `Antworten` was opened; no code was entered and no message was sent.

Scroll positions were read from the transcript pane (`.chat-pane`: `scrollTop`, the largest
possible `scrollTop`, and its on-screen height). The harness stayed under `/tmp` and is not part of
this commit. No service, device, Tailscale or Console setting was changed.

## Screenshot re-acceptance `[S]`

| # | What | Result | Evidence |
| --- | --- | --- | --- |
| S1 | Compact switcher/status header | pass | [desktop-01](2026-12-15-console-chat-first-layout/desktop-01-chat-default.png), [phone-01](2026-12-15-console-chat-first-layout/phone-01-chat-default.png): the large first/latest summary card is gone. The header holds the selector, the `Angezeigt:` line, the unread count with `Neueste Nachricht als gelesen markieren`, a status line and the jump controls. |
| S2 | Transcript is the dominant surface | **fail** | Phone at 360 × 760 explicitly checked: transcript does **not** fill the space. Desktop: the pane is 367 px of an 860 px window (starts at y = 374). Phone: the pane is 92–113 px of a 760 px window (starts at y ≈ 450–490), less than the header above it or the Reply dock below it (phone-01). Only one bubble is visible on the phone. |
| S3 | Newest message on open | **fail** (partial) | On open the pane sits about 95 px (desktop) and 130–150 px (phone) short of its end: message 59 is in view, message 60 is not (desktop-01, phone-01). The pane was scrolled to its end before its content finished growing. |
| S4 | Inline unread divider | pass | [desktop-02](2026-12-15-console-chat-first-layout/desktop-02-unread-divider.png): `Ungelesene Nachrichten` sits inside the transcript between messages 50 and 51. |
| S5 | Jump controls | pass (desktop); **fail** (phone `Zur neuesten Nachricht`) | [desktop-03](2026-12-15-console-chat-first-layout/desktop-03-jump-start.png): `Zum Anfang` reaches message 21 and `Ältere Nachrichten laden`; `Zur neuesten Nachricht` then reaches the end of the pane. On the phone, after `Zum Anfang`, `Zur neuesten Nachricht` left the pane at `scrollTop` 36–60 near message 21, while the status line said `Bei der neuesten Nachricht.` ([phone-04](2026-12-15-console-chat-first-layout/phone-04-jump-latest.png)); reproduced in a second run. Headless smooth scrolling may contribute; a real phone should confirm. |
| S6 | Phone: new message follows only when already at the latest message | pass | With the pane at its end, message 61 arrived and the pane stayed at its end (`scrollTop` = maximum, 5330 → 5444); [phone-11](2026-12-15-console-chat-first-layout/phone-11-follow-at-latest.png). |
| S7 | Older-history reading position stays put | pass | With the pane a third of the way down, a new message arrived and `scrollTop` stayed the same (desktop 1327 → 1327, phone 1939 → 1939); [desktop-06](2026-12-15-console-chat-first-layout/desktop-06-new-while-reading-older.png), [phone-06](2026-12-15-console-chat-first-layout/phone-06-new-while-reading-older.png). |
| S8 | Desktop does not auto-follow | pass (as designed) | At the end of the pane on desktop, message 61 arrived and `scrollTop` stayed at 3525 while the maximum grew to 3615 ([desktop-05](2026-12-15-console-chat-first-layout/desktop-05-new-at-latest.png)). The design limits following to a phone. |
| S9 | Docked, step-up-gated composer | pass | desktop-01 and phone-01: the Reply dock below the transcript explains the fresh confirmation; on the phone it sits above the navigation bar. [desktop-07](2026-12-15-console-chat-first-layout/desktop-07-step-up-gate.png), [phone-07](2026-12-15-console-chat-first-layout/phone-07-step-up-gate.png): `Antworten` opens `Bestätige, dass du es bist` with a one-time-code field. No text composer appears before step-up. |
| S10 | Loading state | pass | [desktop-10](2026-12-15-console-chat-first-layout/desktop-10-loading.png): `Lade das aufgezeichnete Gespräch …`, with the chosen Lead in the selector. |
| S11 | Empty state | pass | [desktop-08](2026-12-15-console-chat-first-layout/desktop-08-empty.png): `Keine Nachrichten aufgezeichnet.` inside the transcript; both jump controls disabled. |
| S13 | Phone: dock stays inside the viewport | pass | At 360 × 760 the Reply dock spans y = 574–680, above the navigation bar and inside the 760 px viewport; the page itself does not scroll (document height 760). Same with the empty conversation. phone-01. |
| S14 | Phone: empty conversation | pass (state); **fail** (size) | [phone-08](2026-12-15-console-chat-first-layout/phone-08-empty.png): `Keine Nachrichten aufgezeichnet.` inside the transcript, jump controls disabled. The empty pane is still only 113 px tall (y = 448). |
| S12 | Error state | pass | [desktop-09](2026-12-15-console-chat-first-layout/desktop-09-error.png), [phone-09](2026-12-15-console-chat-first-layout/phone-09-error.png): `Kein aufgezeichnetes Gespräch`, no raw error code or path. |

## Observations

- On the phone the step-up form fills the lower half of the screen and covers the navigation bar
  (phone-07), as in the earlier review; `Abbrechen` closes it.
- The phone header wraps `Angezeigt:` onto two lines and puts the mark-read link, the status line
  and the jump controls on their own lines; together they take about 450 px before the transcript.

## Delivery-host phone path `[PO]`

The supervised Lead has no phone or enrolled device and did not read or change Tailscale Serve, the
Console service or device enrolment.

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| P1 | On an enrolled phone over the existing Tailscale Serve address, the transcript fills the space between the compact header and the Reply dock and opens at the newest message | unverified | Result: |
| P2 | On the phone, `Zur neuesten Nachricht` after `Zum Anfang` reaches the newest message | unverified | Result: |

## Outcome

- **Overall:** fail
- **Summary:** The header is compact, the divider is inline, follow and reading-position behaviour
  match the design, and the composer stays docked and gated. The transcript is not the dominant
  surface (especially on a phone, about 100 px of 760), opening stops short of the newest message,
  and the phone `Zur neuesten Nachricht` jump did not reach the end in this run. These wait for a
  follow-up decision.

## Sign-off

This report remains unsigned until the Product Owner reviews it.

Signed-off-by:
