# Design

## Context

`console/web/chat.js` has 752 lines. Lines 83–140 and 164–180 build bylines, folded system and first-message rows, and regular transcript rows; the panel beginning at line 255 owns history, scroll and interaction. The time formatting extracted by architecture-improvements-19 remains separate. These renderers pass message cursors to callbacks and display trusted sender classifications, so the move merits security review.

## Goals / Non-Goals

**Goals:** Isolate existing row rendering while keeping the panel as owner of state and callbacks; retain the exact visible and accessible behavior.

**Non-Goals:** No changes to sender classification, authorization, send or receipt handling, cursor identity or persistence, Markdown sanitization, timestamps, polling, CSS or localized strings.

## Decisions

Move the byline, regular, system and first-message DOM construction and their private presentation helpers to a dedicated chat row module. Pass state and callbacks explicitly; leave pending-send rendering and all panel state in the original component. Reuse the existing safe text and Markdown rules without creating an import cycle; preserve existing public imports. Ensure installation includes the module. This bounded seam is preferable to moving the entire panel or altering the already-extracted time module.

## Risks / Trade-offs

- Cursor or sender behavior could drift during a move → retain existing component tests and exercise folding, labels, unread and callbacks with representative messages, including untrusted text.
- An installed Console could miss the module → verify the packaging path using the existing packed Console check.

## Migration Plan

No data migration. Deploy and roll back the refactor as one commit series; no public interface changes.
