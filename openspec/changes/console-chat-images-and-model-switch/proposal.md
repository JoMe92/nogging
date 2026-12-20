# Console chat: images, model switch, new sessions and a bubble overflow fix

## Why

The Product Owner (PO) works remotely through the Console's chat with the orchestrator. On
2026-12-20 the PO named four gaps:

1. The PO cannot share a photo or a screenshot from the phone with the orchestrator.
2. Changing the orchestrator's model needs a terminal.
3. The "+" only opens the Festhalten capture sheet. The PO cannot start a new chat session next to
   the orchestrator from the Console, for example on Codex.
4. A bug, shown on a PO phone screenshot: chat bubbles and their text run past the right screen edge
   and are cut off.

## What changes

- **Images in the orchestrator chat** ([security]). The orchestrator composer gets an attach button
  for up to four photos or screenshots per message. The browser scales each image down and
  re-encodes it, which drops its metadata. The Console checks type, size and dimensions, removes any
  metadata that is left, and stores the image privately under the Console state directory. Images
  are never served back, to anyone. `nogg ticket chat-send` delivers each image to the orchestrator
  session as one line that names the file's absolute path, which the orchestrator reads with its
  file tool. Images that were never sent, and images older than their retention, are removed. The
  transcript shows a sent image as an "Bild angehängt" chip, not as a path.
- **Orchestrator model switch** ([security]). `nogg orchestrator model` shows the current choice and
  the allowed ones: the orchestrator agent's three resolved tier rows from `nogg models`.
  `--set <tier>` or `--set default` records a new choice in the orchestrator's canonical state and
  applies it by restarting the orchestrator into its exact conversation. The conversation's ⋯ menu
  offers the same switch as one confirmed, audited Console action. Nothing edits
  `.nogging/model-selection.json`, `.nogging/config.json` or the routing file, and no credential
  goes on a command line.
- **A new session from the Console** ([security]). The "+" sheet gets a sixth outcome, "Neue Sitzung
  starten", on an enrolled device. It starts one Planner session through `nogg session launch
  --role planning` with the agent (Claude, Codex or Pi) and the tier the PO picked, on the planning
  role's normal profile and never with `--full-access`. The PO's text becomes its first message. The
  session appears in the switcher and the agent sheet like every Planner. The conversation's ⋯ menu
  can stop a session the Console started. Live Console-started sessions are capped.
- **Bubbles stay on screen** (bug fix). At phone widths no chat message, owner bubble, agent message,
  code block, table or link reaches past the right edge. Only code and table boxes scroll sideways,
  inside themselves.

## Out of scope

- Dispatch, loops and session wake are under the feature freeze and get nothing here. Nothing in
  this change starts, wakes or nudges a session on its own. The design lists the ideas that would
  need such a feature as proposals.
- No Researcher role. That role is not approved.
- No release, and no change to external settings: Tailscale, the user-level runtime configuration,
  provider logins.
- Images in Planner or Lead conversations, image previews served back from the server, a model
  switch for Planner or Lead sessions, and other later ideas stay proposals in the design.

## Impact

- `console/web`: composer, "+" sheet, conversation ⋯ menu, chat styles, messages.
- `console/server`: an image upload route and store, the chat-send body, two new actions.
- `scripts/nogg` and `scripts/lib`: chat-send image delivery, `nogg orchestrator model`,
  `nogg ticket orchestrator-model`, `nogg ticket session-start` and `nogg ticket session-stop`.
- `.nogging/launch-prompts/orchestrator.md`: how to read an attached image.
- Docs: `docs/console.md`, `docs/security-model.md`, `docs/operating-model.md`,
  `docs/configuration.md`, `docs/commands.md`.
- Specs: `console-chat`, `console-mobile-experience`, `orchestration-agent`.
