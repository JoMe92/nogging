# Design: mobile Console around chat and owner decisions

## Context

The Console already has authenticated, bounded, read-only Claude and Codex
orchestrator transcripts, a shared attention feed, a four-entry phone bar, and
an existing owner/device authorization boundary. The screenshots from Chrome
on Android show the current experience: chat is a small link on the session
page, session details expose an empty intervention box, and the Overview
counts old internal worktree restart notices as owner actions. The Planner also
places device management and long helper text in the main draft list.

This plan changes the browser presentation and route selection only. Existing
read APIs and any supported write actions retain their current authentication,
grants, audit and refusal behavior.

## Decisions

### 1. Start on the recorded orchestrator conversation

The root route and `#/chat` open the current recorded Orchestration Agent
conversation through the existing read-only sessions and chat reads. A named
`#/chat/<name>` deep link continues to select that recorded conversation. If
there is no recorded conversation or the transcript is unavailable, show a
plain empty or unavailable state; do not launch a session or offer sending.

The phone bar is `Chat`, `Wartet auf dich`, `Arbeit`, `Mehr`. Chat opens the
conversation, Wartet auf dich opens the owner waiting list, and Arbeit opens
Features. Detail routes keep their parent current: a session page belongs to
Arbeit, while any chat route belongs to Chat. More opens the secondary
destinations, including Planner, Design, Settings and Devices. The theme
control also lives under More. Planner keeps private drafts only; device
management moves to Devices and reuses the same existing owner routes and
checks. Desktop destinations and existing deep links remain available.

### 2. Make the waiting list answer “what needs the owner?”

Use the existing attention and delivery reads. Present only current owner
decisions, pull requests that need review, and failures that still need an
owner. Do not display internal launch steps such as “restart needed in
worktree”, resolved work, or superseded/stale signals from stopped sessions.
Collapse repeated records into one row per Bead while retaining its distinct
current owner actions. Use a short role or purpose label instead of a session
identifier. The phone navigation count equals the visible, non-dismissed rows.

Dismissal is local to this Console browser. It hides the selected record across
refreshes until the source record changes; it writes nothing to the server or
to a Bead. Filtering, grouping and dismissal are presentation rules only. The
`nogg api attention` producer, signals, wake, dispatch, loops and session-wake
behavior do not change.

### 3. Keep the session page useful and safe

When no supported session action is available, omit the “Intervene in this
task” panel. When an existing authorized action is available, retain its
current grant, ownership, authentication, audit, confirmation and refusal
checks without changing its routes or effects. Show a short session label in
the phone heading rather than the full session identifier.

On phones, use a compact header, move theme selection into More, and put
secondary explanations behind short accessible disclosures. Chat, the waiting
list and session status fit the 360 × 800 CSS-pixel viewport without a tall
navigation stack. Maintain the design system's 44 px targets, focus indication,
safe-area behavior, both themes, and reduced-motion behavior.

### 4. Use one German-first message table

Every Console-owned interface string—navigation labels, headings, statuses,
helper copy, errors, empty states, accessible names and dynamic status wording—
comes from one shared message table. German is the default catalog; a missing
German entry falls back to English. Labels for session and Bead identifiers,
transcript text, task titles, pull request titles and other source data remain
data and are not translated. Wording uses short, plain status terms; for
example, a blocked signal is shown as “Blockiert”, and pausing updates says
that only this page stops reading.

The catalog is rolled across route groups in dependent, test-backed tasks.
There is no second catalog or route-local translation table.

### 5. Sequence future sending after this read-side restructure

The existing read-only transcript task `TASK-CCH-002` is already closed. The
separate deferred send task is `TASK-PPR-006` (`SPEC-n13e`) in
`pi-orchestrator`. Keep its task definition unchanged and add a Beads blocking
edge from it to the final mobile-experience task. That edge sequences any
future sending implementation after all mobile navigation, owner-waiting and
German interface tasks. This change plans no message sending, voice or
Researcher role; those remain subject to Product Owner decisions.

## Task dependency contract

- `TASK-CMF-002` and `TASK-CMF-003` depend on `TASK-CMF-001`.
- `TASK-CMF-004` depends on `TASK-CMF-001`, `TASK-CMF-002` and
  `TASK-CMF-003`.
- `TASK-CMF-005` depends on `TASK-CMF-004`.
- `TASK-CMF-006` depends on `TASK-CMF-005`.
- `TASK-CMF-007` depends on `TASK-CMF-006`.
- `TASK-PPR-006` depends on `TASK-CMF-007` through an explicit Beads edge.

## Risks

- A presentation filter could hide a genuine owner decision. Keep source facts
  intact, test resolved, stale and active cases, and never dismiss on the
  server.
- A German catalog can miss dynamic copy. Test the primary routes in German
  and test the English fallback for an absent message.
- Moving device management could accidentally change ownership behavior. Keep
  the existing owner API and security checks and cover pairing and revocation
  in the existing security tests.

## Non-goals

No change to the attention or signal producer, wake, dispatch, loops, session
wake, authentication, existing write routes, grant policy or audit records. No
message sending, voice, microphone, speech service, device enrollment flow
change, or Researcher role.
