# Console chat UX

> **Withdrawn 2026-12-22 by change `t3-remove-console`** (stage 2 of the T3 rebuild, epic SPEC-9nrk5). The Product Owner ordered the Console and the dashboard removed, so the remaining tasks are void and this change is archived without applying its spec deltas. Its open Beads are named in `t3-remove-console/design.md` for the operator to close.

## Why

The Product Owner's goal (2026-12-13) is to operate the Orchestrator through a Console chat that feels like the Claude or ChatGPT phone app: messages arrive without being missed, sender and conversation boundaries stay clear, unread messages are marked, and scrolling feels natural on desktop and phone.

The initial diagnosis found these concrete gaps:

- The home route already opens Chat, but the desktop navigation hides its Chat destination.
- The Orchestrator session and transcript are present in a read-only API check. The live browser page returns its shell, while unauthenticated session and chat reads report that login is required. The owner's login and device-enrolment state were not inspected.
- The Console unit is not installed and tailnet HTTPS through Tailscale Serve is disabled. A direct non-loopback HTTP address serves the shell; HTTPS phone access remains an operator prerequisite. The Console sets Secure cookies when the Serve host is configured, so the current HTTP path does not use a Secure session cookie.
- Chat already shows first/latest summaries and unread state, but it has no session switcher or message times. The reader keeps at most the latest 100 messages locally, and the composer sits below the transcript after Reply and step-up.

No transcript message text or login credentials were used in the live check. The API transcript source exists; the browser's authenticated path and device state remain to be verified in acceptance.

## What Changes

- Keep the existing confirmed-message privacy fix and enrolled-phone acceptance tasks, including transient standard-input delivery and no plaintext in persisted records.
- Make Chat visible in desktop navigation and keep it as the home view on desktop and phone.
- Explain login, phone HTTPS, empty transcript, missing device and transcript-read errors as distinct states with a useful next action.
- Let the owner switch among existing recorded Orchestrator, Planner and Lead chats.
- Show timestamped message bubbles, first/latest boundaries, an unread divider and jump controls.
- Make older transcript history retrievable in bounded pages and recover cursor gaps before marking messages read.
- Keep the composer reachable while preserving the existing enrolled-device, step-up, confirmation and send checks.
- Record unsigned screenshot-based acceptance for desktop and phone layouts using synthetic or redacted conversation content.

## Capabilities

### Modified Capabilities

- console-chat — ephemeral confirmed-message delivery plus desktop visibility, session selection, complete navigable history, timestamped message presentation and a reachable but still protected composer.

## Impact

Console routes, shell navigation, chat read API and transcript adapters, browser chat rendering, and their rendered UI and API tests. Update the Console user guide for access states and the new chat interactions. The change does not configure Tailscale Serve or alter any other external setting.

## Constraints

Keep all existing chat send protections unchanged. Do not add a Researcher role or speech output. Do not change dispatch, loops, session wake or Inbox behavior. Phone acceptance depends on the operator's separately pending tailnet-only HTTPS Serve setup and enrolled device; implementation tasks do not enable either.
