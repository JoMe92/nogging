## Context

Audit of 2026-12-17 on develop at 108bdff6 against the Product Owner's goal of 2026-12-13, clause by clause. Line numbers refer to that commit. The live evidence comes from the Orchestrator record `nogg-orchestrator-nogging` (Claude, conversation `fe39dccc-…`, 230 MB transcript) and was counted without printing any message text.

| Goal clause | State | Evidence |
| --- | --- | --- |
| chat with the Orchestrator | met | one-tap protected send (`console/server/routes/chat-send.js`, `console/web/chat-reply.js`) |
| give input | gap | question dialogs cannot be answered or seen (Decisions 2 and 3) |
| receive every message, none missed | gap | queued messages dropped (Decision 1); no push for a reply (Decision 5) |
| well designed, smooth scrolling | met | console-chat-ux-1/2 (pinned follow, older pages, full screen) |
| first and latest message, sender visible | met | history start row, jump controls, bylines (`console/web/chat.js:279`, `:96`) |
| unread messages marked | partial | inside the open conversation only (Decision 4) |
| general for other agents | met | the selector lists Orchestrator, Planner and Lead conversations (`console/web/chat.js:37`, `console/web/chat-switcher.js`); a Planner or Lead takes a reply (TASK-CAG-002) |

Checked and found sound, so not planned: wake digests and Nogging deliveries arrive as folded system rows when the agent is idle (`scripts/lib/console_api_chat.py` user-sender rule); the longest Orchestrator message in the transcript is 7,039 bytes, below the 12 KiB message bound (`console_api_chat.py:29`), so no truncation was observed; the 18 rows over the 256 KiB line bound (`console_api_chat.py:290`) are tool results and pasted images, not agent text.

## Decisions

### Decision 1: Queued messages are read as user-role rows

Claude Code writes a message that arrives during a turn as a row `{"type": "attachment", "attachment": {"type": "queued_command", "prompt": …, "commandMode": "prompt", …}}` and never repeats it as a user row. `claude_message` (`console_api_chat.py:195-207`) takes the role from `message.role` or the row type and returns nothing for `attachment`.

Reproduction: since 2026-12-14 the Orchestrator transcript holds 35 `queued_command` rows; none of their texts appears in any user row; 7 start like the Product Owner's own messages, 28 with `<task-notification>`. A Console send answered `queued` shows a pending owner bubble (`console/web/chat.js:208`) that `settlePending` (`chat.js:561`) never settles, and after a reload the message is gone from the conversation.

The adapter reads a `queued_command` row of the prompt mode as a user-role row at its own cursor and passes its text through the same sender rule as every other user row, so a Nogging delivery or harness tag still shows as a folded system row and only the owner's own text shows as the owner. A row of another command mode (a slash command or shell escape) is not shown as a message. Should a later runtime version also write the same delivery as a user row, the message is shown once. The shown sender is a trust signal, so the task is reviewed as security work.

### Decision 2: The Orchestrator asks in the chat, not in a dialog

`scripts/lib/console_decision.py:33-37` decides that a runtime dialog "is shown read-only and answered at the terminal", because typed text into a dialog would be key injection; the protected chat send refuses when it cannot identify an empty composer. The Orchestrator nevertheless used the Claude question tool 34 times, the last on 2026-12-13, so each of those questions could be answered only at the terminal.

The Orchestrator therefore does not use the question dialog: its Claude launch profile denies the question tool, and its launch prompt tells it to ask in plain text, with numbered choices when there are choices, so the Product Owner answers with an ordinary chat message. The profile entry is verified against the installed Claude Code version (a deny rule must hold under its permission mode); if a deny rule does not hold there, the launch passes the equivalent disallowed-tools option instead. A Codex Orchestrator gets the same prompt rule; if its runtime offers a dialog that can be switched off, it is switched off the same way, otherwise the docs say the prompt rule is the only guard.

Rejected: answering a dialog by sending a choice key from the Console. It needs pane verification of the exact dialog, per-version key behaviour and a security review of a new key-sending route, and it would still not cover free-text answers; the chat route already exists and is protected.

### Decision 3: A dialog in any conversation is visible in the chat

`_content_text` (`console_api_chat.py:102-115`) keeps only text blocks, so a question tool block (`{"type": "tool_use", "name": "AskUserQuestion", "input": {"questions": [{"question", "header", "options": [{"label", "description"}], "multiSelect"}]}}`) and its answer (a user-role `tool_result` whose text starts "Your questions have been answered:") are dropped. Planner and Lead sessions keep the dialog (Decision 2 covers only the Orchestrator), so the chat must at least show it.

The adapter emits such a question as one agent message at the tool block's cursor: the question text, each choice label with its description, bounded and sanitized like any message, and a marker that it is a question. The matching answer (the tool result with that tool block's id) is shown as the owner's answer. Every other tool block and tool result stays hidden, so tool output never enters the chat. While the newest question has no answer and the session list reports the session as waiting for input, the conversation shows one compact line that the question is answered at the terminal; it clears itself when the answer arrives. Codex and Pi dialogs are covered only where their transcript records the question in a parseable form; otherwise nothing changes for them.

### Decision 4: Unread marks outside the open conversation

The read cursor is stored per device and per conversation identity in local storage (`chat.js:73-90`), and unread state is computed only by the open panel (`chat.js:205`). Nothing else in the Console reads it: `console/web/chat-switcher.js` lists conversations without a mark and the shell's count badge (`console/web/shell.js:185`) carries only the waiting count.

An authenticated, read-only, bounded read returns, for each chat-eligible conversation, its identity and the cursor of its newest non-system message, found by reading the transcript backwards within a fixed byte budget; a conversation whose newest message is not found within the budget is reported as unknown, never as read. The client compares each with this device's stored cursor: the selector marks each conversation with unread messages, and the Chat destination shows how many conversations have unread messages. A conversation never opened on this device has no stored cursor and counts as unread only for messages newer than its first sighting on this device, so an old transcript does not mark everything unread. Read state stays on the device; the server stores nothing.

### Decision 5: A push for a new Orchestrator reply

The notifier (`console/server/notifications/notifier.js:25`, `:52`) pushes only for new rows of "Wartet auf dich", and a tap opens `#/inbox` (`console/web/sw.js:47`). A reply of the Orchestrator creates no such row.

A device that opted in to notifications gets one more choice, "Neue Antworten des Orchestrators", off until the owner turns it on. With it on, the notifier also watches the selected Orchestrator conversation's newest agent message through the same bounded read as Decision 4 and owes that device a push when it advances; the existing per-device gap folds several replies into one push. The push stays empty; the summary the device fetches adds the number of new replies since its last push, never text. A tap on a reply notification opens the Orchestrator conversation. The server knows no device's read state, so a device that is reading the conversation can still receive a push; the per-device gap bounds that. Subscribing and the summary keep their existing owner and device checks; the task is reviewed as security work.

## Risks / Trade-offs

- [The deny rule could stop holding after a Claude Code update] → the task tests the generated launch settings, and the launch prompt rule stays as a second guard.
- [A backward read for each conversation on every badge refresh costs disk reads] → a fixed byte budget per conversation, a bound on how many conversations are read, the existing in-flight bound of the chat route, and a refresh no more often than the shell's waiting count.
- [Pushes while the owner is reading] → opt-in only, folded by the existing per-device gap.

## Migration Plan

No data migration. Existing read cursors stay valid. The Orchestrator picks up the profile and prompt change at its next launch or restart.

## Open Questions

None blocking. Whether Planner sessions should also stop using the question dialog is left for a later decision of the Product Owner.
