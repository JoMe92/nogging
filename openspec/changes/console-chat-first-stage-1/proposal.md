# Console chat first, stage 1: "Aufgeräumt"

## Why

On 2026-12-18 the Product Owner said the Console is "still very overloaded and not user-friendly".
The approved concept "Chat first, work at a glance" counts 11 navigation entries and about 27
routable screens today. The phone's More drawer repeats all 11 links, including the four already in
the bar. One concept has four names (Wartet auf dich, Cockpit, Overview, Inbox/Reviews), and usage
appears in three places that link to each other in a circle. Visible text tells the owner to run
`nogg …` commands. Before any new component is built, Stage 1 removes this clutter: four
destinations, one name per concept, and every rarely used page under Mehr.

The concept also found a hardening gap. A Pi public-search approval needs only the login and the
CSRF token. A chat send also requires an enrolled owner device. This change closes that gap.

## What changes

- **Four destinations.** The phone bar and the desktop rail become **Chat · Wartet · Arbeit · Mehr**.
  - Chat stays the start page.
  - Arbeit owns the Board (Aufgaben), the Ideen list and the Agents page. A shared segment row puts each one tap from the Arbeit entry.
  - Mehr becomes a page: a grouped list of Lieferung & Verbrauch, Reihenfolge, Funde, Einstellungen, Geräte and Hilfe, plus this device's theme, notification and install controls.
  - No navigation list repeats a bar entry, and Design leaves every navigation.
  - This supersedes the Ideen tab that the open change `console-agentic-ux` added.
- **One name per concept.** Wartet auf dich replaces Cockpit, Overview and Übersicht. Aufgaben replaces Features and Funktionen. Lieferung & Verbrauch replaces "Delivery and usage" and Dashboard. Reihenfolge replaces "Queue and Roadmap". Funde replaces Discoveries.
  - A `nogg …` command no longer appears in visible text. It appears only inside the existing collapsed "Im Terminal" detail.
  - The not-found link reads "Zum Chat".
- **Wartet auf dich.** The page carries its own heading and has no Cockpit submenu and no deep-link block. The Health table becomes one summary row that links to the full table.
- **Mehr › Lieferung & Verbrauch.** One page with the tabs Lieferung, Verbrauch, Release and Zustand. It joins the Cockpit's Delivery, Usage, Release and Health with the Dashboard's history. `#/cockpit/delivery|usage|release|discoveries` and `#/dashboard[/usage]` redirect to it.
- **Mehr › Reihenfolge.** Queue, Roadmap and Automation become tabs of one page at their existing addresses, with a Graph button. Every action and its payload stays byte for byte (feature freeze).
- **[security] Owner gate on Pi search decisions.** Approve and decline move below `/api/v1/planner/` so that the owner cookie reaches them, and they require an enrolled owner device, as a chat send does. A decision posted to the old address is refused and decides nothing.

Every old `#/…` address keeps resolving, by alias or redirect. `#/` and `#/chat` keep opening the
orchestrator conversation with its composer after every task. The change adds no start, wake, loop
or dispatch control and no new write route other than the moved Pi search decision.

## Impact

- Specs:
  - `console-mobile-experience`: modified phone navigation requirement, plus new requirements for Mehr and the vocabulary.
  - `console-observability`: the Cockpit start page requirement removed; new start and attention page and Lieferung & Verbrauch requirements; the health requirement modified.
  - `console-dashboard`: navigation and link requirements modified.
  - `console-owner-journey`: guide naming modified.
  - `pi-planning-research`: owner-gate requirement added.
- Code: `console/web/` (router, shell, messages, app, the Cockpit, Dashboard, Queue, Roadmap and Automation views, a new Mehr view), `console/server/routes/pi-search.js` and `console/server/policy.js`.
- Docs: `docs/console.md`, `docs/security-model.md`.
- Archive order: this change archives after `console-agentic-ux`, `console-flow-and-graph`, `console-dashboard` and `architecture-improvements-11`, because it modifies or removes requirements that those changes add or modify (design.md, *Archive order*).
- Out of scope: Stages 2 and 3 of the concept (design.md, *Follow-up outline*).
