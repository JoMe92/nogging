# Design

## Context

`console/web/chat.js` is 665 lines; its session-status and question helpers near lines 96–161 are used by `console/web/views/chat.js`, independently of the transcript panel. Earlier architecture improvements extracted time presentation and transcript rows; neither seam is repeated here. `scripts/lib/console_api_chat.py` is 993 lines and security-sensitive; it is not part of this bounded frontend change.

## Goals / Non-Goals

Isolate the existing session-status and unanswered-question presentation, keeping the exact DOM, session links, accessible announcements and behavior. Do not change transcript rendering, timestamps, panel state, session selection, sender identity, authorization, send or receipts.

## Decisions

Move the open-question decision, question line, session lookup and working/status line into one dedicated chat-status module. Preserve the existing exports from `chat.js` so current consumers keep working; avoid import cycles. Include the asset in the installed Console wherever required. A single focused move is preferable to a risky whole-panel rewrite.

## Risks / Trade-offs

- Session identifiers appear in links: preserve URL encoding and all existing eligibility and access checks; require security review.
- Status announcements might repeat or disappear: retain and exercise existing transition, question and accessibility tests.
- A packed installation might omit the new module: verify that an installed Console loads it.

## Migration Plan

No data migration; roll back the refactor as a unit if needed.
