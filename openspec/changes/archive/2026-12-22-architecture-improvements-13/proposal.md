# Keep phone dictation usable after one utterance, bound the diff read, keep live ticket sections collapsed and make every `nogg` call compile and start less

## Why

The thirteenth architecture review looked at the Console as the phone chat
hub that v3.31.0 ships, at the CLI's speed on the delivery host (a
Raspberry Pi) and at size and duplication in `scripts/nogg`. It verified
the open discoveries SPEC-6wptw, SPEC-kspti, SPEC-15roo, SPEC-fmt6x,
SPEC-6cr8m and SPEC-h5zus against develop `45dab199`. Measurements were
taken on raspberrypi (aarch64, 4 cores, Python 3.13.5, Node 22.23.2) on
2026-12-16 at a load average of about 1.7. Each finding is backed by a
reproduction or cited code:

- **The second dictation in a composer always fails.** Since SPEC-fmt6x
  the server spends the dictation grant on the first recognized utterance
  (`console/server/routes/chat-voice.js:88-105`, `:129-130`), but the
  composer keeps the grant and keeps offering **Dictate**
  (`console/web/chat-reply.js:80-82`, `:162-165`). The owner speaks a
  second utterance, it is uploaded and refused with `step_up_required`,
  and the composer offers no way to a fresh code short of cancelling the
  draft. `docs/console.md:374-378` still says the grant lasts until the
  message is sent.
- **The diff read holds a whole Git answer before it cuts.** Each Git call
  of `nogg api diff` captures the full output (`scripts/nogg:8799-8806`)
  and keeps 2 MiB of it (`scripts/lib/console_api_diff.py:283-288`). A
  Bead that adds a 111 MB text file makes that one call hold 111 MB, peak
  RSS 224 MB, to keep 2 MiB. The plan read already stops at its bound
  (`scripts/lib/console_api_plan.py:35-65`).
- **A live update unfolds the collapsed release section.** Ticket sections
  are native disclosures on the phone (`console/web/views/ticket.js:557`,
  `:562-580`); the disclosure takes over the section's `data-release`
  mark, and a live update replaces that disclosure with a plain section
  (`:643-647`), so it opens, loses its summary and moves the page.
- **Every `nogg` call compiles the doctor.** Compiling `scripts/nogg`
  (20,085 lines) takes 0.77 s of a 0.96 s `nogg task-sizing`; 979 lines in
  26 functions between `scripts/nogg:17985` and `:19325` are reached only
  from `nogg doctor`, about 0.037 s of compile on every other call
  (SPEC-15roo).
- **Every `nogg` call starts seven Git processes and loads the web
  library.** Loading `scripts/nogg` resolves the main checkout at import
  (`scripts/nogg:137`) with seven Git processes
  (`scripts/lib/openspec_guard.py:46-86`), 45.5 ms; one combined
  `rev-parse` takes 2.3 ms. `urllib.request` is imported for every call
  (`scripts/nogg:17`, 19 ms) and used only by the GitHub App request
  (`:303-317`). The same resolution runs in the Claude write guard
  (0.124 s per edit).
- **Two nits in the waiting dismissal.** In `console/server/routes/planner.js`
  the upload-sweep comment sits above the new live-key helper instead of
  its own function (`:110-117`, `:130`), and every dismissal builds the
  waiting rows (0.82 ms with this host's data, `:124`, `:264`) though only
  a full record reads them (`console/server/planner/waiting.js:96`)
  (SPEC-6wptw).

## What Changes

- After a recognized utterance the composer drops the spent grant and
  offers **Dictate with a code…** again, keeping the draft; a refused
  grant during dictation does the same.
- The diff read stops reading each Git answer at its bound and ends that
  Git process, through the bounded reader the plan read uses; the answer,
  its cuts and its marks do not change.
- A live update redraws the release section inside its disclosure,
  keeping it open or closed as it was.
- `nogg doctor` and the diagnostics only it uses move into a library
  module loaded only by `doctor`; its output, order and exit code do not
  change.
- Loading `scripts/nogg` resolves the repository with at most three Git
  processes and imports the web library only when a web request is made;
  every result and refusal stays as before.
- The waiting rows are built only when a dismissal fills the record, and
  each comment sits above its function.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `console-chat`: the composer follows the single-use dictation grant.
- `console-owner-journey`: the diff read stops at its bound. Added by
  `console-agentic-ux`; the delta only adds a requirement.
- `console-mobile-experience`: a live update keeps the release
  disclosure; a dismissal within the bound builds no waiting rows.
- `cli-bootstrap`: the doctor loads only for `doctor`; start-up uses
  fewer Git processes and no web library. Added by earlier
  architecture-improvements changes; the delta only adds requirements.

## Impact

`console/web/chat-reply.js`, `console/web/chat-voice.js`;
`scripts/nogg` (the diff Git helper, the doctor group, the imports and
the start-up resolution), `scripts/lib/console_api_diff.py`,
`scripts/lib/console_api_plan.py` (the shared bounded reader), one new
`scripts/lib` doctor module, `scripts/lib/openspec_guard.py`;
`console/web/views/ticket.js`; `console/server/routes/planner.js`.
Docs: `docs/console.md` (*Dictating a message*),
`docs/architecture.md` (*The CLI launcher*).

No `nogg api` document shape, exit code, Console route, stored format or
`doctor` line changes. Under the feature freeze nothing here is a
dispatch, loop, session-wake or Antigravity feature; the doctor's loop
and dispatch checks move unchanged. No Researcher role and no
text-to-speech. TASK-AIC-001 (the Console reader) is in flight and not
touched; the live phone acceptances TASK-CAX-010, TASK-CCU-002 and
TASK-CVS-004 stay with the Product Owner and are not planned here.
