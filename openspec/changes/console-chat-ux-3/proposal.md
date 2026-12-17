## Why

The Product Owner's goal of 2026-12-13 is that the Orchestration Agent can be run entirely from the Console: chat with it, give it input and receive every one of its messages without missing one, with unread messages marked, in a chat surface that also serves Planner and Lead conversations. An audit of the shipped chat (console-chat-ux-1/2, console-chat-voice-direct, console-chat-error-states, up to v3.41.0) against each clause found five remaining gaps with evidence:

1. Messages that reach a busy Claude agent never appear in the chat. Claude Code records a message that arrives during a turn as a `queued_command` attachment row, not as a user row, and the transcript adapter reads only user and assistant rows. In the live Orchestrator transcript, all 35 queued messages since 2026-12-14 are missing from the chat; 7 are the Product Owner's own messages and 28 are task notifications. A Console send that lands while the Orchestrator works stays a "pending" bubble and disappears on reload.
2. The Orchestrator asks the Product Owner questions in a terminal dialog (the Claude question tool, 34 times in its transcript, last on 2026-12-13). The Console cannot answer a dialog: by decision a dialog is answered at the terminal, and the protected send refuses while the composer is hidden.
3. Such a question and its answer are invisible in the chat, because the adapter keeps only text blocks and drops tool blocks. A Planner or Lead that opens a dialog leaves the Product Owner without a sign in the conversation.
4. Unread state exists only inside the open conversation. The Chat destination and the conversation selector show no unread mark, so a new message in another conversation, or in the Orchestrator's while the owner is elsewhere in the Console, goes unnoticed.
5. A push notification comes only for a row of "Wartet auf dich". A new Orchestrator reply sends no push, so the Product Owner learns of it only by opening the Console.

## What Changes

- The transcript adapters show a message queued for a busy agent at its place in the conversation, with the same sender rules as any other user-role row, once.
- The Claude Orchestrator asks the Product Owner in plain chat text with numbered choices instead of opening the question dialog, so every question can be answered with an ordinary one-tap chat send.
- A question dialog that a supported runtime still opens, in any conversation, appears in the chat as one compact question with its choices, followed by the answer once given; while it is open, the chat says that it is answered at the terminal.
- The Chat destination and the conversation selector mark conversations with unread agent messages, from a bounded per-conversation read of the newest message and this device's existing read cursors.
- A device that opted in to notifications can also choose to be notified of new Orchestrator replies; the push carries no text, and a tap opens the Orchestrator conversation.

Kept as decided: one-tap send, no "sent" notice, compact self-clearing errors, full screen on the phone, tailnet-only access, voice input only (no speech output). No speech recognizer is installed or planned here, no Researcher role is added, and dispatch, loops and session wake get no new feature. Answering a dialog from the Console by sending keys stays out of scope.

## Capabilities

### New Capabilities

- `console-chat-complete-transcript`: Every message of a supported conversation reaches the chat, including messages queued for a busy agent and question dialogs with their answers.
- `console-chat-unread-reach`: Unread conversations are marked outside the open conversation, and an opted-in device is notified of new Orchestrator replies.

### Modified Capabilities

- `orchestration-agent`: The Orchestrator asks the Product Owner through the chat, not through a terminal-only dialog.

## Impact

- `scripts/lib/console_api_chat.py` and its tests (tasks 1, 3 and 4, serialized).
- `.nogging/launch-profiles/orchestrator.json`, `.nogging/launch-prompts/orchestrator.md` and the installed copies the installer ships (task 2).
- `console/web/chat.js`, `console/web/chat-switcher.js`, `console/web/views/chat.js`, `console/web/shell.js`, `console/web/app.js`, `console/server/routes/chat.js` (tasks 3 and 4).
- `console/server/notifications/*`, `console/server/routes/notifications.js`, `console/web/notifications.js`, `console/web/sw.js` (task 5).
- `docs/console.md`, `docs/console-api.md` and `docs/operating-model.md` where the behaviour is described.
