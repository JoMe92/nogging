# Console chat for supervised agents

## 1. Read-only agent conversations

- [ ] TASK-CAG-001 [complex] [security] [~850 loc] Read supported Claude and Codex conversations for every supervised agent role in the Console.
  From the Agents list and a supported session page, open the selected recorded session's conversation for Orchestrator, Planning, Lead or specialist roles. Bind each read to that session's recorded runtime identity and working directory; return bounded, resumable messages in the common chat shape, preserve unread state per session, and render content as inert text. Show an unavailable state without raw transcript data for unsupported or mismatched sources. Document the supported roles, runtime limits and read-only boundary in `docs/console.md` and `docs/console-api.md`. Do not add a composer, session control, terminal scraping, transcript search, dispatch, loops, session wake, inbox, sending, or speech behavior.
  Tests: small (eligibility of recorded roles, exact transcript identity matching, unsupported and mismatched source refusal, cursor isolation and text sanitization); medium (authenticated Console reads for Lead, specialist and Planning fixtures, reconnect after a bounded gap, chat navigation from a supported session, unavailable state for unsupported runtime, unread state stays per session, and no session action is sent).
  Check: scripts/lib/console_api_chat_test.py; console/test/chat.test.js; console/test/session.test.js; scripts/console-chat.test.sh.
