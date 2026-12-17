# Design: console-chat-architecture

## Context

The Product Owner's standing order of 2026-12-15 asks for an architecture
planner when nothing is startable. This round covers the Console chat
stack only: `scripts/lib/console_api_chat.py` (transcript read),
`scripts/lib/console_chat_send.py` (send checks and receipts) and the
`console/web/chat*.js` modules. Findings were checked against develop
`b097ae62` on 2026-12-17; line numbers below refer to that commit. Every
task is a behaviour-preserving refactor with tests; the feature freeze
(dispatch, loops, session wake) is not touched.

Tasks that change how a sender is decided or shown carry `[security]`,
because the sender label ("Du", Eingabe, System) is the chat's trust
signal and console-chat-ux-5 hardened it twice (TASK-CX5-001, TASK-CX5-003).

## Evidence

### Evidence 1: the receipt tests run twice

`SpecialistSenderTests(SentOnlyTests)`
(`scripts/lib/console_api_chat_test.py:156`) inherits the fixture it needs
and with it all six `SentOnlyTests` tests (`:85-154`).
`python3 -m unittest console_api_chat_test.SpecialistSenderTests -v` runs
nine tests, six of them the parent's again; the module runs 114. The two
classes also build the same Claude, Codex and Pi transcripts twice
(`runtime_record`, `:117-137`, and `transcript`, `:162-180`). Review nit of
TASK-CXH-003.

### Evidence 2: the sender is decided at five call sites

The user-row sender is decided in `_claude_queued` (`:319-321`, paste
rule), the Claude answer row (`:438`, plain rule), the Claude conversation
row (`:445-448`, paste rule with the meta flag), `codex_message`
(`:471-473`, plain rule) and `pi_message` (`:486-488`, plain rule). Each
site repeats the empty-row check (`if not _shown(text).strip() and not
images`) and the `"agent" if assistant` choice. TASK-CX5-001 had to reach
each of them to add the hidden-character rule; a sixth adapter or a new
machine shape must find them all again. The receipt match of a Planner,
Lead or specialist read is a separate wrapper (`sent_only`, `:748-770`,
applied at `:800-801`), which is right, but nothing states that it is the
only step after the adapter.

### Evidence 3: read and send keep their own identity rules

The receipt match compares what the read module derives from a session
record with what the send module stored. Both modules define the same
identity-field table (`console_api_chat.py:50`, `console_chat_send.py:28`)
and the same session-name pattern (`console_api_chat.py:23`,
`console_chat_send.py:30`). The read module derives the conversation inline
twice (`console_api_chat.py:811-813`, `:964-966`) while the receipt lookup
uses the send module's `conversation_of` (`console_chat_send.py:142-146`).
The line-ending rule that the normalised receipt digest depends on is
written three times (`console_api_chat.py:156`, `:213`,
`console_chat_send.py:53`). The read module imports the send module lazily
inside `sent_only` (`console_api_chat.py:753`). A drift between the copies
does not spoof a sender (the match fails closed to Eingabe), but it would
silently turn the owner's own Console sends into Eingabe.

### Evidence 4: the view's sender rules are spread over nine places

`console/web/chat-history.js:25` lists the senders and `:31` pairs kinds
with senders; `console/web/chat.js:105-110` names them, `:178` adds the
Eingabe hint, `:186` keeps system rows out of shared bylines, `:240` and
`:438` keep them out of unread, `:653` folds them, and `:687` settles a
pending send only on an owner row. TASK-CX5-003 added `input` at three of
these places.

### Evidence 5: the caveat precedes its rule

`docs/console.md:304-309` ("Du is not proof of authorship") qualifies the
rule of `:311-314` (a Planner, Lead or specialist text is Du only when this
Console sent it) but stands before it.

## Decisions

### Decision 1: one fixture base for the receipt tests

The setup, `send`, `senders` and one transcript builder for Claude, Codex
and Pi move to a fixture base that defines no test. `SentOnlyTests` and
`SpecialistSenderTests` each extend it and `unittest.TestCase`, so each test
runs once: the module runs 108 tests where it ran 114 and the specialist
class runs its own three. No assertion is dropped or weakened, so the
commit needs no `Test-Integrity:` trailer.

### Decision 2: one sender entry point in the read module

One function builds an adapter's message from a row's role, text, image
count, time and two options: the runtime's machine flag and whether leading
paste tags are skipped (Claude only, as today). It returns nothing for an
empty row, the agent sender for an assistant row and the sender rule's
answer for a user row. The Claude conversation and queued rows and the
Codex and Pi rows go through it; the Claude answer row asks it for the
sender of its answer text. Existing answers stay exactly as they are:
Codex and Pi do not start skipping paste tags (that would be a behaviour
change). The receipt match stays a wrapper around the adapter, and its
docstring and the module docstring name it as the only step after the
adapter. Rejected: folding the receipt match into the entry point, because
it needs per-read state (session, conversation, receipts) the adapters do
not have and the unread read must not pay for it.

### Decision 3: the send module owns the shared identity rules

`console_chat_send.py` already owns the receipts, so it owns the identity
field table, the session-name pattern, the conversation lookup and the
line-ending rule; the read module imports them at the top and drops its
copies and its lazy import. The read answer's identity is unchanged: the
conversation is read only after the source check has proved it a non-empty
string, and the unread read keeps its Pi-shaped identity check. No module
imports the read module from the send module, so no cycle arises.

### Decision 4: one sender table in the view

`console/web/chat-history.js` exports one frozen table with an entry for
each of `owner`, `input`, `agent` and `system`: its label key, its hint
key, whether it folds, whether it counts as unread and blocks the seen
cursor, whether it may share a byline, which kinds it keeps, and whether a
pending send settles on it. The nine places of Evidence 4 read the table.
An unknown sender is still dropped by the history.

### Decision 5: the caveat follows its rule

The two paragraphs of `docs/console.md` swap, wording unchanged, so the
Planner, Lead and specialist rule comes first and the caveat after it.
Done with the sender entry point task, which is the one that touches the
sender rule's description.

## Order of work

Tasks 1 to 3 change `scripts/lib/console_api_chat_test.py`, and tasks 2
and 3 change `scripts/lib/console_api_chat.py`, so they run one after
another: 1, then 2, then 3. Task 4 touches only the view and its test and
runs in parallel.

## Seen, not planned

- `settlePending` (`console/web/chat.js:687`) settles a pending send only on
  an owner row; a Console send that a Lead read returns as `input` (for
  example while its receipt is still `pending`) may keep a pending bubble
  until the next read. Unverified and a behaviour change, so not planned;
  task 4 keeps the current rule.
- `console/web/chat.js` is 859 lines; splitting it is larger than this
  round.
