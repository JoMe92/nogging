# Design: architecture-improvements-18

## Context

Round eighteen of the Product Owner's standing order (2026-12-15): with no
startable work, review the architecture and plan improvements in speed,
security, UX/UI and maintainability. Inputs: (a) the open follow-ups of the
2026-12-16 security reviews of SPEC-15et3 (TASK-CVD-001, PR #977) and
SPEC-w6k77 (TASK-CPY-001, PR #964), plus the Product Owner's request to
raise the Console's Node floor; (b) a scan of the Console chat code changed
in v3.38 to v3.41 (`console/web/chat*.js`, `console/web/views/chat.*`,
`console/web/sw.js`, `console/server/offline-shell.js`,
`console/server/build-info.js`, `console/server/routes/chat-*.js`); (c)
what the scan found beside it. Every finding was verified against develop
`d1f328a7` (v3.41.0) on raspberrypi (Raspberry Pi 5, aarch64, 4 cores,
Node 22.23.2, Python 3.13.5) on 2026-12-17 at a load average of about 0.3.
A size or time below is a host measurement for the Bead note, never a CI
timing assertion.

The review notes of SPEC-w6k77 are settled: its minor findings were fixed
in `4e061447`, which is in develop, and its header recipient label was
done in TASK-CPY-003. Its discovery that console-chat-ux-2's design
Decision 1 still describes the removed confirm row is a wording fix to
that change's design, not executable work; it is listed under Seen.

## Evidence

### Evidence 1: dictation is bounded only by single flight

`console/server/routes/chat-voice.js` keeps one `busyDeps` flag per Console
(`:24-25`) and refuses a second concurrent dictation with `429 voice_busy`
(`:79-82`). Nothing counts requests over time: an owner session, or
anything holding its cookies and CSRF token, can post one utterance right
after another, each up to 30 s and 960 KB, and each runs the configured
recognizer or, with cloud enabled and a consent, one provider call. A
consent request (`:70-76`) has no bound at all; the nonce store keeps at
most `CONSENT_MAX` entries and evicts the oldest on overflow
(`console/server/chat-voice.js:209`), so a burst of consents can evict a
nonce another tab just obtained. `docs/security-model.md:971-973` records
the gap as residual risk. The Console already has a sliding-window limiter
used for login, enrolment, pairing and step-up failures
(`console/server/login-codes.js:165-195`,
`console/server/routes/planner.js:56-60`).

### Evidence 2: the step-up endpoint is dead and the docs overstate it

`POST /api/v1/planner/chat-send/step-up`
(`console/server/routes/chat-send.js:85-101`) redeems a terminal login
code (`redeemLoginCode`, `:94`) and stores a three-minute grant
(`console/server/chat-send.js:59-137`). No server path checks or takes a
grant: sends dropped it in TASK-CCC-004 (`chat-send.js` header `:10-12`)
and dictation in TASK-CVD-001 (`console/server/routes/chat-voice.js:8-11`). No server path answers `step_up_required`
(`grep -rn step_up_required console/server` finds nothing), yet the client
maps it to a "Confirm it is you" state and text
(`console/web/chat-access.js:33-35`, `:72`; `console/web/chat-reply.js:57`;
`console/web/messages.js:79`, `:89`, `:1315`, `:1325`). The only other code
redemption is the login (`console/server/auth.js:156`), so "every other
privileged act keeps its step-up" (`docs/console.md:375-376`,
`docs/security-model.md:922-925`) is not true of the code. The endpoint is
not exploitable (its grant authorises nothing) but it is reachable surface:
it spends a login code that was minted for a login.

### Evidence 3: the Node floor is two end-of-life lines old

nodejs/Release `schedule.json` (read 2026-12-17): 18 ended 2025-04-30,
20 ended 2026-04-30, 22 is in maintenance until 2027-04-30, 24 until
2028-04-30, 26 is the active LTS. Places that declare or check 18:
`package.json:242-244` and `package-lock.json:17-19` (engines),
`console/package.json:6-8`, `bin/lib/preflight.js:25` (installer refusal),
`scripts/nogg:8679` (`nogg console` message),
`scripts/lib/doctor_cli.py:783` and the three doctor golden files under
`scripts/fixtures/doctor-golden/` (the baseline NOTE),
`.github/workflows/nogging-validate.yml:85-87` (the `main`-only oldest
pair), `docs/compatibility.md:13`, `:24`, `:65-66`,
`docs/installation.md:386`, `:406`, `docs/console.md:4`, `:32`,
`docs/faq.md:50`, `docs/guide-diagrams.md:27`,
`docs/_layouts/home.html:44` and `README.md:8`, `:73`. The bootstrap
treats a Node as current only if its major is one of `18 20 22`
(`scripts/bootstrap:34`, `:111-113`, `:264-266`), so Node 24 or 26 is
reported as "upgrade → 22" and, without `--dry-run`, replaced through nvm
as the default. Pull-request CI runs Node 22
(`.github/workflows/nogging-validate.yml:22-24`), which becomes the floor.
Pi already needs 22.19 (`scripts/nogg:6220`).

### Evidence 4: the offline shell lists every script and style twice

`shellList` (`console/server/offline-shell.js:30-36`) returns `/`, every
shell file under its plain path, and, when the build has an id, every
script and style again under `/b/<id>/`. `stampBuild` always gives the
served page an id (`console/server/build-info.js:37-48`) and `scopePage`
points every `<script type="module">` and stylesheet at the prefix
(`console/server/offline-shell.js:68-71`). Every module import under
`console/web` is relative (checked: no import names an absolute path), so
the page never asks for a plain-path script or style; the worker's offline
page fallback is the stamped `/index.html` (`console/web/sw.js:28`).
Measured with `loadAssets` + `stampBuild` + `shellList` on the current
tree: 271 entries, 2,932 KiB; 130 plain script and style entries,
1,437 KiB; without them 141 entries, 1,494 KiB. `cache.addAll` fetches the
whole list on every new build (`console/web/sw.js:11-13`).

### Evidence 5: a real sleep and a gap in the chat view tests

`node --test console/test/chat.test.js`: 125 tests, 2,189 ms; the slowest,
"TASK-AIG-001: Retry clears the failed read card, failures show one card,
busy waits quietly", takes 1,103 ms because it waits
`setTimeout(resolve, 1100)` (`console/test/chat.test.js:2034`) for the
view's busy wait, which uses the global `setTimeout`
(`console/web/views/chat.js:354`) rather than `chatRetryTimer`
(`:35-38`), the timer the view's other retries use and tests replace. That
wait is also not cancelled on leave; `closed` only stops the re-read after
it (`:355`). The view calls `panel.foreground()` when the page becomes
visible (`:407`), which keeps a pinned reader at the newest message
(`console/web/chat.js:713`); the view tests drive `visibilitychange` only
to count polls (`console/test/chat.test.js:276-320`, `:1904`), never to
check the scroll position (SPEC-7xo7e discovery). `persist`
(`console/web/views/chat.js:282-285`) has no caller; the panel writes the
cursor through `onRead` (`:380`).

### Evidence 6: the scroll pass, measured but not acted on

With the fake DOM of `console/test/helpers/fake-dom.js` and a position
stub, one scroll event of the chat panel reads 197 element positions at
100 messages and 1,997 at 1,000 (`markSeen` and `unreadBelow`,
`console/web/chat.js:298-341`). Round seventeen deferred this until a phone
measurement exists (its Proposal 3); a count on the host does not say what
it costs on the phone, so it stays a proposal (Proposal 1).

## Goals and non-goals

Goals: close the two security follow-ups with tests that fail today; leave
no end-of-life Node in any declaration, check or document; halve what a
phone downloads per Console update; take the real sleep out of the chat
suite and add the missing view test.

Non-goals: limiting chat sends (Proposal 2); changing the send, login,
enrolment or pairing checks; installing or selecting a speech recognizer
(awaits a Product Owner decision); speech output; a Researcher role;
dispatch, loops or session wake (feature freeze); the Product Owner's own
items CAX-010, CCU-002, CVS-004, BEN-009 and BEN-011; moving the
bootstrap's install pin from 22 to a newer line (Proposal 3).

## Decisions

### 1. A sliding-window limit per login session and per Console

Reuse the existing failure limiter as a request counter: every dictation
and every consent request that has passed the CSRF, Origin and enrolled
device checks counts once, accepted or later refused. Two limiters per
Console, one for dictation and one for consent, each keyed by the hashed
login session (the same hash the send audit uses) with a Console-wide total
beside it: at most 10 requests per session and 30 per Console in any 60 s.
A request over either bound is refused with `429 too_many_dictations`, a
whole-second `Retry-After` header and a message naming the wait; it zeroes
the audio it carried and runs no recognizer and issues no consent. The
status read stays unlimited. Counting before the single-flight check means
a burst of `voice_busy` refusals also spends the budget, so a client cannot
retry in a tight loop. Ten a minute is above any spoken pace (one utterance
is up to 30 s) and low enough that a stolen session cannot keep a cloud
provider busy. The composer shows the refusal as its own short failure line,
not as "Recognition failed". Alternatives: per device (a device can hold
several sessions; the review asked for per session), or a cap only on
cloud requests (the local recognizer also costs CPU on a 4-core host).

### 2. Remove the step-up rather than document it

Nothing consumes a grant, and keeping the endpoint keeps a path that
spends a login code for no effect. Remove the route branch, the grant
store, its limiter, the `chat-step-up` audit act, the client's `step-up`
access state and `step_up_required` mapping and the three step-up texts in
both languages. The path pattern then treats `step-up` like any other send
target name: a POST there with a `{code}` body is refused as a bad send body
(400) before anything reaches `nogg`, and the code stays redeemable for a
login. Tests that only pin the removed grant store go (they need a
`Test-Integrity:` trailer and a discovery note); tests that assert "no
step-up is asked" stay. The docs then say that no Console act asks for a
step-up and that a login code is spent only by a login. If a future act
needs a fresh-presence check, it is planned with its own consumer.

### 3. Node 22 is the floor; newer majors are accepted

Raise every declaration and check named in Evidence 3 to 22, and make the
bootstrap accept any major at or above 22 instead of a fixed list, keeping
its install pin at 22, the line CI runs. The `main`-only CI job becomes the
oldest pair Node 22 with Python 3.9; the pull-request job stays on 22, so
both test the floor. The compatibility table reads "22 and newer LTS
lines; minimum 22.0.0". This is a breaking change for an install on 18 or
20; the installer already refuses a too-old Node with an upgrade hint, and
the next release notes call it out. `scripts/nogg` changes one message, so
the Bead goes to a Claude or Codex Lead (a Pi Lead cannot run tests after
changing `scripts/nogg`).

### 4. The offline shell lists only what a stamped page loads

When the asset map has a build id, `shellList` returns `/`, the shell
files that are not scripts or styles, and the scripts and styles under the
build prefix; the plain-path scripts and styles are listed only for a map
without an id, as today. The worker's fetch rule is unchanged: a request
not on the list goes to the network. A tab still showing a page from a
build before v3.41 (plain paths) that goes offline after the new worker
activated loses its scripts offline; it reloads on reconnect, as every
offline page does today.

### 5. The busy wait uses the view's timer and ends on leave

The first read's busy wait is scheduled through `chatRetryTimer` and its
handle is cleared when the reader leaves, so a test advances it without
sleeping and a left view schedules nothing. The view test of the return to
a visible page checks that a pinned reader is at the newest message
afterwards and that a reader who scrolled up stays where they were. The
unused helper is removed.

## Proposals (not executable in this round)

1. **Scroll work on the phone.** A scroll event reads two positions per
   shown message (Evidence 6). Reading only the messages near the view
   would make it independent of history length; whether it is worth the
   change needs a frame-time measurement on the Product Owner's phone
   (remote debugging over the tailnet), which a planner cannot take.
2. **A send rate limit.** `POST /api/v1/planner/chat-send/<session>` has no
   per-session bound either; each send starts one `nogg ticket chat-send`
   process. A send is the owner's instruction to an agent and the Product
   Owner decided on one-tap sending (2026-12-16), so a limit such as 30 a
   minute is a Product Owner decision, not a review fix.
3. **The next Node step.** Node 22 leaves maintenance on 2027-04-30. Before
   then the bootstrap pin should move to 24 and CI should add a leg on the
   newest LTS (26) beside the floor; that is a CI cost decision.
4. **One JSON read helper for Console views** (carried from round
   seventeen). `views/chat.js`, `views/session.js` and `ticket-read.js`
   each wrap `fetch` with their own 401, timeout and error rules.
5. **Unread cursors kept forever.** The phone keeps one
   `nogging-console-chat:v1:…` key per conversation ever opened
   (`console/web/chat.js:73-90`) and never removes one. Small per key; a
   bound (for example the newest 200) needs a decision on how long an
   unread position should survive.
6. **The rendered chat layout in CI.** `scripts/console-chat.test.sh` renders
   the phone layouts only where a runnable Chromium exists; this host has
   none (SPEC-g593q discovery). Whether the GitHub runner's Chrome runs it
   could not be checked from here (the CI log was not readable); confirm on
   the next pull request's log before planning anything.

## Seen, not acted on

- console-chat-ux-2 design Decision 1 and the chat-hub in-app confirm
  wording still describe the removed confirm row (SPEC-w6k77 discovery);
  a planning edit to that change, not to this one.
- `createBuildDiagnosis` reads and hashes the whole `console/web` tree,
  22 ms and 3 ms on the host, at most once per 15 s
  (`console/server/build-info.js:63-105`); cheap enough.
- The send store and the consent store are bounded
  (`console/server/chat-send.js:218-222`, `console/server/chat-voice.js:209`).
- `login.js` is a page script but never cached offline, because the shell
  rule refuses any path containing "login"
  (`console/server/offline-shell.js:21`); it is a standalone script that
  nothing imports, so the offline page still runs.

## Rollout and recovery

Each task reverts on its own. TASK-AIP-001 and TASK-AIP-002 are
`[security]` and need a read-only security review before merge. A limited
dictation is visible as a 429 with `Retry-After`; raising the bounds is a
one-line change. After TASK-AIP-002 an old client that still posts to the
step-up path gets a 400 and spends no code. TASK-AIP-003 is breaking for
Node 18 and 20 installs and goes into the next release notes. Order:
TASK-AIP-002 after TASK-AIP-001 (`console/server/routes/chat-voice.js` is
not shared, but `console/test/chat-voice.test.js`, `console/web/messages.js`,
`docs/console.md` and `docs/security-model.md` are); TASK-AIP-003 after
TASK-AIP-002 (`docs/console.md`); TASK-AIP-005 after TASK-AIP-002
(`console/test/chat.test.js`). TASK-AIP-004 shares no file and can start at
once.
