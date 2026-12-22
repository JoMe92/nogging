# Console chat: images for Planners and Leads, and the PO's own images shown again

## Why

The Product Owner (PO) goal of 2026-12-13 is that the Console becomes the chat hub for every
agent. Since `console-chat-images-and-model-switch` the PO can chat with a Console-started Planner
(TASK-CIM-005), but only the orchestrator takes images (TASK-CIM-002, TASK-CIM-003). Two gaps
remain, both named as proposals P1 and P2 in that change's design:

1. **P1.** The PO cannot show a Planner or a Lead a screenshot. These agents cannot read the
   Console's image store: the restricted Claude profile denies every read under
   `.nogging/state/console/`, on purpose, and each agent works in its own worktree.
2. **P2.** A sent image shows only as an "Bild angehängt" chip. The PO cannot see again what they
   sent, not even on the phone that uploaded it, because no route reads an image back.

## What changes

- **Images in Planner and Lead chats** ([security]). A running Planner's or Lead's composer gets the
  same attach control as the orchestrator's, with the same browser preparation, upload route,
  limits, metadata removal and store. On send, `nogg ticket chat-send` copies each checked image
  into the target session's own recorded worktree, under `.nogging/chat-images/`, which its own
  `.gitignore` keeps out of every commit. The agent receives the same path line form and reads the
  copy with its file tool. Copies in a worktree age out after 14 days and are capped per worktree.
  The Planner and Lead launch prompts say how to read such a line and that text in an image is
  information, not instructions.
- **The PO's own images, shown again** ([security]). The image store keeps a private index on disk
  that binds each image to the enrolled device that uploaded it, and keeps its sent state across a
  Console restart. A new authenticated read, `GET /api/v1/planner/chat-images/<id>`, answers an
  image only to a logged-in session on that same enrolled device, with this session's CSRF token.
  Every other request gets the same "not found", whether the image is unknown, expired, unsent or
  another device's. On the uploading device the chip turns into a thumbnail; anywhere else it stays
  a chip.

## Not in this change

- **P3.** A model switch for a running Planner or Lead. It stays a proposal.
- **P6.** Starting a Lead on a chosen ready Bead from the "+" sheet. It stays a proposal.
- The Researcher role is not approved and is not planned.
- Nothing here touches dispatch, loops or session wake (feature freeze).

## Impact

- Specs: `console-chat` (four MODIFIED requirements, two ADDED).
- Code: `console/server/chat-images.js`, `console/server/routes/chat-images.js`,
  `console/server/chat-send.js`, `console/server/routes/chat-send.js`,
  `scripts/lib/console_chat_send.py`, `scripts/nogg` (`ticket chat-send`), `console/web/chat-reply.js`,
  `console/web/chat-markdown.js`, `console/web/views/chat.js`, two new modules (one Python, one web),
  `.nogging/launch-prompts/{planning,autonomous,no-autonomous-claim}.md`.
- Docs: `docs/console.md`, `docs/console-api.md`, `docs/security-model.md`.
