# Design: Console chat UX

## Context and diagnosis

The Product Owner wants the Orchestrator to be operable through a polished chat on desktop and phone, with no missed messages and a familiar mobile-app reading experience.

Code review and a read-only live check establish the following:

- The route for the home address already selects Chat. The desktop rail omits Chat because its navigation entry is classified as phone-only; the phone bar includes it.
- A recorded Claude Orchestrator session and transcript are available through the read-only chat API. The live Console shell returns successfully, but unauthenticated session and named-chat API requests return login-required. The owner's browser login, enrollment and step-up state were not inspected.
- The Console unit is not installed, and Tailscale Serve is disabled. A direct non-loopback HTTP address serves the shell. The Console only marks its session cookie Secure when a Tailscale Serve host is recorded. Do not treat this as an implementation-side task to enable networking; phone access still requires the operator's approved HTTPS setup.
- The current Chat view has first/latest summaries, unread count and a divider. It selects the latest available Orchestrator transcript at the landing, but it has no chat-level switcher, does not render message times, and puts Reply below the transcript after step-up. It follows new messages only on a phone when the reader is already at the bottom.
- The browser retains only the latest 100 messages. The server provides resumable cursors and a bounded snapshot, but there is no history paging UI. The common message contract has sender, text and cursor, but no source timestamp.
- Chat loading, empty and unavailable states exist. A failed initial session list becomes a generic empty/error message, and transcript refresh has no direct Retry control.

The browser-level API check was made without credentials: both session-list and chat reads returned login-required. The live CLI read confirmed the transcript identity and a 63-message window, but no message content was inspected for this plan. No login code was redeemed, no device state was read, and no message was sent.

## Specialist design reviews

The read-only architect review confirmed the navigation and access findings, noted that the transcript source is live while the authenticated browser path is unverified, and recommended separating history recovery from presentation. It also confirmed that source timestamps require adapter and API work, not only styling.

The read-only ui-ux-designer review recommended a clear desktop Chat destination, a session switcher for existing recorded Orchestrator, Planner and Lead conversations, sender-aligned bubbles with timestamps, visible first/latest boundaries, a sticky unread and jump-control area, a composer dock that remains behind Reply and step-up, distinct connection and empty states, accessible focus and contrast, and synthetic or redacted content for screenshots.

## Goals / Non-Goals

**Goals:**

- Make the Orchestrator conversation easy to find and the default Chat experience.
- Let the owner switch among existing recorded Orchestrator, Planner and Lead chats without starting a session.
- Keep every recorded message reachable in order, even after a long gap, a bounded snapshot or reconnect.
- Make sender, source time, first/latest boundaries and unread position easy to scan.
- Keep navigation and reply controls reachable on a phone and by keyboard.
- Make access, empty, loading, offline and source-error states distinct.

**Non-Goals:**

- No new session role, including Researcher, and no new provider or transcript source.
- No change to device enrolment, login, step-up, CSRF, same-origin, message confirmation, idempotency, target checks, readiness checks, audit or single-attempt delivery.
- No external settings change, Tailscale Serve enablement, public listener or Funnel.
- No speech output, dispatch, loops, session wake or Inbox behavior.

## Decisions

### 1. Chat is a first-class home destination

Keep the existing Chat home route and default Orchestrator selection. Show Chat in the desktop rail as well as the phone bar. If no recorded Orchestrator transcript is available, keep the page in Chat and explain that no conversation is available; never launch a session to fill the page.

### 2. Access problems are not empty conversations

A login-required response returns the owner to login and preserves the selected Chat route for return after login. A non-loopback HTTP page explains that phone access requires the operator's Tailscale HTTPS Serve setup. Local loopback use remains available. An empty transcript, missing recording, unsupported source, login requirement, offline refresh and read failure each get a distinct status and an appropriate retry or next step. Do not change authentication, cookie or send authorization rules.

### 3. Switch only among recorded conversations

The landing defaults to the latest available recorded Orchestrator conversation. A visible selector lists only recorded Orchestrator, Planner and Lead sessions that can be read. Selecting one changes the transcript in place and keeps unread cursors scoped to that session. No selector action starts, resumes or sends to a session. Existing specialist transcript links remain governed by their current behavior but do not add another role or change the requested switcher scope.

### 4. Recover complete history before advancing read state

Keep the API bounded. Add cursor-based pages toward older messages and keep resumable polling for newer messages. When a reconnect reports a reset or gap, fetch the missing page range before advancing the local read cursor. Deduplicate by the existing message cursor and preserve order. Every message present in a supported recorded transcript remains reachable by paging; if a source cannot be read, show an error instead of silently advancing past it.

### 5. Render a readable, timestamped conversation

Extend supported transcript adapters with the source timestamp where available and carry it in the common message contract. Render owner and agent messages as distinct text-only bubbles with sender and localized time. Keep a concise first/latest boundary summary, place an unread divider before the first unread message, and provide sticky Jump to start and Jump to latest controls. Use the existing design tokens, visible keyboard focus and accessible contrast. Preserve the current reading anchor when older or newer pages arrive; follow new messages smoothly only when the owner is already at the latest message.

If a transcript source has no usable timestamp for a message, label the time as unavailable rather than deriving one from file offsets or inventing a time.

### 6. Keep the composer reachable without bypassing step-up

Place the Reply area in a sticky chat dock that remains reachable while the transcript scrolls. Before step-up, show the existing Reply action and a clear reason; do not expose an active composer. After the owner completes the existing enrolled-device step-up, show the editable composer. Preserve explicit per-message confirmation and every existing server-side send check. A sent message spends the one-use grant, so the composer returns to the gated Reply state until the next step-up.

### 7. Make screenshots safe and reviewable

The unsigned acceptance captures desktop and phone layouts with synthetic or redacted conversation content. It shows the selected session, sender and time, first/latest boundaries, unread divider, jump controls, loading/empty/error states and the step-up-gated composer. It does not expose a real private transcript, login code, device identifier or network address. Leave Signed-off-by blank for the Product Owner.

## Task sequence and ownership

- TASK-CCU-001 keeps confirmed message text out of persisted send inputs.
- TASK-CCU-002 records the existing enrolled-phone send acceptance and remains unsigned.
- TASK-CCU-008 makes Chat discoverable on desktop and verifies the home route.
- TASK-CCU-009 explains login, phone transport, enrollment, empty and stale/error states; no external setup is performed.
- TASK-CCU-003 adds selection among existing recorded conversations.
- TASK-CCU-004 adds bounded history paging and cursor recovery.
- TASK-CCU-005 adds timestamped bubbles, boundaries, unread and jump navigation.
- TASK-CCU-006 keeps the protected composer reachable.
- TASK-CCU-007 records screenshot-based acceptance and remains unsigned.

The task dependencies serialize edits to the Chat shell and view. They are explicit Beads edges and do not arise from task-list order alone.

## Risks / Trade-offs

- Tailscale Serve remains an operator-owned prerequisite, so real phone login may be unavailable during implementation → show the precise access state and record unavailable acceptance rows honestly.
- A transcript adapter may lack a trustworthy time → show an unavailable label for that message; do not guess.
- Paging and polling can race → merge by cursor, recover gaps before advancing unread state, and test reconnects with messages beyond the page limit.
- A sticky composer can crowd a short phone viewport → account for the keyboard and safe area, allow the transcript to scroll independently, and test at narrow widths.
- Real chat text can contain private or hostile content → use inert text nodes and synthetic or redacted acceptance screenshots.

## Migration Plan

No persisted server format, auth setting or external configuration changes. Browser-local unread cursors keep their current session, runtime and conversation identity. If the common message contract gains source timestamps, older messages without timestamps remain readable with an unavailable-time label.
