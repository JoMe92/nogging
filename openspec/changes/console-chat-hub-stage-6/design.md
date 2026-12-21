# Design: Console chat hub, stage 6

Checked against `develop` at 4e88d7c2. Read-only reads stay read-only: no new route, no new write
path and no grant change. Dispatch, loops and session wake are not touched. Tasks 2 and 4 and 5
touch the send path or a sender label and are tagged `[security]`.

## Decision 1: Codex rollout lookup (task 1)

The header line is read up to its first newline with a 1 MiB cap (a longer line is refused as
today's non-match). The lookup tries the rollout day directory `YYYY/MM/DD` of the record's
`started_at` (and the day before and after, for a session started near midnight) before the bounded
walk, so the 2000-entry cap is reached only by a session with no usable start date. Matching stays
exact (id and working directory, exactly one file).

## Decision 2: Machine rows are System (task 2)

The Claude harness-tag rule accepts a tag with attributes and adds `cross-session-message`.
For Codex a user row is System when its text starts with one of the four known machine tags or its
metadata says `client_authored: false`; both are additive to the existing shapes, so a text a human
typed stays Du. A kickoff or launch prompt is untouched (it is already input outside the
orchestrator).

## Decision 3: A quiet tail is not a reset (task 3)

When the 2 MiB tail has no message, the newest messages come from the existing older-page reader
at the file end instead of `first`. The answer's cursor is then the newest message's cursor, which
cannot be below the client's cursor unless the file shrank (then `reset` stays correct). The
snapshot is not bigger than today's cap and a missing message anywhere still gives `first`.

## Decision 4: `pending` receipts count for the sender rule (task 4)

A receipt is written `pending` before the send and removed if the send is refused; it becomes
`started`/`queued`/`unverified` after the verified delivery (about 0.5 s). A row can exist only
once the text was delivered, so a `pending` receipt matching session, conversation and text means
the Console's own send in flight. A crash that leaves `pending` behind equals the existing
`unverified` receipt in effect. The test that pinned `pending` as "not delivered" is rewritten to
the new rule, not removed. On the client, the settle step also runs for owner rows merged by a
gap, older-page or latest read, using the transport cursor as baseline; a bubble settles once.

## Decision 5: One 25 s bound for chat reads (task 5)

The chat's `getJson`, the form-token read and the send POST use an abort signal with the same 25 s
bound as the other views (`docs/console.md`). An aborted read is a normal read failure (existing
retry/backoff); an aborted send is the existing "unconfirmed" outcome, resent with the same key
inside the server's window. The poll timer and the visibility listener start before the sessions
list is awaited; the composer's gate reads the identity the transcript already gave.

## Decision 6: Recovery keeps the dropped range (task 6)

`trim('newer')` records the range it drops from the oldest end as a gap (its start the new `older`
boundary) instead of only moving `older`, so `readLimit` stops the read cursor at it. The
recovery loop stops at the retention bound and leaves the rest as "Load missing messages".

## Decision 7: Anchor by message (task 7)

Before a gap, older or latest read the view notes the first message visible and its offset from
the top; after the repaint it scrolls so that message has the same offset. When that message was
dropped by the bound, it falls back to the nearest held one. A reader pinned to the end stays
pinned (unchanged).

## Decision 8: First open uses the baseline (task 8)

Opening a conversation with no stored read cursor takes the first-seen baseline as read cursor
(none: for a session started here, 0), so the switcher's mark and the divider agree. The switcher's
sessions read is its own promise, re-run when older than 15 s or on retry; the agent strip keeps
the page's one read.

## Decision 9: Phone presentation (tasks 9, 10)

Inline code that is not command-like wraps at any character inside the message (`overflow-wrap:
anywhere`, `white-space: pre-wrap`); block code keeps scrolling. Table cells wrap, bounded to 16 rem.
The unread mark moves from the byline to the row's own leading edge so grouped rows carry it, with
the label read by assistive technology. The markdown parser gets four narrow rules (table start
interrupts a paragraph; one list nesting level; fence indent stripped by the item's content indent;
no `_` emphasis opened inside a word); everything else is unchanged and the hostile-input bound
test is kept.

## Test shape

Server tasks use the fixtures of `console_api_chat_test.py` with a real-sized header and a 2.4 MB
tool-row tail (generated in the test, not committed). Client tasks use the fake DOM and fake
transcript of `console/test/chat.test.js`, each case red-first as reproduced in this walk.
