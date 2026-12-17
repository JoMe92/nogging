## Why

The Product Owner's goal of 2026-12-13: the Orchestration Agent can be run entirely from the Console. That means chatting with it, giving it input and receiving every one of its messages without missing one. The start, the latest message and the sender must be clearly visible and unread messages marked, in a chat surface that later also serves Planner and Lead conversations. All planned chat work is done (console-chat-ux-1/2/3/4, console-chat-voice-direct, console-chat-error-states). A new audit of develop at 6d28282c, checked against the live Orchestrator transcript and recent Planner transcripts, found four remaining gaps with evidence:

1. A hidden character fools the sender rule. A zero-width space or byte-order mark before `[nogg ` makes a Nogging delivery show as the Product Owner's own message, in every runtime, because the rule looks at the text before hidden characters are removed for display (follow-up of the PR #1002 security review).
2. When the Orchestrator's runtime cannot work, the chat does not say so clearly. A Claude runtime error ("Login expired · Please run /login", "You've hit your 5-hour limit") shows as an ordinary message from the agent; the Orchestrator transcript holds 20 of them. A usage limit or a dialog waiting at the terminal shows nothing at all in the conversation.
3. In Planner and Lead conversations, the Orchestrator's briefs and kickoffs show as the Product Owner's own messages. Of the 100 owner-labelled rows in the 60 newest Pi transcripts, at least 93 are kickoffs, allocation and claim instructions, dispatcher notes and Orchestrator briefs that the Product Owner never wrote.
4. Messages go missing or are cut without notice. Six of the seven owner messages with a screenshot in the Orchestrator transcript exceed the 256 KiB line bound and do not appear at all. A message text above 12 KiB is cut with no mark: 52 Nogging rows and one owner row are affected.

## What Changes

- The sender rule decides on the text as it is shown: hidden characters are removed first, so a disguised delivery is a system row in every runtime.
- A Claude runtime error is shown as a runtime notice that names the runtime instead of as the agent's reply. It still counts as the newest message for unread marks and reply notifications. While the session's status is a usage limit, or a dialog waits at the terminal without an open question, the conversation shows one compact line that says so and links the session page.
- In a Planner or Lead conversation, a user-role text shows as the owner's only when it matches a message this Console sent to that session. Every other such text shows as an input, not as the owner. The Orchestrator conversation keeps its rule.
- A message whose transcript line is large because of inline images is read, its images are counted and named in a compact note, and no image data leaves the host. A message cut at the text bound says it was cut.

Kept as decided: one-tap send, no "gesendet" notice (the new lines are the agent's state, not send confirmations), compact self-clearing errors, full screen on the phone, tailnet-only access, voice input only (no speech output). No speech recognizer is installed or planned, no Researcher role is added, and dispatch, loops and session wake get no new feature. Answering a runtime dialog by sending keys stays out of scope.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `console-chat-complete-transcript`: The sender rule decides on the shown text. A runtime error is a runtime notice. Planner and Lead inputs that the Console did not send are not shown as the owner's. Messages with images and cut messages say so.
- `console-chat`: The conversation names why the agent cannot answer.

## Impact

- `scripts/lib/console_api_chat.py` and its tests (all four tasks, serialized in task order).
- `scripts/lib/api_cli.py` and `scripts/lib/console_chat_send.py` (task 3).
- `console/web/chat.js`, `console/web/views/chat.js`, `console/web/views/chat.css`, `console/web/messages.js` (tasks 2, 3 and 4, serialized).
- `docs/console.md` and `docs/console-api.md` where the behaviour is described.
