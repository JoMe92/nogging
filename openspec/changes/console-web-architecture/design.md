# Design: console-web-architecture

## Context

The Product Owner's standing order of 2026-12-15 asks for an architecture
planner when nothing is startable. This round covers the Console web client
(`console/web`) and the Console API modules (`scripts/lib/console_*`).
Findings were checked against develop `72124371` on 2026-12-17; line numbers
below refer to that commit. Every task is a behaviour-preserving refactor
with tests; the feature freeze (dispatch, loops, session wake) is not
touched. The previous round, console-chat-architecture, already gave the
view one sender table and the read and send one set of identity rules; this
round does not reopen those decisions.

Sizes measured on that commit: `console/web/chat.js` 857 lines, of which
`createChatPanel` spans `:339-857` (519 lines); `console/web/messages.js`
(2,506 lines) is the message catalog and out of scope;
`scripts/lib/console_api_tickets.py` 1,066 lines and
`scripts/lib/console_api_chat.py` 993 lines are large but were split or
reshaped recently and are left alone here.

`[security]` marks a task that touches authentication, sessions, sending or
the sender decision: task 1 changes how the view looks a sender up, task 4
changes the session-name check of the send path and of worker answers.

## Evidence

### Evidence 1: seven sender lookups skip the own-property guard

`console/web/chat-history.js:34` looks a sender up with an own-property
guard (`Object.hasOwn`), so an inherited name such as `constructor` or
`__proto__` is no sender. `console/web/chat.js` reads `SENDERS[x]?.` plainly
at `:106` (name), `:176` (input hint, twice), `:184` (byline sharing),
`:238` (unread), `:436` (seen cursor), `:651` (folding) and `:685` (pending
settling). The history drops unknown senders first, so nothing misbehaves
today, but `chatSharesByline` (`:183`) is exported and takes any message,
and every new caller must remember the history ran first. The
unknown-sender test (`console/test/chat.test.js:3538`) covers `robot`,
`__proto__` and `toString`, not `constructor`. Review nits of TASK-CCA-004.

### Evidence 2: the caveat precedes the last part of the rule

`docs/console-api.md:237-243` ("Digest replay limit: a digest match is not
proof of authorship") stands between the receipt rule (`:224-236`) and the
hidden-character part of the same sender rule (`:243-249`). In
`docs/console.md` the caveat already follows its rule (`:303-314`, swapped by
TASK-CCA-002); only the API document is left. Review nit of TASK-CCA-002.

### Evidence 3: the device read state is written twice

`console/web/chat.js:73-99` holds the read-cursor key, the stored-cursor
parser, the cursor write and its read listeners.
`console/web/chat-unread.js:11-13` builds the baseline key in the same shape
and `:16-23` repeats the parser line for line (the same digit pattern and
safe-integer check). The unread marks import the 857-line view module only
for `onChatRead` and `readChatCursor` (`chat-unread.js:8`); the Chat page
imports the cursor read and write from the view module as well
(`console/web/views/chat.js:12`, used at `:414` and `:417`).

### Evidence 4: the alignment controller lives inside the panel closure

The latest-message alignment keeps five variables (`console/web/chat.js:346-350`)
and four functions (`:500-556`: cancel, one frame, a frame pair, the font
wait), touched from outside only at `:703`, `:738-739`, `:747`, `:811-812`,
`:820` and `:845`. Its generation token, frame set and font wait are the
most timing-sensitive state of the panel, and today they can be tested only
through a whole panel with a fake layout.

### Evidence 5: identifier patterns are copied across the API modules

The Bead-id pattern `^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$` is defined eight
times: `scripts/lib/console_api_delivery.py:47`, `console_api_diff.py:29`,
`console_api_tickets.py:30`, `console_api_work_record.py:19`,
`console_decision.py:48`, `console_roadmap_plan.py:31`,
`console_ticket_evidence.py:31`, `console_ticket_grants.py:34`. The
change-name pattern four times: `console_api_plan.py:23`,
`console_api_release.py:41`, `console_api_tickets.py:31`,
`console_roadmap_plan.py:27`. The session-name pattern three times:
`console_api_attention.py:129`, `console_chat_send.py:30`,
`console_decision.py:47`. The label prefixes `openspec:change:` and
`openspec:task:` twice (`console_api_tickets.py:47-48`,
`console_roadmap_plan.py:29-30`), the label reader twice
(`console_api_tickets.py:174`, `console_roadmap_plan.py:50`), and one address
pattern three times (`console_api_tickets.py:33`,
`console_api_work_record.py:20`, `console_roadmap_plan.py:28`). A tightened
copy in one module would make two endpoints disagree on what a valid Bead or
session is.

Not shared on purpose: the other address patterns
(`console_api_chat.py:32`, `console_api_release.py:43`) and the roadmap task
pattern (`console_roadmap_plan.py:32`) differ in what they accept; the
`_parse_time` variants differ in timezone handling
(`console_api_tickets.py:254`, `console_ticket_grants.py:160`). Merging those
would change behaviour.

## Decisions

### Decision 1: one guarded sender lookup in the view

`chat-history.js` exports its guarded lookup; every per-sender read in
`chat.js` uses it and treats "no sender" as today's `undefined` (no label,
no hint, no byline sharing, not unread, not folded, no settling). The
unknown-sender test adds `constructor`, `hasOwnProperty` and `valueOf`,
and `chatSharesByline` is shown to answer false for two such messages. The
`docs/console-api.md` caveat paragraph moves, wording unchanged, after the
hidden-character paragraph that ends "Assistant rows are never
reclassified."

### Decision 2: one read-state module

A new `console/web/chat-read-state.js` owns the read-cursor key, the
baseline key, one stored-cursor parser used for both, the cursor write and
the read listeners. `chat.js`, `chat-unread.js` and `views/chat.js` import
from it; `chat.js` may re-export the old names so existing imports keep
working. Storage keys, stored values and the listener order stay exactly as
they are, so a device keeps its read state across the update.

### Decision 3: the alignment controller as a module

A new `console/web/chat-alignment.js` exports a factory that takes the
align step, a disposed check and the frame and font sources (defaulting to
the globals) and returns start, cancel, the pending state and the reader's
scroll-intent mark. The panel keeps when it aligns; the module keeps how.
The generation token, the frame-pair rule, the font-wait cancellation and
the "intent cancels only off the end" rule stay as they are.

### Decision 4: one identifier module for the API

A new `scripts/lib/console_ids.py` holds the Bead-id, change-name and
session-name patterns, the change and task label prefixes, the label reader
and the shared address pattern. Each module binds its existing name to the
shared object (`BEAD_ID = ids.BEAD_ID` or an import of the same name), so
other modules' `tk.BEAD_ID` and test references keep working. The module is
added to the install manifest and the package file list. A test asserts
that every listed module's name is the shared object, so a later copy
fails at once.

## Order of work

Tasks 1 to 3 all change `console/web/chat.js` and
`console/test/chat.test.js`, so they run one after another: 1, 2, 3. Task 4
touches only Python modules, the manifest and the package list and runs in
parallel.

## Risks

- A sender lookup that returns `null` where it returned `undefined` must not
  change a truthiness check (Decision 1); the existing table tests pin each
  sender's behaviour.
- A changed storage key would mark every conversation unread again
  (Decision 2); a test reads a value stored under the old key.
- The alignment timing is easy to break (Decision 3); the existing panel
  alignment tests stay unchanged and must pass.
