# Tasks

## 1. Images for Planners and Leads

- [x] TASK-CAI-001 [complex] [security] [~450 loc] Images in a running Planner's or Lead's chat reach it as a private, git-ignored copy in its own worktree; see design Decision 1. Tests: small (copy, prune, composer, prompts); medium (chat-send delivery and refusals in a temporary repository). Check: `scripts/lib/console_chat_send_test.py`, `scripts/lib/console_chat_send_cli_test.py`, `console/test/chat.test.js`, `scripts/instruction-budget.test.sh`, `scripts/package-manifest.test.sh`.

## 2. The PO's own images, shown again

- [x] TASK-CAI-002 [complex] [security] [~550 loc] The uploading device sees its own sent images again through an authenticated read; all else gets "not found"; see design Decision 2. Tests: small (index, restart ageing, thumbnail view); medium (read route refusals, no other route serves images). Check: `console/test/chat-images.test.js`, `console/test/server.test.js`, `console/test/policy.test.js`, `console/test/chat.test.js`, `scripts/package-manifest.test.sh`.

## Dependencies

- TASK-CAI-001 and TASK-CAI-002 are independent: a worktree copy keeps the stored image's id in its file name, which the existing chip rule already matches. Both touch `console/web/views/chat.js` and `docs/console.md`, so the second Lead rebases before merge; that is not a blocker.
- Neither task changes dispatch, loops or session wake. Each needs a read-only security review before merge.
