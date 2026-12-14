# Mobile Console around chat and owner decisions

- [x] TASK-CMF-001 [standard] [security] [~820 loc] Make Console conversations a focused, phone-first reading surface.
  Open the root route and #/chat on the existing read-only recorded orchestrator conversation, keeping named chat links and a safe empty state. Set the phone bar to Chat, Wartet auf dich, Arbeit, Mehr; keep route selection correct for session details and other deep links. Put Planner, Design, Settings, Devices and secondary views in Mehr, move the existing device panel out of Planner into Devices without changing its owner checks, and place the theme control in Mehr. Keep desktop navigation and existing server routes unchanged. Update docs/console.md with the route and navigation behavior.
  Tests: small (route selection, destination grouping, active parent for chat/session/Planner/device deep links, empty chat selection). Medium (phone navigation and device list on an authenticated fixture, existing pair/revoke refusals, preserved named-chat and Planner links).
  Check: console/test/routing.test.js; console/test/shell.test.js; console/test/chat.test.js; console/test/planner-owner.test.js; scripts/console-chat.test.sh; scripts/console-planner-owner.test.sh.

- [x] TASK-CMF-002 [standard] [~700 loc] Show only current Product Owner decisions, reviews and failures in Wartet auf dich.
  Use the existing read-only attention and delivery data. Hide internal restart steps, resolved work and superseded or stale signals from stopped sessions; group repeated records to one row per Bead, keep distinct current owner actions together, use role or purpose labels instead of session IDs, and let the owner dismiss a row in this browser until its source revision changes. Make the phone count match visible rows. Do not change any attention, signal, wake, dispatch, loop, or session-wake producer or API.
  Tests: small (eligibility, duplicate grouping, stable row keys, short labels, dismissal revision and visible count). Medium (refresh with active and stopped-session fixtures, one Bead represented by several sources, dismissal persistence and proof that source reads remain unchanged).
  Check: console/test/cockpit.test.js; console/test/overview.test.js; console/test/cockpit-server.test.js.

- [x] TASK-CMF-003 [standard] [security] [~480 loc] Remove dead session controls and make phone session details compact.
  Hide the intervention panel when no current authorized action exists. When an existing action does exist, retain its present authentication, owner verification, grant, confirmation, audit and refusal checks without adding or changing routes. Use a short purpose label instead of the full session ID in the phone heading, compact the header, and collapse secondary explanations so status and useful content appear above the fold at 360 × 800 CSS pixels. Keep 44 px touch targets, focus and reduced-motion behavior.
  Tests: small (panel visibility for absent and present actions, short label and plain status wording). Medium (phone session detail layout and keyboard access with both action states; existing action refusal remains unchanged).
  Check: console/test/session-intervention.test.js; console/test/session.test.js; console/test/touch-targets.test.js; scripts/console-intervention.test.sh.

- [x] TASK-CMF-004 [standard] [~750 loc] Add one German-first message table for the phone shell, Chat, waiting list and session details.
  Route every Console-owned label, status, helper, error, empty-state and accessible name in these primary surfaces through one shared table with German as the default and English fallback. Translate dynamic status codes through that table. Leave transcripts, Bead titles, PR titles and other source text unchanged. Use plain status words, including wording that says pausing only stops this page from reading. Do not add a language setting or change any action.
  Tests: small (German lookup, English fallback, interpolation and dynamic status wording). Medium (render the primary routes with German UI text, retain source-provided text, and show no raw message keys in empty, error or loaded states).
  Check: console/test/messages.test.js; console/test/chat.test.js; console/test/cockpit.test.js; console/test/session.test.js; console/test/shell.test.js.

- [x] TASK-CMF-005 [standard] [security] [~760 loc] Use the shared German message table on Planner, Devices and Settings.
  Translate all Console-owned text on private draft, pairing, revocation, device-management, and settings views through the same message table, retaining English fallback and leaving user-authored draft titles unchanged. Keep device placement under Mehr and preserve the existing owner authentication, pairing, revocation, API and audit behavior. Do not add a new server route or auth rule.
  Tests: small (screen labels and device status translation, source titles unchanged). Medium (render enrolled and unenrolled device states, pairing/revocation refusal and Planner draft states in German with existing authorization behavior).
  Check: console/test/messages.test.js; console/test/planner-owner.test.js; console/test/planner-chat.test.js; console/test/settings-request.test.js; scripts/console-planner-owner.test.sh.

- [ ] TASK-CMF-006 [standard] [~920 loc] Use the shared German message table on Features, Tickets, Queue, Roadmap, Agents and Graph.
  Translate every Console-owned label, status, helper, error and empty state on the Work pages through the one shared table. Keep Bead content, task titles, agent names and command output as data. Use short plain status words without changing the existing action or security behavior. Keep phone targets, active route selection and existing deep links intact.
  Tests: small (shared status and action labels, route labels, source data unchanged). Medium (render representative ready, blocked, failed, empty and selected states across Work routes in German and confirm all existing actions retain their current outcomes).
  Check: console/test/messages.test.js; console/test/ds-board-ticket.test.js; console/test/ticket-view.test.js; console/test/workspace-queue.test.js; console/test/roadmap-order.test.js; console/test/session.test.js; console/test/graph.test.js; scripts/console-queue.test.sh; scripts/console-roadmap.test.sh; scripts/console-tickets.test.sh.

- [ ] TASK-CMF-007 [standard] [~900 loc] Use the shared German message table across the remaining Console sections.
  Translate Console-owned text in Inbox, Reviews, Dashboard, Delivery, Usage, Discoveries, Release and Design through the same message table. Preserve user and repository content, English fallback and every existing read or write boundary. Complete docs/console.md with the mobile navigation, waiting-list rules, local dismissal, German-first interface and unchanged security limits.
  Tests: small (message fallback and status wording for each section). Medium (render loaded, empty, stale and unavailable fixtures across the remaining routes; confirm source text and existing actions are unchanged).
  Check: console/test/messages.test.js; console/test/workspace-inbox-view.test.js; console/test/workspace-review.test.js; console/test/dashboard.test.js; console/test/cockpit-delivery.test.js; console/test/cockpit-health.test.js; console/test/cockpit-usage.test.js; console/test/cockpit-discoveries.test.js; console/test/cockpit-release.test.js; console/test/design.test.js.

## Dependency contract

- TASK-CMF-002 and TASK-CMF-003 depend on TASK-CMF-001.
- TASK-CMF-004 depends on TASK-CMF-001, TASK-CMF-002 and TASK-CMF-003.
- TASK-CMF-005 depends on TASK-CMF-004.
- TASK-CMF-006 depends on TASK-CMF-005.
- TASK-CMF-007 depends on TASK-CMF-006.
- The deferred TASK-PPR-006 send task depends on TASK-CMF-007; do not plan sending, voice or a Researcher role in this change.
