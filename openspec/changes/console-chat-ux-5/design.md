## Context

Audit of 2026-12-17 on develop at 6d28282c (after console-chat-ux-4 was merged and archived) against the Product Owner's goal of 2026-12-13, clause by clause. Line numbers refer to that commit. The live evidence comes from the Orchestrator record `nogg-orchestrator-nogging` (conversation `fe39dccc-…`, 233 MB transcript), its session event log, `nogg api chat-unread`, and the 60 newest Pi session transcripts. It was counted by running the shipped adapters over the transcripts. No message text was printed beyond the first words needed to classify a row.

| Goal clause | State | Evidence |
| --- | --- | --- |
| chat with the Orchestrator | met | one-tap protected send (`console/server/routes/chat-send.js`, `console/web/chat-reply.js`) |
| give input (questions, choices, permission prompts) | met, with one visibility gap | the Orchestrator asks in plain text (its profile denies the question dialog, `.nogging/launch-profiles/orchestrator.json:32`; the last dialog in the transcript is from 2026-12-13, before the deny); it runs in bypass permission mode. When its runtime stops it (login expired, usage limit) or a dialog waits at the terminal, the chat does not say so clearly (Decision 2) |
| receive every message, none missed | gap | six owner messages with screenshots are never shown; cut texts carry no mark (Decision 4) |
| well designed, smooth scrolling | met | console-chat-ux-1/2/4: pinned follow, older pages, full screen, first message, working line |
| start and latest message visible | met | console-chat-ux-4 Decision 2, jump to latest |
| sender clearly visible | gap | a hidden character before `[nogg ` resolves to the owner (Decision 1); runtime errors show as the agent's reply (Decision 2); Planner and Lead inputs show as the owner (Decision 3) |
| unread messages marked | met | console-chat-ux-3/4 marks and reply notifications; checked below |
| general for other agents | partial | Planner and Lead conversations open from the same selector and take replies, but their sender labels are wrong (Decision 3) |

Checked and found sound, so not planned:

- Unread marks and reply notifications after console-chat-error-states. The notifier follows the first not-ended Orchestrator of the bounded read (`console/server/notifications/notifier.js:54-60`). On the delivery host that is `nogg-orchestrator-nogging`, known, and it is ahead of the ended `nogg-orchestrator-agentsembli-specforge`. The service-worker change of TASK-CERCHAT-002 left the push handler unchanged (`console/web/sw.js:63-71`). In the whole transcript, 8 stretches longer than the 1 MiB unread budget hold no agent message, during which the position is unknown. A later known position still compares with the last known one, so the reply is announced afterwards, not lost.
- Agent message size: none of the 3,940 Orchestrator agent messages exceeds the 12 KiB text bound, and no assistant row exceeds the 256 KiB line bound.
- Tool calls and tool output stay hidden by decision (`console-chat-complete-transcript`); wake digests and loop runs are folded Nogging rows since TASK-CX4-001.
- A Planner or Lead conversation opens from the same view (the selector in the overflow menu, running ones first) and takes a reply (TASK-CAG-002). A Planner's or Lead's question dialog stays answered at the terminal, by decision.
- The composer refuses a text that starts with `/` or `!`. The transcript shows no `/orchestrate takeover` ever sent, and the only slash commands the Product Owner used are `/compact` (6) and `/loop` (4, a frozen feature). So there is no evidence of need, and nothing is planned.

## Decisions

### Decision 1: The sender rule decides on the text as it is shown

`user_sender` (`scripts/lib/console_api_chat.py:162-172`) strips only whitespace before it looks for `[nogg `, an injected instruction block or harness tags; `paste_sender` (`:232-248`) and the Codex and Pi adapters (`:394-422`) use it. Hidden characters (Unicode categories Cc, Cf, Zl, Zp, the one rule of `scripts/lib/hidden_chars.py`) are removed only later, for display, in `_safe_text` (`:115-125`). Reproduction with the shipped adapters: `"\ufeff[nogg wake x]"`, `"\u200b[nogg wake x]"` and `"\u200b<system-reminder>a</system-reminder>"` all resolve to `owner` in a Claude user row, and the same holds for a Codex `user_message` and a Pi user message. The view then shows `[nogg wake x]` labelled as the owner.

The adapters remove hidden characters, keeping line feeds and tabs as the display does, before each sender decision: the paste-tag skip, the injected prefixes and the harness-tag check. The text that is returned and shown is unchanged by this step; it is cleaned for display as before. So the rule and the reader see the same text, and a character the reader cannot see cannot move a row to the owner. A text that is only hidden characters is empty and yields no message, as an empty text does today. Assistant rows are never reclassified.

### Decision 2: A stopped runtime is named, not passed off as the agent

Claude Code records a runtime error as an assistant row with `"model": "<synthetic>"` and `"isApiErrorMessage": true` (transcript line 108874, 2026-12-16T04:03:10Z, "Login reached its time limit · Please run /login"). `claude_message` (`console_api_chat.py:359-391`) treats it like any reply, so the chat shows it as the Orchestrator's message. The transcript holds 20 such rows: 15 login expiries and 5 usage limits. The session event log holds ten `turn_error` events with `authentication_failed` for 2026-12-16. Separately, the session list reports the statuses `limit` and `needs_input` (`scripts/nogg:3416-3422`, `scripts/lib/console_api.py:22`). The chat shows a line only for `working` (TASK-CX4-004, `console/web/chat.js:294`), and for `needs_input` only together with an open question dialog (`:270-275`).

- The Claude adapter gives a row flagged as a runtime error the message kind `runtime`. Its sender stays the agent, so the newest-agent-message read, the unread marks and the reply notification still announce it: the Product Owner must learn that the Orchestrator has stopped. The view draws it as a runtime notice, with a label that names the runtime (for example "Claude-Laufzeit") and a distinct calm warning style, not as the agent's reply bubble. Codex and Pi adapters are unchanged.
- The line of TASK-CX4-004 takes two more statuses. For `limit` it says that the agent has reached a usage limit. For `needs_input` with no open question dialog it says that the agent waits for a confirmation at the terminal, with a link to the session page. Both follow the same rules as the working line: from the same status source, never an extra transcript read, announced once, not a message, not unread, not a send confirmation, nothing for an unknown status. An open question dialog keeps its own line, unchanged.

Considered and rejected: answering such a dialog or running `/login` from the Console. The first sends keys into a runtime dialog, which stays out of scope. The second needs a browser sign-in on the host.

### Decision 3: In a Planner or Lead conversation, only the Console's own messages are the owner's

The sender rule shows every user-role text that is not machine-shaped as the owner (`console_api_chat.py:162-172`). In the Orchestrator conversation that is right, because every Nogging delivery there starts with `[nogg ` and the Product Owner types at the terminal and through Remote Control as well as in the Console. In a Planner or Lead conversation, though, the user-role texts are mostly written by the Orchestrator or the dispatcher, through kickoffs and `nogg session send`. Of 100 owner-labelled rows in the 60 newest Pi transcripts, 28 start "You are in your worktree", 47 are allocation or claim instructions, 10 are "Nogging dispatcher:" notes and 8 start "Orchestrator". The chat labels all of them "Du".

Changing what the Orchestrator and the dispatcher send would touch dispatch, which is frozen. The Console instead uses what it already records. Every Console send leaves a receipt under the Console's chat-send state with the target session, the conversation and the SHA-256 of the text (`scripts/lib/console_chat_send.py:149-152`).

- For a Planning or Lead conversation (and a specialist), the read shows a user-role text that the sender rule would call the owner's as the owner's only when its digest matches a receipt of a delivered, queued or unverified Console send to that session and conversation. Any other such text gets the sender `input`. The view labels it "Eingabe" and describes it as not sent from this Console. It renders like an owner message, but in a neutral style. It is never shown as "Du".
- To make the match robust against runtime whitespace, new receipts also hold the digest of the normalised text: line endings unified, outer blank lines and spaces removed, as the transcript adapters shape the text. Matching uses that digest, and falls back to the exact digest for older receipts. A receipt never holds the text.
- The read is bounded: it considers at most the 500 newest receipts, and a receipt store that cannot be read gives no matches. Both fail closed: a text is never shown as the owner's without a match. Machine-shaped rows stay system rows, as before.
- The Orchestrator conversation keeps today's rule. The unread marks and the newest-agent-message read are unchanged, because they count agent messages only.

### Decision 4: Nothing is left out or cut without a mark

The adapters skip every transcript line above 256 KiB (`console_api_chat.py:30`, `:475`) and read only `text` content (`:102-111`). In the Orchestrator transcript, 7 owner rows carry pasted screenshots: 6 of them are 288 KB to 1.6 MB long because of base64 image data and never appear (2026-10-30 to 2026-12-16). The seventh shows its text with no sign of the image. Stripping the image data leaves 883 bytes for the largest. `_safe_text` cuts a text at 12 KiB with no mark (`:123`). In the whole transcript that affects 52 Nogging rows and one owner row.

- A line above the line bound and at most 8 MiB is read whole when it is needed. The inline data of image blocks (Claude and Pi `image`, Codex `input_image`) is dropped by one linear scan before parsing. If the rest fits the line bound, the row is parsed as usual, and each message gains the number of its images, at most 20. Snapshot, page and resume reads keep their byte budgets. A snapshot or page boundary that cuts such a line reads back to the line's start within the 8 MiB bound, so the message appears once and is never lost between a snapshot and its older page. A line that still does not fit stays out, as tool output does today.
- The view shows a compact note under the message text, "1 Bild" or "n Bilder", or the note alone when there is no text. Images themselves are not shown, and no image data reaches the Console.
- A message text cut at the 12 KiB bound carries a mark, and the view ends it with a short "gekürzt" note. The bound is unchanged.
- The unread read is unchanged: image rows are owner rows and never move the newest agent message.

## Risks / Trade-offs

- [Risk] Decision 3 shows the Product Owner's own terminal input to a Lead as "Eingabe". → Accepted: the label is honest about its source, and the Product Owner's Console messages, the goal's path, show as "Du".
- [Risk] Reading over-long lines costs time on large transcripts. → Only lines that are needed for the current read are read whole, within the existing scan budgets and the 8 MiB bound; nothing else is parsed.
- [Risk] A runtime notice could be mistaken for a Console error. → It sits in the conversation at its time, names the runtime, and never covers the screen; Console errors stay in their compact notice area.
- [Trade-off] Each Decision is kept small for its review; Decisions 1 and 3 change the sender, a trust signal, and are tagged security.
