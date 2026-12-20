## Why

The Console chat hub's page builds the address of a conversation by hand in many places: the read of one transcript, its live events, its older history, the page that opens it, and the send path for a reply each repeat `encodeURIComponent` on the session name with a string prefix. The same rule "a conversation's address is its percent-encoded name under one prefix" is written eight times across the chat view, the landing, the choice list and the reply dock. A slip in one copy would send a read or a reply to the wrong conversation, in code that guards chat send.

## What changes

Move the rule into one small shared web module and have the eight sites call it. Every address built, every encoding and every request stays exactly as it is. Ship the module in the installed payload and cover it with focused tests.

## Non-goals

No change to which conversation a request reaches, to a limit, a header, a code or a message text, to receipts, senders, authorization or tokens; no new feature; no dispatch, loop or session-wake changes.
