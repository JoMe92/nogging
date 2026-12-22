# Design: architecture-improvements-13

## Context

Round thirteen of the Product Owner's standing order (2026-12-15): with no
startable work, review the architecture and plan improvements in speed,
security, UX/UI and maintainability. Focus: the Console as the phone chat
hub of v3.31.0, the CLI's speed on the Pi, and size and duplication in
`scripts/nogg`. Measured on raspberrypi (aarch64, 4 cores, Python 3.13.5,
Node 22.23.2, Git 2.47.3), develop `45dab199`, 2026-12-16, load average
about 1.7; medians of five runs unless named.

TASK-AIC-001 (the Console reader: `scripts/lib/nogg_launch.py`, a new
reader module, `console/server/nogg-client.js`) is in flight; nothing here
touches those files. Discoveries verified: SPEC-6wptw (heldLiveKeys nits),
SPEC-kspti (subscription cap, VAPID subject), SPEC-15roo (operator
speedup), SPEC-fmt6x (composer after a spent dictation grant),
SPEC-6cr8m (diff read holds whole Git output), SPEC-h5zus (live redraw of
the collapsed release section).

## Evidence

### Evidence 1: the composer offers a dictation the server will refuse

The dictation route takes the grant out before recognition and keeps it
spent after one successful utterance (`console/server/routes/chat-voice.js:88-105`,
`:129-130`); a failure puts it back. The composer drops its grant only in
`idle()`, after a send or cancel (`console/web/chat-reply.js:80-82`), and
renders **Dictate** whenever it holds one (`:162-165`). So after the first
recognized utterance the second press records, uploads the audio and gets
`401 step_up_required` (`console/web/chat-voice.js:169-171`), shown as a
failure (`:205`), while **Dictate with a code…** stays hidden because it is
only rendered without a grant (`:164`). The only way back is **Cancel**,
which drops the draft (`chat-reply.js:178-179`). `docs/console.md:374-378`
still says the grant ends with the message.

### Evidence 2: the diff read holds a whole Git answer

| Measurement | Result |
|---|---|
| `git diff` of a commit adding a 1.5 M-line (111 MB) text file, captured whole, 2 MiB kept | 0.92 s, peak RSS 224 MB |

`console_diff_data`'s Git helper uses `capture_output=True` and slices the
answer afterwards (`scripts/nogg:8799-8806`); the per-file diff asks for
`READ_BYTES` (2 MiB) (`scripts/lib/console_api_diff.py:283-288`) and the
listings for 4 MiB (`:241`). The plan read already uses a pipe reader that
ends Git past its bound (`scripts/lib/console_api_plan.py:35-65`,
`scripts/nogg:8775-8781`), but it discards standard error, which the diff
read needs for its rename-limit warning (`console_api_diff.py:53`,
`scripts/nogg:8804-8805`). A phone tap on a result can make the Pi hold
the whole diff of a large generated file, once per file pair.

### Evidence 3: a live update unfolds the release section

The ticket page wraps each section in a native disclosure
(`console/web/views/ticket.js:557`); the disclosure copies the section's
attributes, `data-release` among them, and moves the heading into its
summary (`:562-580`). A live update looks up `[data-release]`, which is
now the disclosure, and replaces it with a plain release section
(`:643-647`). The section opens, its summary and in-page link target go,
and the page shifts under the owner's thumb. TASK-AIC-003 fixed the stale
card but not this.

### Evidence 4: the doctor is compiled by every call

| Measurement | Result |
|---|---|
| `python3 -I -B -c pass` | 0.014 s |
| compile `scripts/nogg` (20,085 lines) in process | 0.770 s (38 µs a line) |
| `nogg task-sizing` | 0.964 s |
| `nogg ceremony` | 0.955 s |
| module body of `scripts/nogg` in process | 0.195 s |

An AST reach analysis of `scripts/nogg` from `main` and the module body
shows 2,013 lines in 73 top-level functions reached only from `doctor`
(`scripts/nogg:18684`). 979 of them, in 26 functions, lie together between
`codex_sandbox_argv` (`:17985`) and `test_nightly_diagnostics`
(`:19313-19324`): the sandbox, herdr, installer, ceremony, loop, dispatch,
pause, warm, delivery, Git-hook and test diagnostics and `doctor` itself.
The other 1,034 lines are scattered notes (Pi, model, permission, usage).
`scripts/doctor-golden.test.sh` pins the doctor's output. The worktree and
test commands already left `scripts/nogg` through a host object
(`scripts/lib/worktree_cli.py:1-13`, `scripts/nogg:638-674`).

### Evidence 5: start-up Git processes and imports

| Measurement | Result |
|---|---|
| canonical repository state (7 Git processes) | 45.5 ms |
| one `git rev-parse` with five questions | 2.3 ms |
| `git worktree list --porcelain` (395 worktrees) | 20.8 ms |
| `import urllib.request` (cumulative) | 19.3 ms |
| Claude write guard on a non-OpenSpec path | 0.124 s |

`scripts/nogg:137` resolves `ORCHESTRATOR_HOME` at import through
`canonical_repository_state`, which asks Git seven times
(`scripts/lib/openspec_guard.py:46`, `:48`, `:50`, `:58`, `:69`, `:70`,
`:86`); four of those are separate `rev-parse` questions about the same
two checkouts. `scripts/nogg:17` imports `urllib.request` (and with it
`http.client`, `email` and `ssl`) for every call; it is used only by the
GitHub App request (`:303-317`). The guard resolves the same state
(`openspec_guard.py:144`, `:172`). Under TASK-AIC-001 every forked
Console read runs this module body too.

### Evidence 6: the waiting dismissal nits

`console/server/routes/planner.js:110-113` is the upload-sweep comment,
followed by the live-key helper's own comment (`:114-117`) and function
(`:118-128`); `sweepUploads` (`:130`) has none. Every dismissal builds the
waiting rows from the held answers (`:124`, `:264`), 0.82 ms with this
host's attention, delivery and tickets answers (22 rows), though only a
record past its bound reads them (`console/server/planner/waiting.js:96`).

## Goals and non-goals

Goals:

- A phone owner can dictate several utterances into one message, getting
  a fresh code between them, without losing the draft.
- The diff read's memory does not grow with the size of a changed file.
- A live update never unfolds or reshapes a collapsed ticket section.
- Every `nogg` call compiles about 980 lines less and starts four Git
  processes and one web library less.
- The waiting helper reads cleanly and costs nothing below the bound.

Non-goals:

- No change to the single-use dictation grant itself (SPEC-fmt6x, approved
  in its security review); see *Proposals*.
- No change to the diff answer, its bounds, cuts or hidden-file rules.
- No change to any `nogg api` document, `doctor` line, exit code, route or
  stored format.
- No cross-process code cache and no change to which caller loads a
  cached entry (PR #853 stays); nothing in TASK-AIC-001's files.
- No change to dispatch, loops or session wake beyond moving their doctor
  checks unchanged.

## Decisions

### 1. The composer follows the single-use dictation grant

When a dictation answers with recognized text, the composer drops its
grant and swaps **Dictate** for **Dictate with a code…**, keeping the
draft with the recognized text. A dictation refused with
`step_up_required` does the same, so the owner is never left with a
control the server will refuse. A failed recognition (no words, a
recognizer error, a declined consent) keeps the grant and **Dictate**,
because the server put the grant back. A send or cancel still drops the
grant. `docs/console.md` says the grant covers one recognized utterance.

Alternative: let the server keep the grant until the message is sent
(rejected here: it reverses an approved security decision; see
*Proposals*).

### 2. The diff read uses the bounded reader

The diff read's Git helper reads standard output through the same pipe
reader as the plan read, up to the bound each call asks for, and ends Git
past it; it keeps the first few KiB of standard error, read alongside, so
the rename-limit warning is still recognized. The reader is defined once
and used by both reads. A cut answer is handled exactly as the sliced
answer is today, so the answer, its cuts, its marks and the rename-limit
handling do not change.

### 3. A live update redraws inside the disclosure

The live redraw replaces the content of the release section inside its
disclosure, or wraps the new section the way the page built it, keeping
the disclosure's open state, id and summary. The release section's
content rules and the card redraw of TASK-AIC-003 stay.

### 4. The doctor moves to a library module

`doctor` and the 26 diagnostics reached only from it between
`scripts/nogg:17985` and `:19325` move into one `scripts/lib` module,
loaded only when `doctor` runs, following the host pattern of
`worktree_cli`: `scripts/nogg`'s helpers reach it through a host object
that looks each name up in `scripts/nogg` when used, so configuration,
`ROOT` and a test's replacement still apply. Anything another command
also uses stays in `scripts/nogg`. The scattered notes (1,034 lines) stay
for a later slice. Target (host measurement in the Bead note, never a CI
assertion): `scripts/nogg` at most 19,150 lines and `nogg task-sizing`
about 0.03 s faster.

### 5. Start-up asks Git less and imports the web library late

The canonical state asks one `rev-parse` for bareness, work-tree status,
common directory and top level, one `worktree list`, and one `rev-parse`
in the main checkout for its top level and common directory: three Git
processes instead of seven. When the combined question fails, the
individual questions run as today, so each refusal keeps its message;
the Git 2.30 `--path-format` fallback stays. `urllib.request` is imported
where the GitHub App request is made. Results, refusals and the guard's
decisions do not change. Target (host measurement): canonical state at
most 25 ms and the module body about 40 ms faster.

### 6. The waiting nits

The upload-sweep comment returns to `sweepUploads`. The dismissal passes
the waiting record a way to build the live keys that runs only when the
record passes its bound, so a dismissal below the bound builds no rows.
The eviction order and its result stay as TASK-AIC-004 made them.

## Proposals (not executable in this round)

- **The next slices out of `scripts/nogg` (SPEC-15roo).** After Decision 4,
  the remaining doctor notes (1,034 lines), the Console `ticket` and
  `planner` commands (1,275 lines reached only from them), `session`
  (811), `orchestrator` (593), `sync` (361) and `token-usage` (281) could
  leave in slices of up to 1,000 lines, together about 0.17 s on every
  other call. The `api` data builders stay in `scripts/nogg` while the
  Console reader of TASK-AIC-001 compiles only that file: in a library
  module they would be compiled again in every forked read.
- **Session record retention.** 1,048 session records are decoded on each
  call that reads them (0.26 s of `nogg bead context`, also every
  `bead progress` and `recover`), and the store never shrinks;
  `session list --all` promises the full history, so retention needs a
  Product Owner decision first.
- **Dictation without a code per utterance.** Decision 1 makes the
  single-use grant honest, but each utterance on the phone now needs a
  terminal code. Keeping the grant for one message's utterances is a
  security trade-off for the Product Owner.
- **A configurable VAPID subject (SPEC-kspti).** Carried over a third
  time: the subject is a valid contact URL, push services accept it, and
  a configurable one needs a configuration key and a field in
  `nogg api version`. Low value while one owner runs the host.
- **Module-level regular expressions.** 139 patterns are compiled when
  `scripts/nogg` loads (about 20-40 ms); compiling them where used would
  save part of that.
- **A real viewport check (SPEC-h5zus).** Carried over.

## Seen, not acted on

- **Per-owner subscription cap (SPEC-kspti).** Still bounded: one
  subscription file per device (`console/server/notifications/subscriptions.js:22`,
  `:49-58`), only active devices are listed (`:60-79`), at most 8 active
  devices and 32 device entries per owner and 16 owners
  (`console/server/planner/owner.js:31`, `:36-37`).
- **ISO_ZONED does not range-check fields (SPEC-6wptw).** `Date.parse`
  refuses month 13, hour 25 and minute 61; it rolls `02-31` over to
  `03-03`, which the seven-day window then bounds
  (`console/server/planner/waiting.js:46-58`).
- **`agy-guard` runs without `-I`.** Its imports resolve from
  `scripts/hooks`, not the working directory; Antigravity is under the
  feature freeze and no reproduction exists.

## Rollout and recovery

No stored format changes. Each decision is local and reverting its commits
restores today's behaviour. TASK-AID-002 and TASK-AID-005 are
`[security]` and need a security review before merge. The live phone
acceptances (TASK-CAX-010, TASK-CCU-002, TASK-CVS-004) can run before or
after this change.
