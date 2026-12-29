---
name: nogging-ui
description: Help design or implement a screen, form or stylesheet using the project's components, states, accessibility and layout conventions.
---

# UI work: build on what is there

For advice, suggest checks without editing. Implementation and evidence steps are for
the authorized Lead on a claimed Bead (`nogging-lead-workflow`).

## Before you change anything

1. Read the task line and the spec text it names; the screen it describes is the whole slice.
2. Find what the project already has: components, style files, design tokens (colours, spacing,
   type, radii), icons and copy. Search for a near neighbour of what you build and read it.
3. Reuse them. A new component, colour or spacing value needs a reason in the commit message.
4. Add no dependency the task does not name. A missing library is a discovery, not an install:
   `./scripts/nogg bead discovery <id> "<what is missing and why>"`.

## While you build

- Cover four states for every piece of data on screen: **empty**, **loading**, **error** and
  **long-content** (a name, a list or a message far longer than the sample).
- Check two viewports: **narrow** (a phone, about 360 px wide) and **wide** (a desktop, 1440 px or
  more). Nothing may overflow, overlap or hide behind something else.
- Keep the keyboard working: every action reachable with Tab, a visible focus mark, Enter and
  Escape doing what a user expects, no focus trap.
- Keep labels: every input, button and icon-only control has an accessible name, and an error says
  which field and what to do.
- Put a test beside each state and each behaviour you add (see `docs/testing-policy.md`);
  `./scripts/nogg test changed` while working, `./scripts/nogg test commit` before each commit.
- Before a long or hard-to-reverse step: `./scripts/nogg bead progress <id> "<done, next>"`.

## Done when

- The change reuses existing components, styles and tokens, or the commit says why not.
- The four states and the two viewports work, by test or by a screenshot you took.
- Keyboard use and labels still work.
- The evidence note reports visual checks and gaps. `nogging-design-review` can help.
- `./scripts/nogg test commit` passed, and no dependency was added without the task naming it.
- The evidence note names the checks that ran and anything open:
  `bd update <id> --append-notes "<checks that ran, anything open>"`.
