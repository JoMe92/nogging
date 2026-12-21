# Design: Console chat hub, stage 5

Checked against `develop` at 6084e5b9. Read-only on the server: no new route, no write path, no
grant, no change to dispatch, loops or session wake. Not a security change.

## Decision 1: Trimming the newest keeps the range up to the newest message

Today, when the reader pages older and the history exceeds its 1000 messages, the newest messages
are dropped and one gap `{kept end, newest held}` is recorded; gaps wholly inside the dropped part
are removed. At the next page the "newest held" is the previous kept end, so the range above it is
forgotten. The fix: before dropping, take the newest known position as the larger of the newest held
message and the end of any open gap, record the gap from the new kept end up to it, and drop the
gaps the new one covers. The model then always has the invariant: every cursor between the oldest
held message and the newest known position is either held or inside a recorded gap. Dropping the
oldest after newer reads is unchanged.

## Decision 2: The way back to the newest is one tap

When the newest known position lies outside the held messages (a recorded gap reaches it), "Zur
neuesten Nachricht" and the ↓ pill do not move to the held end. They ask the view for the same
bounded latest snapshot the reset recovery reads, apply it as a fresh snapshot (the history is then
the newest 100 and an older boundary) and scroll to the end. The pill is shown also at the end of
the held messages while that is true. The read cursor is not touched: the stored read cursor keeps
its value, a range between it and the snapshot becomes an open gap as in the first load, and nothing
is marked read that the reader did not see. A failed read keeps the list and shows the existing
history error line; the control stays. With no such gap the jump is unchanged. No new route and no
new notice text beyond one status line if the existing ones do not fit.

## Test shape

Small tests with the fake DOM and fake transcript the neighbouring chat tests use: the model test
reproduces the case above red-first (3000 messages, 20 older pages, one live message) and checks the
single gap and the empty gap list after filling it; the panel test checks the jump after deep paging,
a failed re-read and a short transcript.
