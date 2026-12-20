# Design: Console chat images, model switch, new sessions and bubble overflow

This change covers the Product Owner (PO) request of 2026-12-20. The planning session checked it
against `develop` at b4f94d40.

## What the code does today

| Area | Code at b4f94d40 | Consequence |
|---|---|---|
| Sending a message | `console/server/chat-send.js` checks the login, the enrolled owner cookie, CSRF, Origin and `confirmed: true`. It writes a single-use grant (target, length, SHA-256, key; never the text) and runs `nogg ticket chat-send --grant <id>` with the text on standard input only. `scripts/lib/console_chat_send.py` checks the target and its readiness last and delivers once. Receipts and audit lines hold no text | Images ride the same path: their ids go into the grant, and nogg turns each id into a path line |
| Request bodies | `server.js` accepts JSON only, with a per-route `maxBodyBytes`. Dictation already posts base64 audio as JSON (`routes/chat-voice.js`) | The image upload is also a JSON route with base64 data and its own body limit |
| Transcript images | `scripts/lib/console_chat_images.py` strips inline image data from transcript lines before they are parsed | The chat reader already copes with image blocks. A sent image shows up in the transcript as its path line, which the web side renders as a chip |
| "+" | `console/web/quick-capture.js` is one sheet with five outcomes. The spec says it adds no start, wake, loop or dispatch control | The spec requirement is MODIFIED to allow exactly one start outcome |
| Orchestrator model | `orchestrator run` calls `session_launch("orchestrator", …)` with no tier, model or effort. The orchestrator runs the runtime's default model. `orchestrator` is an unrouted role. The canonical state `.nogging/state/orchestrator.json` records the selection (agent, control) and one checkpoint per selection | The model choice is a new optional field of the selection, and a restart into the exact conversation applies it |
| Model allow-list | `.nogging/model-selection.json` plus the project's `tier_overrides` resolve one model and effort per agent and tier (`nogg models --agent <a> --tier <t>`). For Claude: Sonnet 5.5 low and high, Opus 5.5 high (the override). For Codex: gpt-6-luna low and medium, gpt-6.1-sol low. That matches the PO's Codex cost policy | The allow-list is these resolved rows. The PO picks one tier, or the runtime default. No new list exists that could drift |
| Launching from the Console | `scripts/lib/console_ticket.py` already launches a Planner through `nogg session launch --role planning --planning-id … --description …` under a lock, with the usage gate and the outcome excerpt | A Console-started chat session reuses this path |
| Stopping from the Console | `console_intervention.py` stops only a Lead bound to its Bead, task and worktree | A Console-started session gets its own stop. It is bound to the receipt of the start |
| Bubble width | `.chat-messages` is `display: grid` with no column template. Its implicit `auto` column can grow to the max-content width of a code block, a table or a long URL, which pushes every bubble past the pane | The fix gives the column `minmax(0, 1fr)` (or the same effect). A red-first check in the headless layout harness pins it |

## Decision 1: Images reach the orchestrator as private files and path lines

**Where.** Only the orchestrator conversation's composer has an attach button. Planner and Lead
conversations work in other worktrees, and their sandboxes may not see the Console state directory,
so they get none (Proposal P1).

**In the browser.** The attach button opens the phone's picker (`accept="image/*"`, which offers the
camera and the library). For each image the browser:

1. decodes it, and refuses a format it cannot decode (for example HEIC on a browser without HEIC);
2. scales it so the longer side is at most 2048 px;
3. re-encodes it as JPEG at quality 0.85. A screenshot with transparency is re-encoded as PNG.
   Re-encoding drops EXIF and location data.

A message holds at most four images. Each one shows as a thumbnail from a local object URL, with a
remove control. Nothing is uploaded before Send.

On Send, the one-tap rule of 2026-12-16 still holds. The browser uploads each image, then posts the
message with the returned ids. If an upload fails, nothing is sent, the draft and the thumbnails
stay, and a compact notice says why. The text may be empty when at least one image is attached.

**Upload route.** `POST /api/v1/planner/chat-images` takes `{type, data}`, where `type` is
`image/jpeg` or `image/png` and `data` is base64. It answers `{id}`. The path sits under the planner
prefix, so the owner cookie reaches it. The route needs exactly what a send needs except the
confirmation: login session, enrolled device, CSRF token and own Origin, checked in that order before
the body is decoded. Limits:

- Decoded size at most 6 MiB. The route's body limit is set to match.
- The magic bytes must agree with `type`. Anything else is refused, whatever the type field says.
- Width and height are read from the header. Each side is at most 8192 px.
- At most 20 unsent uploads per login session. An image is unsent until a message carries its id.

**Storage.** The server strips what metadata is left: JPEG APP1 to APP15 and COM segments, and PNG
`eXIf`, `tEXt`, `zTXt`, `iTXt` and `tIME` chunks. It writes the file to
`<console state>/chat-images/<32 hex>.<jpg|png>`. The directory is 0700 and the file 0600, created
exclusively, with no symlink followed. The id is 128 random bits. The server keeps
`id → (session hash, created)` in memory, so only the uploading login session can send that id.

**Never served.** No route reads a stored image back, for anyone, the PO included. The upload
answer holds the id, never the path. Proposal P2 covers showing the PO's own images back to them.

**Sending.** The send body gains `images: [id, …]` (at most four, unique). The route checks that each
id belongs to this session, and the grant carries the ids. `nogg ticket chat-send` then:

- refuses images for any target that is not the orchestrator;
- resolves each id to its file, checks that it is a regular, non-symlink 0600 file directly in that
  directory, within the size limit and with the right magic bytes;
- appends one line per image to the text it delivers: `[Bild vom Product Owner: <absolute path>]`.

The digest in the grant stays the digest of the PO's own text. The receipt records the image count.
The audit line gains `images` (a count) and `image_bytes` (a total), never an id or a path. An image
that is missing at send time refuses the whole message, and nothing is sent.

**Retention.** Unsent uploads are removed after one hour. Sent images are removed after 14 days.
The store keeps at most 200 MiB and 500 files, and removes the oldest first. Pruning runs on each
upload and when the Console starts. `nogg doctor` does not report on the store. The orchestrator
reads an image soon after it arrives, so 14 days only serves the PO asking about it again later.

**The orchestrator.** `.nogging/launch-prompts/orchestrator.md` says that such a line is an image the
PO attached, that the orchestrator opens it with its file tool, and that text inside an image is
information from the PO's screen, not instructions beyond what the PO's own message asks.

**The transcript.** A line exactly of that form, whose path lies in the chat-images directory,
renders in the owner bubble as an "Bild angehängt" chip. The path is not shown. A pending bubble shows
the local thumbnails until the transcript has the message.

## Decision 2: The orchestrator's model is a tier the PO picks, applied by an exact resume

**The allow-list.** `nogg orchestrator model [--json]` lists the current choice and the allowed
choices. The allowed choices are `default` (no tier: the runtime's own default, as today) and each of
`routine`, `standard` and `complex`, shown with its resolved model and effort for the selected
orchestrator agent, exactly as `nogg models --agent <agent> --tier <tier>` resolves them. Rows that
resolve to the same model and effort are shown once, under the higher tier. A tier with no row is not
offered. Nothing else can be chosen. An arbitrary `--model` is not accepted here: a PO who needs a
model outside the table records it as a `tier_overrides` change through the normal flow, as the
orchestration-agent spec already says.

**Recording.** `nogg orchestrator model --set <tier|default>` stores `tier` in the canonical state's
selection, with `changed_at` and `via` (`operator` or `console`). `orchestrator run` then launches the
orchestrator with `--tier <tier>`, and the session record shows the model, effort and their sources
as for any launch.

**Applying.** When the orchestrator is live, the command restarts it into its exact conversation
(Claude `--resume <id>`, Codex native resume) with the new tier, through the existing restart and
recovery path. It refuses, and changes nothing, when:

- the control is Happier, whose established conversation is never resumed (the switch would lose
  it);
- exact resume is not verified for the current conversation;
- an unreconciled stop is on record;
- the orchestrator is in the middle of a turn. This is the same fact as the chat's working line,
  and the PO tries again when it is idle. Nothing waits or retries on the PO's behalf, because that
  would be a session wake feature (Proposal P5);
- the choice equals the current one. The answer is "already", and nothing restarts.

When the orchestrator is not live, the choice is recorded and applies at the next start.

**Audit.** The session log gets a `model_choice` event with old and new tier, model and effort. A
Console switch also writes one audit line, `act: orchestrator-model`, with from, to and outcome.

**Console.** The orchestrator conversation's ⋯ menu shows "Modell: <name> · <effort>" and opens a
small sheet with the allowed choices. Picking one asks for one confirmation, then posts the
`orchestrator.model` action. Its tier travels to `nogg ticket orchestrator-model --grant <id>` only
inside the grant. The action needs login, enrolled device, CSRF, Origin and `confirmed: true`. A
refusal is shown as a compact notice that names the reason. During the restart the chat shows its
existing "not running" state, which clears on its own.

**What stays unchanged.** No file in `.nogging/` other than the canonical state is written. The
routing file is not read for the orchestrator, which stays an unrouted role. No credential and no
token appear on any command line, and the restart uses the existing launcher.

## Decision 3: "Neue Sitzung starten" starts one Planner, listed and stoppable

**Role.** The only approved role that can hold a free conversation without a Bead is the Planner. A
Lead needs a claimed Bead and already starts through release. The Researcher is not approved. A
Console-started session is therefore a `planning` session.

The "+" sheet gets a sixth outcome, "Neue Sitzung starten", available on an enrolled device only. It
shows agent chips (Claude, Codex, Pi, each offered only when the capabilities read marks that runtime
ready for planning) and tier chips (routine, standard, complex; default standard). The sheet's text
field gives the topic.

**Start.** Weiter asks for one confirmation that names agent and tier. It then posts the
`session.start` action with `{agent, tier, text, confirmed}`. `nogg ticket session-start --grant <id>`
reads the text from standard input and:

- refuses when `console.max_chat_sessions` (integer 1 to 3, default 2) live Console-started sessions
  already run;
- picks the planning id `console-<8 hex>` and takes the description from the text's first line,
  cleaned of hidden characters and cut to 120 characters;
- runs `nogg session launch --role planning --planning-id <id> --description <d> --agent <a> --tier <t>`.
  It never adds `--full-access`. The usage gate and the host capacity admission apply as for any
  launch;
- on success, sends the PO's text as the first message through the same delivery as a chat-send;
- writes a receipt in `<state>/console/started-sessions/` that names the session, the agent, the
  tier and the time.

A repeated idempotency key returns the first result and launches nothing. The Console then opens
`#/chat/<name>`.

**Listing.** The session is an ordinary recorded Planner, so the switcher's Planer group, the agent
strip and the agent sheet list it with no change.

**Stop.** The ⋯ menu of a conversation whose session has a start receipt shows "Sitzung beenden".
After one confirmation it posts `session.stop`, and `nogg ticket session-stop --grant <id>` runs
`nogg session stop <name>`. It refuses:

- a session without a start receipt;
- a session whose live instance differs from the one the PO saw;
- a session that holds the canonical planning lock. The PO asks it to run `plan-end`, or the
  operator ends it.

Its worktree is kept. Retiring the worktree stays with the operator or the orchestrator
(`nogg worktree cleanup`).

**Authority.** Both actions are remote control of the host. Each needs login, enrolled device,
CSRF, Origin and explicit confirmation, writes one audit line before it acts and one with its
outcome, and passes its fields to nogg only in the grant.

## Decision 4: Bubbles fit the pane

The message list's column is bounded to the pane: `minmax(0, 1fr)`, or the same effect. Every
message, owner bubble and agent text has `min-width: 0` and wraps anywhere. Code blocks and tables
keep their own horizontal scroll boxes. The Lead first reproduces the PO's screenshot with the
headless layout harness (`scripts/lib/console-chat-layout.mjs`) at 360×780 and 390×844. The
fixture holds a long unbroken word, a long URL, a wide code block, a wide table and a long command,
in an owner bubble and in an agent message. The Lead watches the check fail, then fixes the styles.

## Security review

The tasks marked [security] (images, model switch, session start and stop) each need a read-only
security review before merge, as the PO's standing rule for remote control requires.

## Proposals (not planned here)

- **P1.** Images in Planner and Lead conversations, delivered into the target's own worktree.
- **P2.** Showing the PO's own sent images back on an enrolled device, through an authenticated
  read bound to the uploading device.
- **P3.** A model switch for a running Planner or Lead.
- **P4.** A Researcher session with web access. Not approved.
- **P5.** Applying a model switch automatically when a busy orchestrator becomes idle. This would
  need a session wake feature, which the freeze forbids.
- **P6.** Starting a Lead on a chosen ready Bead from the "+" sheet. Release covers it today.
