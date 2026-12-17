# Share the Console's identifier patterns and the chat view's read state, split the alignment controller out of the chat panel, and guard every sender lookup

## Why

An architecture review of the Console web client and the Console API
(standing order of 2026-12-15, run while nothing was startable) found the
same Bead-id, change-name and session-name patterns copied into up to
eight `scripts/lib/console_*` modules, the device's chat read state
(cursor keys, stored-cursor parsing) written twice in `console/web`, a
519-line chat panel closure that carries a self-contained latest-message
alignment controller, and seven per-sender lookups in the chat view that
skip the own-property guard the history already uses. The API docs put the
"digest match is not proof" caveat before the last part of the sender rule
it qualifies. Each change here keeps behaviour as it is.

## What Changes

- Every chat-view lookup of a sender's rules goes through the guarded
  lookup the history already has; the unknown-sender tests cover
  `constructor` and the other inherited names; the `docs/console-api.md`
  caveat moves after the whole sender rule.
- The device's chat read state (cursor and baseline keys, the stored-cursor
  parser, the cursor write and its listeners) lives in one small module
  that the chat view and the unread marks both import.
- The latest-message alignment (frame pairs, the font wait, the generation
  token and the reader's scroll intent) becomes its own module with unit
  tests; the chat panel calls it.
- The Console API modules take the Bead-id, change-name and session-name
  patterns, the change and task label prefixes, the label reader and the
  one shared address pattern from one module instead of copies.

No new feature; no change to what an API answers, what a send accepts,
what the view shows or what the device stores. Dispatch, loops and session
wake are untouched.

## Capabilities

No new or modified requirements: every task is a behaviour-preserving
refactor proven by the existing suites plus focused new tests. Specs are
deliberately skipped.

## Impact

`console/web/chat.js`, `console/web/chat-history.js`,
`console/web/chat-unread.js`, `console/web/views/chat.js`, two new
`console/web` modules, `console/test/chat.test.js`, `docs/console-api.md`;
`scripts/lib/console_*.py` (twelve modules), one new
`scripts/lib/console_ids.py`, `bin/lib/manifest.js`, `package.json` (file
list). No API, schema, config or dependency change. No change to
`scripts/nogg`.
