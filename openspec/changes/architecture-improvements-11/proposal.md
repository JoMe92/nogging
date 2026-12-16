# Make the phone chat hub tell the truth and cost less: notifications count the waiting list, an idle Chat reads less, dismissals and comments hold, and the plan read stays bounded

## Why

The eleventh architecture review looked at the Console as the phone chat
hub that v3.30.0 shipped: the chat with the orchestrator, the
"Wartet auf dich" list, notifications, the diff review and the first-run
guide, and at the Console's cost on the delivery host. It also verified the
open discoveries of the console-agentic-ux and tenth-round security reviews
(SPEC-ncitn, SPEC-95wiz, SPEC-kspti, SPEC-hsd78, SPEC-84vgo, SPEC-6cr8m,
SPEC-15roo). Measurements were taken on raspberrypi (4 cores, 16 GB,
Python 3.13.5) on 2026-12-16, on develop `4152c324`, in the main checkout,
with the load average named for each. Each finding is backed by a
reproduction or cited code:

- **A notification counts something else than the list it opens.** The
  push text and its trigger use the raw attention items
  (`console/server/notifications/notifier.js:22-26`, `:63-65`,
  `console/server/routes/notifications.js:112-116`), while the list and the
  phone count use the collapsed waiting rows after the owner's dismissals
  (`console/web/waiting-model.js:99-150`, `console/web/waiting-dismiss.js:180-187`).
  On the live attention read the notification would say
  "Wartet auf dich: 86" while the list shows 22 rows (72 decision and 14
  review items, 8 rows that ask the owner to act). A raw item the list
  omits, such as a stale stopped-session signal, also triggers a push.
- **An open Chat page costs about 42 % of one core.** The Chat view polls
  every 3 s (`console/web/views/chat.js:22`, `:238`) and every poll starts
  one `nogg api chat` (`console/server/routes/chat.js:52-56`). An empty
  poll at the newest cursor took 1.25 s of CPU (three runs, load 0.2), so a
  visible Chat page spends about 25 s of CPU per minute while nothing
  happens. Two devices double it.
- **A dismissal that failed to save stays hidden.** The waiting list hides
  a row before the host answers (`console/web/waiting-dismiss.js:79-94`);
  when the save fails and the read-back fails too, the optimistic state
  stays (`:105-121`). Reproduced: a 500 on the save and a 503 on the
  read-back leave the row hidden on this device only, until a later read
  brings it back. The host accepts any parseable return time, past or
  centuries ahead (`console/server/planner/waiting.js:45-51`), and drops the
  oldest entries before expired deferrals (`:80`) (SPEC-ncitn).
- **A pasted comment can block the reject it was meant for.** A diff
  comment keeps hidden characters (`console/web/diff-comments.js:63-72`);
  quoted into the reject note, a zero-width space or a line separator makes
  the browser and the server refuse the note
  (`console/web/ticket-review.js:64-65`, `console/server/actions.js:89`,
  `:231`), and the owner cannot see what to remove. Without a plan commit
  the comments panel is silently absent (`console/web/views/changes.js:123-124`)
  (SPEC-84vgo).
- **An unverified send throws the text away.** When a send cannot be
  confirmed, the composer is cleared (`console/web/chat-reply.js:197-202`)
  while the result tells the owner to read the transcript before writing
  again, so a phone owner retypes up to 4 KiB. The first-run guide still
  sends the owner to "Prüfungen" (`console/web/messages.js:2136`), a
  section the waiting list absorbed.
- **The plan read holds a whole file before it cuts.** `nogg api plan`
  reads each Git object to the end and then keeps its bound
  (`scripts/nogg:8828-8851`). Reproduced with a 190 MB `design.md` on
  `develop`: the whole read peaked at 393 MB resident, a read that stops at
  the bound at 11 MB (SPEC-95wiz).

## What Changes

- The notification text and its trigger use the waiting rows: the count
  is the owner's visible rows, and only a new waiting row notifies.
- The Chat page reads at its fast pace only while the conversation moves,
  slows down when it is quiet, reads at once after a send or a return to
  the page, and two browsers reading the same point share one read.
- The waiting list shows a row again when its dismissal could not be
  saved; the host refuses a return time in the past or more than seven
  days ahead and drops expired deferrals before older entries; a
  notification tap reaches the list also from an uncontrolled window.
- Diff comments lose hidden characters when they are saved and quoted, and
  the changes page says when and why comments are unavailable.
- An unverified send offers its text back to the composer, and the guide
  names and opens the pages the phone bar shows.
- The plan read stops reading a Git object at its bound.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `console-chat`: an idle Chat reads less, and an unverified send keeps
  its text.
- `console-mobile-experience`: a waiting-list dismissal never hides a row
  it could not store, and its return time is bounded.
- `console-notifications`: a notification counts and announces waiting
  rows. This capability is added by `console-agentic-ux`; the delta only
  adds requirements, so either change can be archived first.
- `console-owner-journey`: diff comments reach the reject note clean, the
  guide names the phone bar's pages, and the plan read is bounded while it
  reads. Also added by `console-agentic-ux`; the delta only adds
  requirements.

## Impact

`console/server/notifications/notifier.js`,
`console/server/routes/notifications.js`, `console/web/waiting-model.js`
(imported by the server, as it imports `console/web/hidden-chars.js`);
`console/web/views/chat.js`, `console/server/routes/chat.js`;
`console/web/waiting-dismiss.js`, `console/server/planner/waiting.js`,
`console/web/sw.js`; `console/web/diff-comments.js`,
`console/web/views/changes.js`; `console/web/chat-reply.js`,
`console/web/onboarding.js`, `console/web/messages.js`; `scripts/nogg`
(`nogg api plan`). Docs: `docs/console.md`, `docs/console-api.md`.

No `nogg api` document shape, exit code or Console route changes. The
notification payload stays empty and its text stays a German count. Under
the feature freeze nothing here is a dispatch, loop, session-wake or
Antigravity feature. The operator CLI speedup of SPEC-15roo is not
executable without cross-process code loading in this round; it stays a
proposal in the design.
