# Tasks

## 1. Four destinations and one name per concept

- [x] TASK-CFS-001 [standard] [~450 loc] The Console navigates by four destinations, Chat · Wartet · Arbeit · Mehr, with an Arbeit segment row, a Mehr page and one name per concept; every old address still opens.
  Scope: design Decisions 1, 2 and 4 (concept slices 1–3).
  The bar, the drawer and the rail show the four entries. Arbeit owns the Board, the Ideen list, drafts, the new-idea form, Agents and sessions, and the Aufgaben · Ideen · Agenten segment row links them. Mehr is current for Queue, Roadmap, Automation, Graph, Settings, Devices and every Mehr page.
  No list repeats a bar entry, and Design leaves every navigation but keeps its address.
  The new Mehr page (`#/more`, a new view module) holds the groups, the always-visible Hilfe guide, and the theme, notification and install controls under "Dieses Gerät". Until TASK-CFS-002 lands, Lieferung & Verbrauch and Funde link the existing Cockpit and Dashboard pages.
  The vocabulary table applies: no German visible text names a `nogg` command outside the collapsed "Im Terminal" detail, and the login-ended texts say to fetch a new link on the host. "History" reads "Verlauf", and the not-found link reads "Zum Chat".
  The guide links name pages as the rail or segment row does.
  Docs: `docs/console.md` (*Navigation* tables, route table, guide paragraph).
  Tests: "the bar has four entries and each opens its destination" (small); "every former address resolves and marks the right entry, and `#/` and `#/chat` open the orchestrator conversation with its composer" (small); "no drawer or rail list repeats a bar entry and none lists Design" (small); "every former navigation target except Design is reachable from Mehr" (small); "no German message value names a `nogg` command outside the terminal detail, and the navigation labels are unique" (small); "the not-found link reads Zum Chat" (small); "the four-entry bar has no horizontal scroll at 320 px and 44 px targets" (medium).
  Check: console/test/routing.test.js, console/test/shell.test.js, console/test/touch-targets.test.js, console/test/messages.test.js, console/test/moved-views.test.js, console/test/web.test.js, console/test/chat.test.js, scripts/package-manifest.test.sh (add the new Mehr view module to its Console module list), scripts/cli.test.sh

## 2. Wartet auf dich and Lieferung & Verbrauch

- [x] TASK-CFS-002 [standard] [~400 loc] Wartet auf dich gets its own heading and one health row, and Mehr › Lieferung & Verbrauch joins Delivery, Usage, Release, Health and the Dashboard history in four tabs, with old addresses redirected.
  Scope: design Decisions 3 and 5 (concept slices 4–5).
  `#/cockpit` shows the heading "Wartet auf dich" and no submenu. The page holds the Pi search approvals, the waiting list, In development, Next and Results, and one health summary row ("System ok" or the number of lines not `ok`) that links to Zustand. The deep-link block is removed, and the count still equals the visible rows.
  `#/more/delivery|usage|release|health` are one tabbed page, with the Dashboard history under "Verlauf" on Lieferung and Verbrauch, keeping `range` and `group`. `#/more/discoveries` is Funde. The Mehr links point at the new pages.
  The six old Cockpit and Dashboard addresses redirect by replacing the address, so Back skips them. Unknown sub-pages stay not found.
  No circular links remain, and no write is added.
  Docs: `docs/console.md` (Cockpit, Dashboard and Delivery sections, route table).
  Tests: "each of the six old addresses redirects to its tab with range and group kept, and adds no history entry" (small); "unknown Cockpit and Dashboard sub-pages are not found" (small); "`#/` and `#/chat` still open the orchestrator conversation with its composer" (small); "Wartet shows at most one health row, worded from the line levels, and links to Zustand" (small); "the Wartet count equals the visible rows" (small); "no tab links to a former Cockpit or Dashboard address" (small); "the Zustand tab shows the unchanged health table" (small).
  Check: console/test/cockpit.test.js, console/test/cockpit-health.test.js, console/test/cockpit-delivery.test.js, console/test/cockpit-usage.test.js, console/test/cockpit-release.test.js, console/test/cockpit-discoveries.test.js, console/test/dashboard.test.js, console/test/routing.test.js, console/test/overview.test.js, scripts/package-manifest.test.sh (add any new view module to its Console module list)

## 3. Reihenfolge

- [ ] TASK-CFS-003 [standard] [~150 loc: below the range on purpose; frozen Queue, Roadmap and Automation actions only move, kept apart so the byte-identical payload check is reviewed alone] Queue, Roadmap and Automation become the three tabs of Mehr › Reihenfolge with a Graph button, and every control sends byte-identical requests.
  Scope: design Decision 5, Reihenfolge part (concept slice 6).
  `#/queue`, `#/roadmap` and `#/automation` keep their addresses and render in one tab row, with a button that opens `#/graph`. The pages' cross-links in their headings give way to the tabs.
  Feature freeze: no control is added, removed or changed. Before the move, a fixture test records the method, path and body bytes and the confirmation of every Queue, Roadmap and Automation control; after it, the same test passes unchanged.
  Docs: `docs/console.md` (Queue and Roadmap, Automation).
  Tests: "every Queue, Roadmap and Automation control sends the same method, path and body bytes and asks the same confirmation as before the move" (small); "the three tabs and the Graph button open their addresses with Mehr current" (small); "the page offers no start, wake, loop or dispatch control beyond those it had" (small).
  Check: console/test/workspace-queue.test.js, console/test/workspace-automation.test.js, console/test/roadmap-order.test.js, console/test/roadmap-frontier.test.js, console/test/web-actions.test.js, console/test/routing.test.js, scripts/package-manifest.test.sh (add any new view module to its Console module list)

## 4. Owner gate on Pi search decisions

- [x] TASK-CFS-004 [standard] [security] [~90 loc: security fix] A Pi search approval or decline needs an enrolled owner device, as a chat send does; the decision routes move below the owner cookie's path and the old ones decide nothing.
  Scope: design Decision 6 (concept slice 7, server part).
  `POST /api/v1/planner/pi-search/<id>/(approve|decline)` checks, in this order: the login, the CSRF token, the own `Origin`, exactly one enrolled owner from the owner cookie, the body allow-list, then the store's exact-match, one-use and expiry rules. `console/server/policy.js` admits the new path.
  A POST to `/api/v1/pi-search/<id>/(approve|decline)` answers 403 `owner_required` and decides nothing. `GET /api/v1/pi-search`, the broker socket and the Pi side are unchanged.
  The approval card posts to the new path and shows the refusal text.
  Docs: `docs/security-model.md` (Pi search approval).
  Tests: "a decision without the owner cookie is refused with owner_required and the search stays undecided" (medium); "a foreign Origin, a missing CSRF token or an ambiguous owner is refused" (medium); "an enrolled owner approves the exact displayed query once" (medium); "a decision posted to the old address with login and CSRF decides nothing" (medium); "the card posts to the new path with the same body" (small).
  Check: console/test/pi-search.test.js, console/test/policy.test.js, console/test/planner-web-search.test.js, console/test/server.test.js
