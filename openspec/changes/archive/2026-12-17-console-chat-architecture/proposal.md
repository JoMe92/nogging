# Decide the chat sender in one place on each side, share the read and send identity rules, and stop running the receipt tests twice

## Why

An architecture review of the Console chat stack (standing order of
2026-12-15) found the sender decision, the trust signal of every chat row,
spread over five call sites in three transcript adapters, the read and send
modules each keeping their own copy of the identity rules the receipt match
depends on, the view's per-sender behaviour spread over nine places, and a
test class that runs six inherited receipt tests a second time. The docs
put the "Du is not proof" caveat before the rule it qualifies. Each change
here keeps behaviour as it is.

## What Changes

- The receipt test fixture becomes a shared base, so each receipt test runs
  once and the two transcript builders become one (tests only).
- Every transcript adapter decides a row's sender through one entry point;
  the per-runtime paste-tag step stays an explicit option of it, and the
  receipt match stays the one later step of a Planner, Lead or specialist
  read. The `docs/console.md` caveat moves after the rule it qualifies.
- The chat read takes the identity-field table, the session-name pattern,
  the conversation lookup and the line-ending rule from the send module
  instead of keeping copies.
- The chat view takes each sender's label, hint, folding, unread, byline
  and kind rules from one table.

No new feature; no change to what a read returns, what a send accepts or
what the view shows. Dispatch, loops and session wake are untouched.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `console-chat-complete-transcript`: one sender rule for every runtime,
  and read and send agree on a message's identity and normal form.
- `console-chat`: the view treats each sender by one rule.

## Impact

`scripts/lib/console_api_chat.py`, `scripts/lib/console_chat_send.py`,
`scripts/lib/console_api_chat_test.py`, `scripts/lib/console_chat_send_test.py`,
`console/web/chat.js`, `console/web/chat-history.js`,
`console/test/chat.test.js`, `docs/console.md`. No API, schema, config or
dependency change. No change to `scripts/nogg`.
