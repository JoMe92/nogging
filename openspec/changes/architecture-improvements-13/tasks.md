# Tasks

Sorted by value: the first task repairs a phone control every voice user
meets on the second utterance; the last is a review tidy-up with no
visible change.

## 1. Dictation stays usable after one utterance

- [ ] TASK-AID-001 [standard] [~40 loc: UX bug fix below the range; the composer only follows a server rule already in place] After a dictation is recognized, or refused because its grant is spent, the chat composer offers "Dictate with a code…" again instead of a dictation control the server will refuse, keeping the draft; a failed recognition keeps the grant and the dictation control.
  Scope: `console/web/chat-reply.js` (drop the grant and swap the controls in place, draft kept), `console/web/chat-voice.js` (tell the composer when an utterance was recognized or refused for its grant); docs `docs/console.md` (*Dictating a message*: the grant covers one recognized utterance). No server, route, grant lifetime or audit change.
  Evidence: the server spends the grant on the first recognized utterance (`console/server/routes/chat-voice.js:88-105`, `:129-130`) while the composer drops it only after a send or cancel (`console/web/chat-reply.js:80-82`) and offers Dictate whenever it holds one (`:162-165`); the second utterance is uploaded and refused (`console/web/chat-voice.js:169-171`, `:205`) and the only way back, Cancel, drops the draft (`chat-reply.js:178-179`); `docs/console.md:374-378` says the grant ends with the message (SPEC-fmt6x; design Evidence 1, Decision 1).
  Tests: small (a composer whose dictation answers with recognized text shows the text in the draft, "Dictate with a code…" and no Dictate control, and the next step-up returns to the composer with the draft kept; a dictation answered with `step_up_required` keeps the draft and shows "Dictate with a code…"; a dictation answered with `nothing_recognized` or a recognizer error keeps the Dictate control; a send and a cancel still drop the grant). Check: console/test/chat-voice.test.js, console/test/chat.test.js

## 2. The diff read stops at its bound

- [ ] TASK-AID-002 [standard] [security] [~80 loc: memory-bound fix below the range; it reuses the plan read's reader for the diff read] The diff read reads each Git answer only up to the bound it keeps and ends that Git process, through one bounded reader shared with the plan read, keeping a bounded part of Git's error output for the rename-limit warning; the answer, its cuts, its marks and its hidden files do not change.
  Scope: `scripts/lib/console_api_plan.py` (the bounded reader gains an optional bounded error read, defined once), `scripts/nogg` (the diff read's Git helper uses it), `scripts/lib/console_api_diff.py` only if a cut answer needs the same handling as a sliced one. No change to `nogg api diff`'s document, bounds, deadline or refusals.
  Evidence: the diff Git helper captures whole outputs and slices them (`scripts/nogg:8799-8806`) for 2 MiB per file and 4 MiB per listing (`scripts/lib/console_api_diff.py:241`, `:283-288`); a 111 MB diff is held whole, peak RSS 224 MB, to keep 2 MiB; the plan read's reader already stops at its bound but discards standard error (`scripts/lib/console_api_plan.py:35-65`, `scripts/nogg:8775-8781`), which the diff read needs (`console_api_diff.py:53`, `scripts/nogg:8804-8805`) (SPEC-6cr8m; design Evidence 2, Decision 2). [security]: the pull request needs a security review before merge (nothing read past the bound, the rename-limit warning still hides files, a failed or timed-out Git still refuses).
  Tests: small (a stand-in command that writes 50 MB is read at most to its bound plus one byte and ended; its warning on standard error is returned within the error bound while the output pipe never stalls; a non-zero exit and a timeout still raise; the plan read's cases still pass unchanged); medium (`scripts/console-api.test.sh`: a temporary repository whose Bead branch adds a 30 MB text file answers `nogg api diff` with that file cut and marked as before). Check: scripts/lib/console_api_plan_test.py, scripts/lib/console_api_diff_test.py, scripts/console-api.test.sh

## 3. The doctor leaves `scripts/nogg`

- [ ] TASK-AID-003 [standard] [~980 loc: a move with no behaviour change; production lines are the moved doctor group] `nogg doctor` and the 26 diagnostics only it uses, from the sandbox check to the nightly-test check, move into one library module beside `scripts/nogg` that only `doctor` loads; every other command compiles about 980 lines less, and the doctor's output, order and exit code do not change.
  Scope: one new `scripts/lib` doctor module (the `doctor` command and its host diagnostics, reaching `scripts/nogg`'s helpers through a host object that looks each name up when used, as `scripts/lib/worktree_cli.py` does), `scripts/nogg` (the group removed, `doctor` dispatched to the module, a clear failure when the module is missing); tests that call a moved diagnostic switch to the module; docs `docs/architecture.md` (*The CLI launcher*: which commands live in library modules). Diagnostics that another command also uses, and the scattered Pi, model, permission and usage notes, stay in `scripts/nogg`.
  Evidence: compiling `scripts/nogg` (20,085 lines) takes 0.77 s of a 0.96 s `nogg task-sizing`, 38 µs a line; 979 lines in 26 functions between `scripts/nogg:17985` and `:19324` are reached only from `doctor` (`:18684`); the host pattern exists (`scripts/lib/worktree_cli.py:1-13`, `scripts/nogg:638-674`) (SPEC-15roo; design Evidence 4, Decision 4). Target: `scripts/nogg` at most 19,150 lines and `nogg task-sizing` about 0.03 s faster on the Pi, in the Bead note, never a CI timing assertion.
  Tests: small (a `nogg task-sizing` run leaves the doctor module out of the loaded modules; with the module missing, `nogg doctor` fails naming it and `nogg task-sizing` still answers; a replaced `scripts/nogg` helper reaches a moved diagnostic through the host); medium (the existing doctor suites pass unchanged, the golden output byte for byte). Check: scripts/doctor-golden.test.sh, scripts/doctor-git-hooks.test.sh, scripts/doctor-sandbox-diagnosis.test.sh, scripts/doctor-ci-check.test.sh, scripts/session-tmux-server-namespace.test.sh, scripts/cli.test.sh

## 4. Live updates keep the release section collapsed

- [ ] TASK-AID-004 [standard] [~30 loc: UX bug fix below the range; one redraw on the phone ticket page] A live update redraws the ticket's release section inside its disclosure, keeping its summary, id, in-page link target and open or closed state, while its content follows the live state.
  Scope: `console/web/views/ticket.js` (the live redraw of the release section). No change to the section's content rules, the card redraw, the reads or the poll pace.
  Evidence: sections become native disclosures that take over the section's `data-release` mark (`console/web/views/ticket.js:557`, `:562-580`), and the live redraw replaces that disclosure with a plain section (`:643-647`), so a collapsed section opens and loses its summary (SPEC-h5zus; design Evidence 3, Decision 3).
  Tests: small (a ticket page with the release section collapsed receives a live update that changes the live state: the section is still a closed disclosure with the same summary and id, and opening it shows the new content; an open section stays open; the in-page link still opens it; a redraw during a running action keeps its controls disabled). Check: console/test/ticket-view.test.js, console/test/ticket-release.test.js

## 5. Every call starts fewer Git processes and no web library

- [ ] TASK-AID-005 [standard] [security] [~60 loc: start-up latency fix below the range; it touches the write boundary's shared module and is kept small for its security review] Resolving the canonical repository state starts at most three Git processes instead of seven, with the same state and the same refusal for every unsupported layout, and `scripts/nogg` imports the web request library only for the GitHub App request; the write guards decide as before.
  Scope: `scripts/lib/openspec_guard.py` (one combined `rev-parse` in the starting checkout and one in the main checkout around the existing `worktree list`; on a failed combined question the individual questions run as today, so each refusal keeps its message; the Git 2.30 `--path-format` fallback stays), `scripts/nogg` (the web library imported where the GitHub App request is made); docs `docs/architecture.md` (*The CLI launcher*: what start-up asks Git). No change to the guards' decisions, messages or exit codes.
  Evidence: `scripts/nogg:137` resolves the state at import with seven Git processes (`scripts/lib/openspec_guard.py:46`, `:48`, `:50`, `:58`, `:69`, `:70`, `:86`), 45.5 ms, while one five-question `rev-parse` takes 2.3 ms and `worktree list` 20.8 ms; `urllib.request` is imported for every call (`scripts/nogg:17`, 19 ms) and used only at `:303-317`; the Claude guard resolves the same state (`openspec_guard.py:144`, `:172`), 0.124 s per edit (SPEC-15roo; design Evidence 5, Decision 5). Target: canonical state at most 25 ms and the module body about 40 ms faster on the Pi, in the Bead note, never a CI timing assertion. [security]: the pull request needs a security review before merge (the same main checkout and lock directory for every layout, each refusal kept, no environment variable trusted that is not trusted today).
  Tests: small (the state from the main checkout and from a linked worktree equals the state the seven questions give; a bare repository, a directory outside a work tree and a Git that echoes `--path-format` give today's state or refusal message; a stand-in Git on the path counts at most three processes for a supported checkout); medium (`nogg task-sizing` runs without importing the web request library; the guard suites pass unchanged). Check: scripts/lib/openspec_guard_test.py, scripts/openspec-guard.test.sh, scripts/nogg-cli-bootstrap.test.sh, scripts/cli.test.sh

## 6. The waiting dismissal builds rows only when full

- [x] TASK-AID-006 [routine] [~15 loc: review follow-up below the range; two nits from the TASK-AIC-004 security review] A waiting dismissal that leaves the owner's record within its bound builds no waiting rows from the held answers, a full record keeps its eviction order, and the upload-sweep comment sits above its own function again.
  Scope: `console/server/routes/planner.js` (the comment and the live keys passed so they are built only on demand), `console/server/planner/waiting.js` (build the live keys only when the record passes its bound). The stored record, its bounds and the eviction order stay.
  Evidence: the upload-sweep comment sits above the live-key helper (`console/server/routes/planner.js:110-117`, `:130`); every dismissal builds the rows (`:124`, `:264`), 0.82 ms with this host's answers, though only a record past its bound reads them (`console/server/planner/waiting.js:96`) (SPEC-6wptw; design Evidence 6, Decision 6).
  Tests: small (a dismissal into a record of 10 entries reads no held answer; a full record with 300 live dismissals and 200 junk keys still keeps every live dismissal; without a held attention answer the oldest entry still leaves). Check: console/test/planner-waiting.test.js

## Dependencies

The six tasks are independent and can start at once. TASK-AID-002,
TASK-AID-003 and TASK-AID-005 all edit `scripts/nogg` in different places
(the diff helper, the doctor group, the imports); whichever merges later
rebases onto develop. TASK-AID-003 and TASK-AID-005 both edit
`docs/architecture.md` (*The CLI launcher*), which TASK-AIC-001 also
edits; the later one rebases. No task touches TASK-AIC-001's files
(`scripts/lib/nogg_launch.py`, its reader module,
`console/server/nogg-client.js`). TASK-AID-002 and TASK-AID-005 are
`[security]` and each needs a security review before merge. The deltas
only add requirements, so this change can be archived in any order.
