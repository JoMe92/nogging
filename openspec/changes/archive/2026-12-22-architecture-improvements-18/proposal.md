# Bound dictation per session, remove the dead step-up, raise the Node floor, and lighten the phone Console

## Why

The eighteenth architecture review follows the Product Owner's standing
order of 2026-12-15. Its inputs are the open follow-ups of the security
reviews of 2026-12-16 (SPEC-15et3, TASK-CVD-001; SPEC-w6k77, TASK-CPY-001),
a scan of the Console chat code changed in v3.38 to v3.41, and what the scan
found beside it. Every finding was checked against develop `d1f328a7`
(v3.41.0) on raspberrypi (Raspberry Pi 5, aarch64, 4 cores, Node 22.23.2,
Python 3.13.5) on 2026-12-17 at a load average of about 0.3.

- **Dictation has no per-session limit** (SPEC-15et3 review). The only
  bound is one dictation at a time per Console
  (`console/server/routes/chat-voice.js:24-25`, `:79-89`). A consent
  request has no bound at all (`:70-76`), and every consent evicts the
  oldest stored nonce once the store is full
  (`console/server/chat-voice.js:209`). The security model states the gap
  as a residual risk (`docs/security-model.md:971-973`).
- **The step-up endpoint has no consumer** (SPEC-15et3 discovery, review
  nit). Sends dropped the step-up in TASK-CCC-004 and dictation in
  TASK-CVD-001, yet `POST /api/v1/planner/chat-send/step-up` still redeems
  a terminal login code and keeps a grant for three minutes
  (`console/server/routes/chat-send.js:85-101`,
  `console/server/chat-send.js:59-137`). No server path checks a grant or
  answers `step_up_required`, but the client still maps that code
  (`console/web/chat-access.js:33-35`, `:72`, `console/web/chat-reply.js:57`)
  and the docs say "every other privileged act keeps its step-up"
  (`docs/console.md:375-376`, `docs/security-model.md:922-925`), while no
  other route redeems a code except the login itself
  (`console/server/auth.js:156`).
- **Node 18 is end of life, and so is Node 20.** Node 18 ended on
  2025-04-30 and Node 20 on 2026-04-30 (nodejs/Release `schedule.json`);
  the oldest maintained LTS line today is 22, maintained until 2027-04-30.
  The project still declares Node 18 in both `package.json` files
  (`package.json:242-244`, `console/package.json:6-8`), the installer
  preflight (`bin/lib/preflight.js:25`), the `nogg console` message
  (`scripts/nogg:8679`), the doctor baseline
  (`scripts/lib/doctor_cli.py:783`), the `main`-only CI job
  (`.github/workflows/nogging-validate.yml:85-87`) and seven documents. The
  bootstrap accepts only the majors 18, 20 and 22
  (`scripts/bootstrap:34`, `:111-113`, `:264-266`), so a host with the
  current LTS 24 or 26 is told to "upgrade" to 22.
- **Every Console update downloads the phone shell twice.** The service
  worker's install list names every script and style both under its plain
  path and under the build prefix (`console/server/offline-shell.js:30-36`),
  but a stamped page loads only the prefixed copies
  (`console/web/index.html:11-141` rewritten by `scopePage`, `:68-71`; every
  import is relative). Measured on the current `console/web`: 271 entries,
  2,932 KiB; the 130 plain copies are 1,437 KiB of it. Releases v3.38 to
  v3.41 shipped in four days.
- **The chat suite sleeps and misses one test.** A first chat read
  answered `busy` waits on the global timer
  (`console/web/views/chat.js:352-356`) instead of the view's injectable
  retry timer (`:35-38`), so its test sleeps 1.1 s
  (`console/test/chat.test.js:2034`), half of the suite's 2.19 s. The
  return to a visible page scrolls a pinned reader to the newest message
  (`console/web/views/chat.js:407`, `console/web/chat.js:713`), which no
  view-level test checks (SPEC-7xo7e discovery). `persist`
  (`console/web/views/chat.js:282-285`) has no caller.

## What Changes

- `[security]` Dictation and cloud consent requests are limited per login
  session and per Console with a sliding window; a limited request is
  refused with `429 too_many_dictations` and a `Retry-After`, runs no
  recognizer and issues no consent. The composer says so in one line.
- `[security]` The step-up endpoint, its in-memory grants and the client's
  step-up state and texts are removed; a request to the old path redeems no
  code and reaches nothing. The docs say plainly that no Console act asks
  for a step-up.
- Node.js 22 becomes the minimum everywhere it is declared or checked; the
  bootstrap accepts 22 and every newer major; the `main` CI job runs the
  oldest pair Node 22 and Python 3.9.
- The service worker of a stamped build caches only what that build's page
  loads, about half the bytes per update.
- The chat view's first-read busy wait uses the view's timer and ends on
  leave; the suite loses its real sleep, gains a view-level test for the
  return to a visible page, and the unused helper goes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `console-chat`: dictation and consent requests are rate limited per
  session; the Console has no step-up endpoint; a first-read busy wait
  ends when the reader leaves.
- `console-mobile-experience`: the offline shell holds only what the
  running build's page loads.
- `installer`: Node.js 22 is the minimum supported runtime.

## Impact

- Code: `console/server/routes/chat-voice.js`,
  `console/server/routes/chat-send.js`, `console/server/chat-send.js`,
  `console/server/offline-shell.js`, `console/web/chat-voice.js`,
  `console/web/chat-access.js`, `console/web/chat-reply.js`,
  `console/web/messages.js`, `console/web/views/chat.js`,
  `bin/lib/preflight.js`, `scripts/bootstrap`, `scripts/nogg` (one
  message), `scripts/lib/doctor_cli.py`, `package.json`,
  `package-lock.json`, `console/package.json`,
  `.github/workflows/nogging-validate.yml`.
- Tests: `console/test/chat-voice.test.js`,
  `console/test/chat-send.test.js`, `console/test/chat.test.js`,
  `console/test/web.test.js`, `console/test/build-refresh.test.js`,
  `scripts/bootstrap-summary.test.sh`,
  `scripts/installer-preflight.test.sh`, `scripts/fixtures/doctor-golden/*`.
- Docs: `docs/security-model.md`, `docs/console.md`,
  `docs/compatibility.md`, `docs/installation.md`, `docs/faq.md`,
  `docs/guide-diagrams.md`, `docs/_layouts/home.html`, `README.md`.
- Breaking for installs on Node 18 or 20: the installer refuses them with
  its upgrade hint; the release notes say so. No API field the Console
  uses, stored format or schema changes; the removed endpoint had no
  caller. Nothing here touches dispatch, loops or session wake (feature
  freeze), installs a speech recognizer, adds a Researcher role or speech
  output, or plans CAX-010, CCU-002, CVS-004, BEN-009 or BEN-011.
