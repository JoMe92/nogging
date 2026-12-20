# Console chat hub: review follow-ups and the last small gaps

## Why

The Product Owner (PO) goal of 2026-12-13 is that the Console becomes the chat hub for every agent.
The images and model-switch work (`console-chat-images-and-model-switch`,
`console-chat-images-for-agents`, the "+" sheet fix SPEC-bsfp2) is merged. The orchestrator's security
reviews left small, concrete follow-ups, and a read of `docs/console.md` and the chat views against the
hub goal (read every orchestrator message, a clear sender, unread marks, smooth scrolling) found one
more gap. Everything else on that list is already built and specified.

## What changes

- **Model switch, restart window** ([security], SPEC-rpiyt). `nogg orchestrator model` holds
  termination signals during the stop-to-start window by blocking them in its own process; every
  program it starts inherits that block. It defers them in itself instead.
- **Model switch, browser answers** ([security], SPEC-rpiyt). The restart and choice-table error texts
  of nogg reach the browser unmapped. They become fixed words, and every refusal reason has a test.
- **Own image read** ([security], SPEC-hc6ur). A read of the PO's own image tidies the whole image
  folder each time; it tidies at a bounded pace instead and never serves an expired image. Stale
  `.index-*.tmp` files are removed, a failed index save is logged, and `policy.test.js` keeps only
  the header-merge assertion.
- **Images in worktrees** ([security], SPEC-dhz4v). A copy in a Planner's or Lead's worktree is
  pruned only by the next delivery. `nogg session stop` removes the stopped session's copies.
  Worktree cleanup already removes the folder with the worktree (`git worktree remove` takes ignored
  files), so no new path is added there.
- **Selected state in sheets** (SPEC-bsfp2). The conversation switcher marks the current entry only
  with a tint barely different from its panel, and the phone map/list toggle only with a border and
  bold. Both get the filled style the "+" sheet chips got. The model sheet already names its current
  choice in text and gets the same fill. No other sheet has the problem.
- **Smooth follow and reduced motion.** The chat follows a new message with a smooth scroll even when
  the system asks for reduced motion, which `docs/console.md` promises for sheets only. It scrolls at
  once under that setting.

## Not in this change

- Dispatch, loops and session wake (feature freeze). Nothing here touches them.
- A Researcher role, speech output and a local recognizer wait for the PO.
- An unread count in the tab title or on the installed app's icon. A background tab does not poll,
  so it needs a push-driven badge: a feature decision for the PO, not a gap.
- The "Du" label stays a display hint, as `docs/console.md` documents.

## Impact

- Specs: `console-chat` (four ADDED), `console-mobile-experience` (one ADDED), `orchestration-agent`
  (one ADDED).
- Code: `scripts/nogg`, `scripts/lib/console_chat_image_copy.py`, `console/server/actions/orchestrator-model.js`,
  `console/server/routes/orchestrator-model.js`, `console/server/chat-images.js`,
  `console/server/routes/chat-images.js`, `console/web/chat.js`, `console/web/views/chat.css`,
  `console/web/views/graph.css`.
- Docs: `docs/console.md`, `docs/console-api.md`.
