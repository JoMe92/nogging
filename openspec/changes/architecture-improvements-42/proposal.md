## Why

`console/web/views/chat.js` (618 lines) holds the Console chat hub's conversation view, and about 70 lines of `renderConversation` decide when the view reads again: the retry delay and timer, the single pending automatic retry with its capped backoff, the busy wait that sets the same retry handle by hand, and the quiet-conversation reading pace. These rules decide what the owner sees when a read fails or a conversation goes quiet, yet they can only be reviewed inside the header, dock, question and send wiring around them.

## What changes

Move the retry and reading-pace rules into their own module and keep the view's exports (`retryDelay`, `chatRetryTimer`, `POLL_MS`, `QUIET_AFTER_MS`, `QUIET_POLL_MS`) working. The view keeps the reads, notices, panel and dock. Every delay, interval, backoff step and state stays exactly as it is. Ship the module in the installed payload and page and cover it with focused tests.

## Non-goals

No change to a delay, interval, notice, access state, login handling or send check; no change to what the view reads; no new feature; no dispatch, loop or session-wake changes.
