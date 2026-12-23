---
name: nogging-design-review
description: Review a finished user-interface change from screenshots, by severity, and say so first when no browser or screenshot tool is available. Read it after UI work and before the evidence note.
---

# Design review: report only what you saw

For a Lead on one claimed Bead, after `nogging-ui`. It installs nothing: it uses a browser or
screenshot tool this session already has (a browser extension, a browser server the user
configured, or the project's own screenshot script).

## With a tool

1. Start the app the way the project documents it (its README, `package.json` scripts or
   `docs/`). Do not invent a start command; if none is documented, treat the app as not started.
2. Take screenshots of each changed screen in its states (empty, loading, error, long-content)
   at a narrow and a wide viewport. Save them in a scratch directory outside the repository.
   Screenshots stay outside the commit: never `git add` one.
3. Look at each screenshot, then report findings by severity, each with the screenshot it comes from:
   - **blocker**: unusable, content cut off or unreachable, a state missing, no keyboard path;
   - **major**: layout broken at one viewport, wrong token or component, a missing label;
   - **minor**: spacing, alignment or wording that differs from its neighbours.
4. Fix blockers and majors on this branch, take new screenshots and review again. Before a long
   step: `./scripts/nogg bead progress <id> "<done, next>"`.

## Without a tool, or when the app does not start

- **State it first.** Open the report with "no browser or screenshot tool was available" or
  "the app did not start: <exact error>".
- **Then review from the code only**: components, styles, tokens, state handling, labels and keyboard
  handlers, and mark every finding "from code, not seen".
- **List the visual checks not made**: each state and viewport you could not look at.
- **Never describe a screen you did not see.** No colours, positions or "looks fine" without a
  screenshot of it. A missing tool is a gap you report, not a reason to guess.
- A tool that is missing but easy to get is a discovery, never an install:
  `./scripts/nogg bead discovery <id> "<which tool, what it would check>"`.

## Done when

- The report starts with what could not be seen, if anything, and lists findings by severity,
  each tied to a screenshot or marked "from code, not seen".
- Every blocker and major is fixed, or recorded as a discovery with a note of why not.
- `./scripts/nogg test changed` passed after the fixes and `./scripts/nogg test commit` before the commit.
- The report is in the evidence note (`bd update <id> --append-notes "<report>"`), the screenshots
  are not in the commit, and `git status` shows none.
