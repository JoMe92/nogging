# Secure Console chat sending and voice input

> **Withdrawn 2026-12-22 by change `t3-remove-console`** (stage 2 of the T3 rebuild, epic SPEC-9nrk5). The Product Owner ordered the Console and the dashboard removed, so the remaining tasks are void and this change is archived without applying its spec deltas. Its open Beads are named in `t3-remove-console/design.md` for the operator to close.

## Why

The Console can read the Orchestration Agent conversation but cannot reply from a phone. The Product Owner approved tailnet-only HTTPS for phone access, a short step-up login on an enrolled device before sending, local speech recognition first, and cloud speech recognition only as an explicitly enabled fallback. The existing read-only chat boundary must become a deliberate, auditable send path without changing dispatch, loops, session wake or inbox behavior.

## What Changes

- Serve phone access through Tailscale Serve over HTTPS, restricted to the tailnet; never configure Tailscale Funnel or a public listener.
- Give the Console its own configurable Tailscale HTTPS port, defaulting to 8443, so a foreign app on port 443 does not block phone access; accept a verified empty Serve configuration and preserve every unrelated mapping.
- Let an enrolled device reauthenticate for a short period and send a confirmed text message to the selected supported orchestrator conversation, with bounded input, delivery status and an audit record that does not retain message text.
- Add local German voice dictation to the message composer. Use a German-capable local streaming recognizer supported by the Pi benchmark; do not save audio and never send a dictated message without the existing confirmation.
- Keep cloud speech recognition unavailable by default. If enabled later by the Product Owner, it remains a per-use opt-in fallback and receives only the current utterance.

## Capabilities

### Modified Capabilities

- `console-chat` — retain bounded transcript reading and unread state while adding secure, confirmed sending for supported Claude and Codex orchestrator conversations.

### New Capabilities

- `console-chat-voice` — dictate a draft locally without persisting audio or sending without confirmation.
- `console-phone-access` — reach the Console over tailnet-only HTTPS through Tailscale Serve.

## Impact

Console service setup, authentication and owner-device checks, chat actions and composer, local speech recognition, tests, and `docs/console.md` and `docs/security-model.md`. Console phone access uses its own HTTPS port and does not take over a root mapping on another port. The change does not add a public listener, Tailscale Funnel, automatic send on speech recognition, or changes to dispatch, loops, session wake or inbox behavior. Pi-specific Console sending remains in deferred TASK-PPR-006 and must use the same phone-access and step-up gates when resumed.
