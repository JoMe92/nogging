## Why

The Product Owner's goal of 2026-12-13 is that the Orchestration Agent can be run entirely from the Console: chat with it, give it input and receive every one of its messages without missing one, with the start, the latest message and the sender clearly visible and unread messages marked, in a chat surface that also serves Planner and Lead conversations. All planned chat work is done (console-chat-ux-1/2/3, console-chat-voice-direct, console-chat-error-states). A new audit of develop at d3b0f7b3 against each clause, checked against the live Orchestrator transcript, found four remaining gaps with evidence:

1. The sender and the message list are wrong in Claude conversations. Claude Code records a pasted delivery inside a `<pasted_content id="…">` wrapper, so the sender rule no longer sees the leading `[nogg `: in the newest 20 MB of the Orchestrator transcript, 95 wake digests and loop runs show as the Product Owner's own messages, and a long message the Product Owner sent from the Console shows the literal wrapper tags. Claude Code also writes `api-request-blob` rows that carry a copy of earlier messages; the adapter reads them like conversation rows, so in the same stretch they add 89 repeated agent messages (of 541 shown), 115 system rows and 30 owner rows, all without a time. A repeat that follows the reply it copies moves the newest-agent-message cursor, so an already read reply is marked unread again and a reply notification is sent for it.
2. The start of a long conversation is never visible. The snapshot already returns the conversation's first message, but no Console code reads it; the "Beginn des Gesprächs" row appears only once paging has reached the start, which the 232 MB Orchestrator conversation never does.
3. Unread marks never reach a running Lead. The bounded unread read takes twelve conversations ordered by role and then by start time, ended ones included: on the delivery host it reads two Orchestrator records (one retired), ten mostly ended Planner records and no Lead at all, leaving out 1,103. The conversation selector lists 178 conversations, 175 of them ended, in the same order, so a running worker is hard to find on a phone.
4. The chat does not show whether the agent is working. The only status in the conversation header is the connection dot (loading, live, offline, signed out), so after a send the Product Owner cannot tell whether the Orchestrator is working on it, as the Claude and ChatGPT apps show.

## What Changes

- The Claude transcript adapter reads only conversation rows (user, assistant and the queued-message attachment). A runtime paste wrapper is removed before the sender rule and is never shown, so a Nogging delivery shows as a folded system row and the owner's own pasted text shows as the owner's, without tags.
- When the loaded messages do not reach the start, the conversation shows its first message at the top, compact, with its sender and time, and "Zum Anfang" reaches it; once paging reaches the start it is shown only once.
- The bounded unread read and the conversation selector put conversations that have not ended first, so running Planners and Leads get unread marks and are found at the top; ended conversations follow in a separate group.
- While the selected agent is working, the newest end of the conversation shows one compact working line that names the agent; it disappears when the agent stops working.

Kept as decided: one-tap send, no "gesendet" notice (the working line is the agent's state, not a send confirmation), compact self-clearing errors, full screen on the phone, tailnet-only access, voice input only (no speech output). No speech recognizer is installed or planned here, no Researcher role is added, and dispatch, loops and session wake get no new feature. Answering a runtime dialog by sending keys stays out of scope.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `console-chat-complete-transcript`: Only conversation rows reach the chat, and a runtime paste wrapper neither shows nor decides the sender.
- `console-chat-unread-reach`: Conversations that have not ended are read and listed first.
- `console-chat`: The start of a long conversation stays visible, and the conversation shows whether the agent is working.

## Impact

- `scripts/lib/console_api_chat.py` and its tests (tasks 1 and 3, serialized).
- `console/web/chat.js`, `console/web/chat-history.js`, `console/web/chat-switcher.js`, `console/web/views/chat.js`, `console/web/views/chat.css`, `console/web/messages.js` (tasks 2, 3 and 4, serialized).
- `docs/console.md` and `docs/console-api.md` where the behaviour is described.
