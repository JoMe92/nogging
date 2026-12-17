## Context

Audit of 2026-12-17 on develop at d3b0f7b3 (after console-chat-ux-3 was merged and archived) against the Product Owner's goal of 2026-12-13, clause by clause. Line numbers refer to that commit. The live evidence comes from the Orchestrator record `nogg-orchestrator-nogging` (Claude Code 2.1.346, conversation `fe39dccc-…`, 232 MB transcript), the delivery host's session records and `nogg api sessions` / `nogg api chat-unread`, and was counted by running the shipped adapter over the transcript without printing message text beyond the first words needed to classify a row.

| Goal clause | State | Evidence |
| --- | --- | --- |
| chat with the Orchestrator | met | one-tap protected send (`console/server/routes/chat-send.js`, `console/web/chat-reply.js`) |
| give input (questions, choices, permission prompts) | met | the Orchestrator asks in plain text with numbered choices (TASK-CX3-002); it runs in bypass permission mode, so it opens no permission prompt; a Planner or Lead dialog stays answered at the terminal by decision (`scripts/lib/console_decision.py:33-37`) |
| receive every message, none missed | gap | repeated and misattributed rows (Decision 1); a read reply marked unread again (Decision 1) |
| well designed, smooth scrolling | partial | console-chat-ux-1/2 pinned follow, older pages, full screen; no sign that the agent is working (Decision 4) |
| start and latest message visible | gap | the snapshot's first message is never shown (Decision 2) |
| sender clearly visible | gap | 95 deliveries shown as the owner (Decision 1) |
| unread messages marked | partial | the bounded read never reaches a running Lead (Decision 3) |
| general for other agents | partial | Planner and Lead conversations open and take replies, but 175 of 178 selector entries are ended (Decision 3) |

Checked and found sound, so not planned:

- The live Orchestrator's settings (`.nogging/state/sessions/nogg-orchestrator-nogging.settings.json`) do not yet deny the question dialog, because it was started on 2026-12-14, before TASK-CX3-002 merged; the profile (`.nogging/launch-profiles/orchestrator.json:32`) holds the deny. This needs an Orchestrator restart, an operator step, not a plan.
- No Orchestrator text message exceeds the 12 KiB message bound (largest of 4,825 is below it).
- Codex transcripts do not repeat user messages: a recent Codex rollout read through the adapter shows each owner message once.
- Seven owner rows with pasted screenshots exceed the 256 KiB line bound (`scripts/lib/console_api_chat.py:415`) and are left out. They come from the terminal or Remote Control; the Console has no image attachment, so a Console-only owner never produces them. Left for a later plan.
- The reply notifier counts observed advances, not messages (discovery on SPEC-ebl10); documented, and fixed in effect for repeats by Decision 1.

## Decisions

### Decision 1: Only conversation rows are read, and a paste wrapper is removed before the sender rule

`claude_message` (`scripts/lib/console_api_chat.py:303-330`) takes the role from `message.role` or the row type, without checking the row type. Claude Code writes `{"type": "api-request-blob", "sessionId", "hash", "message"}` rows whose `message` is a copy of an earlier assistant or user message and that carry no timestamp. In the newest 20 MB of the Orchestrator transcript the adapter turns them into 89 agent messages (of 541 shown), 115 system rows and 30 owner rows; 11 of the agent copies directly follow the reply they copy. Reproduction: the reply "All five chat tasks are done. …" of 2026-12-17T03:31:02Z appears twice in a snapshot, the second time with no time. Because `newest_agent_cursor` (`console_api_chat.py:728`) uses the same adapter, such a copy moves the newest agent cursor past a reply the owner already read: the selector and the Chat destination mark it unread again, and an opted-in device gets a reply notification for it.

Since Claude Code 2.1.310 (first seen 2026-10-31) a pasted input is recorded as `"\n\n<pasted_content id=\"27b0\">\n…\n</pasted_content id=\"27b0\">\n"`. `user_sender` (`console_api_chat.py:162`) looks for `[nogg ` at the start of the text and finds the wrapper instead, so the row is attributed to the owner. Reproduction: 95 user rows in the same stretch are wake digests or loop runs shown as the owner; the owner's own Console message of 2026-12-16T21:18:38Z shows the literal tags.

The adapter reads a Claude row only when its type is `user` or `assistant`, plus the queued-message attachment of TASK-CX3-001; every other row type yields nothing. Before the sender rule, a text that consists of one or more complete paste wrappers, with only blanks or ordinary text outside them, has each wrapper replaced by its content; an unmatched or malformed wrapper is left as text. The sender rule then decides on the unwrapped text, so a delivery is a folded system row and the owner's own paste is the owner's, without tags. The shown sender is a trust signal, so the task is reviewed as security work. The same rule applies wherever the adapter is used: snapshots, resumes, older pages, the question lookback and the unread read.

### Decision 2: The first message of a long conversation is shown

The snapshot carries `first`, the conversation's first message read from the transcript's head (`console_api_chat.py:659-668`); nothing in `console/web` reads it. `console/web/chat.js:525-527` shows "Beginn des Gesprächs" only when `older` is null, otherwise just "Ältere Nachrichten laden", and "Zum Anfang" stops at the oldest loaded message (`chat.js:395`, "Bei der ältesten geladenen Nachricht …"). The Orchestrator conversation (232 MB, 50 messages per older page) never reaches its start.

While older messages are not loaded, the top of the conversation shows the first message as one compact, folded row with its sender label and time, then the existing control to load older messages. It is never counted as unread, never moves the read cursor and is not repeated: once paging reaches it, it is shown in its place only. "Zum Anfang" moves to it. A conversation that loads completely is unchanged. The text passes the same rendering and bounds as any message.

### Decision 3: Conversations that have not ended come first

`unread_data` (`console_api_chat.py:759-769`) sorts all chat-eligible records by role, then newest start, and takes twelve. Reproduction on the delivery host: `nogg api chat-unread` answers two Orchestrator records (one retired since 2026-10-10), ten Planner records and no Lead, `left_out: 1103`. `chatChoices` (`console/web/chat.js:37-51`) orders the selector the same way; `nogg api sessions` lists 1 Orchestrator, 14 Planner (13 ended) and 163 Lead (162 ended) conversations, so the one running Lead is in a native list of 178 entries.

A record counts as ended when it has an end time or a terminal lifecycle state, the rule the session list already uses (`scripts/lib/console_api.py:174`). Both the bounded unread read and the selector order conversations that have not ended before ended ones, keeping the role order and newest start within each part. The read's bounds (number of conversations, bytes per conversation) stay as they are. The selector shows ended conversations as a separate group after the others, and a direct link to an ended conversation still opens it.

### Decision 4: The conversation shows when the agent is working

The conversation header has one state dot whose words are loading, live, offline and signed out (`console/web/views/chat.js:203-210`); it describes the Console's connection, not the agent. The session list already knows each session's status (working, waiting for input, idle, ended).

While the selected session's status is working, the newest end of the conversation shows one compact line, "{agent} arbeitet …", with a quiet animation that respects reduced motion. It is not a message, never counts as unread, is announced to assistive technology once when it appears, not on each refresh, and disappears when the status leaves working; an unknown status shows nothing. It takes the status from the Console's existing live session updates or the session read the view already performs, never from an extra transcript read, and never more often than the conversation's own refresh. It does not replace the open-question line of TASK-CX3-003. It is not a send confirmation, so the decision against a "gesendet" notice holds.

## Risks / Trade-offs

- A future Claude Code version could rename the paste wrapper or record real messages in another row type. The adapter then shows less, not wrong senders; the tests pin the recorded shapes, and a discovery on the Bead names a new shape.
- Removing a wrapper changes only what is shown; the sender rule stays the trust boundary, and an owner who types the wrapper text by hand gets it removed too, which is harmless.
- The working line depends on the session status, which can lag a few seconds; it shows nothing when the status is unknown rather than a wrong state.

## Migration Plan

No data migration. Read cursors stay valid: cursors are byte offsets of the rows that remain, and a device whose cursor pointed at a removed repeat simply sees the next real message as unread.

## Open Questions

None.
