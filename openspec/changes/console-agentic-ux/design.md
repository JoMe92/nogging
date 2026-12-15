# Design: the Console as the place to build software with agents

## Context

The Console is the Product Owner's phone and browser surface over Nogging. It reads Nogging only
through `nogg api`, acts only through named, confirmed, audited actions that hand `nogg ticket` a
single-use grant, and keeps private state (Planner owners, devices, drafts) under
`.nogging/state/console/` of the canonical checkout. The phone shell was rebuilt around Chat and a
waiting list in `console-mobile-chat-first`; this change turns the surfaces that exist into one
path: idea → plan → release → work → review, readable and actionable on a phone.

The research brief of the Orchestration Agent (2026-12-15) listed weaknesses and candidate
improvements. Each claim was checked against the code on `develop` at `3dddb9b0`:

| Claim | Verified at | Note |
| --- | --- | --- |
| Planner, Inbox and Reviews are in Mehr on a phone | `console/web/router.js:25-39` (`group: 'more'`), `:51-56` (bar) | confirmed |
| Three lists filter one attention feed | `waiting-model.js:1-8`, `views/inbox.js:1-8`, `views/reviews.js:1-3` | Reviews reads review-stage tickets, the others the attention read |
| Dismissals stay in the browser | `waiting-dismiss.js:1-3`, `workspace-inbox-store.js:43-53` | confirmed; the spec requires it today (`console-mobile-experience`) |
| The Planner form needs enrolment first | `views/planner.js:24-37` | confirmed |
| The next step points below | `views/ticket.js:427`, sections `:440-455` | nine sections precede the plan, not twelve |
| Reviews link out for code | `views/reviews.js:22-40` | confirmed |
| No manifest, service worker or notification | `index.html`, `server/policy.js:26-37` | confirmed; sessions do use a live event stream (`server/live.js`), other reads poll |
| Empty states name commands | `views/agents.js:160,172`, `views/cockpit-overview.js:26,53,76` | confirmed |
| English remains | `ticket-stage.js:42-55`, `ticket-sendback.js:21`, `views/automation.js:57-64`, `index.html:2` | confirmed; `planner-context-panel.js` and `cockpit-overview.js` call no `message()` |

## Goals and non-goals

Goals: one waiting list shared across devices; navigation by task; one door for an idea; the next
step on top of a ticket; progress visible without opening a ticket; the plan and the changed code
readable on a phone, with comments that travel back; an installable app that tells the owner when
something waits; German throughout.

Non-goals: no new feature for dispatch, loops or session wake (feature freeze of 2026-11-16); no
control that starts a Lead, wakes, nudges or steers a session; no new Researcher role; no speech
output; no exposure beyond the tailnet and no project data to a third party; no change to a
`nogg ticket` verb, a grant's contents or an action's confirmation; no merge of Dashboard into
Delivery (later proposal, see the proposal).

## Decisions

### 1. One "Wartet auf dich" list, kept per owner on the host

The list at `#/cockpit` (the bar entry Wartet auf dich) becomes the one place that answers "what
needs me?". It reads the same attention and delivery reads as today plus the review-stage tickets
the Reviews page reads, and builds one row per Bead or ticket: an owner decision (a worker
question, a blocked Lead, a plan that waits for release, a blocking discovery, an unsigned
acceptance), a result to review, or an unresolved failure. A row opens its detail in place: the
Inbox report's facts (age, source, impact, recommendation, one safe next step), the answer panel of
a worker question and the Pi search approval panel as they are today, and the review evidence of a
result. The Inbox and Reviews stop being separate destinations; `#/inbox`, `#/inbox/<kind>/<ref>`
and `#/reviews` open the list with the matching row expanded, so phone deep links keep working.
The health and development panels of the Overview stay on the same page, below the list.

Dismissing ("Erledigt für mich") and deferring ("Später", the Inbox's deferral choices) become one
owner-held record: a row key, the source revision it was made at, and for a deferral the time it
returns. It is stored under the owner's private Planner state, through a route below
`/api/v1/planner/owner/`, because the owner cookie is sent only on `Path=/api/v1/planner`; a login
is not an owner, so the record belongs to an enrolled owner and every paired device sees it. A
device that is not enrolled keeps its dismissals in its browser as today and says so, with a link
to enrol or pair. The record still hides a row only until the source revision changes, and the
count equals the visible rows.

**Security.** The routes take the existing checks of owner routes: login, `Origin`, JSON body,
CSRF token, the owner cookie as the only source of the owner, `owner_ambiguous` for two owners,
`403 owner_required` without one, the store's version, mode, link and size checks. A record holds
row keys and revisions only (no title or text), at most 500 entries and 64 KiB per owner, with the
oldest dropped first. Dismissing writes nothing to Beads, does not acknowledge a discovery, does
not answer a question and changes no producer: the attention read, signals, dispatch and wake stay
as they are. The "defer a review" control that moves a ticket to deferred stays the existing
confirmed `ticket.move` action on the ticket page.

### 2. Phone navigation by task: Chat · Wartet auf dich · Arbeit · Ideen · Mehr

The phone bar gains **Ideen**, which opens the Planner (`#/planner`), renamed "Ideen" on every
width; Planner routes then mark Ideen current instead of Mehr. Mehr keeps Settings, Devices,
Design, Delivery and usage, Dashboard, Queue and Roadmap and the theme control. Five
entries fit 320 px at 64 px each; a label may wrap to two lines and every target stays at least
44 px high. Inbox and Reviews leave the rail and the drawer (Decision 1). Desktop keeps its rail
order otherwise. Every address that worked before still opens the same content.

### 3. One door for an idea

The top of Ideen is a "Neue Idee" form: one text field "Was soll gebaut werden?" and two buttons,
**Mit dem Planer ausarbeiten** and **Direkt als Ticket anlegen**.

- The first creates a private draft (the existing `POST …/drafts` with a request id, titled from
  the first line of the idea, at most 120 characters) and opens it with the idea in the planning
  chat's composer, unsent. When the planning chat is off (`console.planner_chat`), the draft opens
  with the idea kept in the composer's saved text and the existing "chat is off" notice.
- The second opens the Board's existing New ticket form with the idea as title and description,
  where the existing limits, confirmation and `ticket.create` action apply.
- A device that is not enrolled sees the enrolment and pairing panel inside the form; the typed
  idea stays in the field across the enrolment, so nobody has to leave the page.
- `#/planner/new?q=<text>` opens the form with the field prefilled. Draft ids are 32 hex
  characters, so `new` is never a draft.

**Security.** A prefill only fills the field: it never creates a draft, never creates a ticket and
never sends a chat turn; each of those still needs the owner's press, and the ticket path still
needs its confirmation. The prefill is decoded once, limited to 2,000 characters, stripped of
control and format characters (`\p{Cf}`), and inserted as text. A link to a prefill therefore
cannot make the Console act, and the planning chat stays read-only by construction.

### 4. The next step first on a ticket

A ticket opens on a **Nächster Schritt** card directly below its title: the stage, one sentence of
what happens next and, when the owner can act, the same primary control the page offers further
down today (Hand to planner, Release, Accept or Reject, Send back). The card renders the control
from the same action object and the same handler as its section, so the confirmation dialog, the
single-use grant, the idempotency key and the refusal texts are exactly those of today; there is
no second implementation and no new action name. When the step is the agents' turn, the card says
who works on it and links to the progress, with no control. The other sections stay below as
collapsed disclosures, except the one holding the next step's details; the existing section
navigation stays.

**Security.** No route, action, body rule or grant changes. A test runs the card's control and the
section's control against the same stubbed action runner and asserts equal requests and equal
confirmation text, and that a stage without an owner action renders no control.

### 5. Progress at a glance

A Board card of a human ticket shows, from reads the Console already makes: tasks done of total
for its linked change (the roadmap read), whether a Lead of the change is running now (the
sessions read) and the CI state of its open pull requests (the delivery read). A missing read
leaves its badge out; nothing is guessed. Chat shows a one-line **Läuft gerade** strip above the
conversation: the number of running Leads and planners with short purpose labels, each linking to
its session or ticket, collapsed when nothing runs. The strip is read-only and has no control, so
it cannot wake, nudge or steer anything.

### 6. The plan reader and "Kommentar an Planner"

A new read verb, `nogg api plan <change>`, returns a change's `proposal.md`, `design.md`,
`tasks.md` and each `specs/<capability>/spec.md` as plain text, read from the Git objects of local
`develop` (never from a working tree, so a planner's unfinished edits never show), with the commit
it read. Bounds: change names in kebab case only, an archived change by its archived directory, at
most 50 spec files, 256 KiB per document and 1 MiB per answer, each document marked `truncated`
when cut. Text passes the same redactor and secret scrubber as ticket text and is returned as
plain text; `unknown_change` is an error document. The verb is added to the Console's verb
allow-list.

The Console shows it at `#/plan/<change>` with the tabs Vorschlag, Design, Aufgaben and
Anforderungen, rendered through the chat's safe Markdown renderer (text nodes only), linked from
the ticket's plan section, the next-step card at plan review and the Roadmap. Each heading has a
**Kommentar an Planner** control that opens `#/planner/new?q=` with the quoted passage, the change
and the document named; the owner edits and sends it from there (Decision 3), so commenting never
sends anything by itself.

### 7. Reviewing the changed code on a phone

A new read verb, `nogg api diff <bead>`, returns the changed files of a Bead's result: per file
its path, status (added, modified, deleted, renamed), added and removed line counts, and its
unified diff text. The source is resolved like the ticket's checks resolve a Bead's work (its
worktree record and branch head against the merge base with local `develop`); for work that is
merged and whose branch is gone, the diff of the commits whose subject carries the Bead's token.
The answer names which source it used and its head commit.

Bounds and hiding: at most 300 files listed and 512 KiB of diff text per answer, at most 4,000
lines per file, each cut marked; a binary file is listed without content; a file whose path
matches a sensitive pattern (`.env*`, `*.pem`, `*.key`, `id_*`, anything under `.nogging/state/`
or `.beads/`) is listed with its counts and the note that its content is hidden. Every line passes
the secret scrubber and loses control characters. A malformed id or a Bead without work is an
error document. Git runs read-only with a timeout; nothing is fetched.

The Console shows it at `#/ticket/<id>/changes/<bead>`: a file list with +N −M, and per file a
plain-text unified diff in its own scrolling box (added and removed lines marked by class only,
no HTML from the answer), reached from the ticket's results and from a review row of the waiting
list.

### 8. Line comments travel with a rejection

On the diff page a line can take a comment. Comments are kept in this browser per ticket and plan
commit until they are sent, listed as `path:line` with their text, and editable. When the owner
opens **Ergebnis zurückweisen**, the reject note is prefilled with the comments as quoted lines
under the owner's own text; the owner can edit it. The existing `ticket.reject` action, its
confirmation, its 4 KiB note limit and the send-back choices apply unchanged; a note over the limit
is refused before sending with a message that says how much to shorten. Writing a comment sends
nothing; the comments are cleared after a reject that ends `done`.

### 9. An installable Console

The Console serves a web app manifest (`/manifest.webmanifest`: German name, `start_url` `/#/`,
`display` standalone, theme colours, icons from the existing brand) and a service worker
(`/sw.js`) from its fixed static map. The worker caches only the static shell files of the current
build, keyed by the build id, and never caches `/api/` or the login; offline, the shell shows
"Keine Verbindung zur Console" instead of stale data. A new build replaces the cache. The content
security policy gains `manifest-src 'self'` and `worker-src 'self'`; nothing else is loosened.
Mehr explains how to add the Console to the home screen.

### 10. Notifications: browser push with an empty payload, opt-in

The owner wants to know when something waits without keeping the page open. Two ways were weighed:

| | Self-hosted only (page or app open) | Browser push service (Web Push) |
| --- | --- | --- |
| Reaches a closed app on Android and iOS | no; a closed page has no running code | yes |
| Leaves the tailnet | nothing | one HTTPS request per notification from the host to the browser vendor's push service |
| What the vendor learns | nothing | that a push went to one subscription at a time; no content, because the payload is empty |
| Extra state | none | a VAPID key pair on the host and one subscription per device |

**Decision: Web Push with an empty payload, off by default.** Only a push service can reach a
closed phone app, which is the point of the feature. The payload carries nothing: no title, no
count, no project text, no action. On a push the service worker asks the Console itself, over the
tailnet with the device's cookies, for a summary of counts only (`needs_you`, `info`), and shows a
fixed German text: "Wartet auf dich: N" ("Braucht dich") or "Neuigkeiten in Nogging" ("Info").
When the Console cannot be reached (the phone is off the tailnet, the login expired), it shows the
generic text. A notification has no action buttons; a tap opens the waiting list. It never
approves, answers, releases or acts.

Nothing is exposed: the Console stays on its bind and tailnet; only outbound requests to the push
endpoint leave the host. The operator enables the feature with `console.notifications: true`;
until then every notification route answers `unavailable`. A device opts in on Mehr after
enrolment; its subscription is stored with the device in the owner's private state and removed
when the device is revoked or opts out. The owner chooses "Braucht dich" only, or both kinds.

**Security.** The push sender is the one Console module that opens an outbound connection. It
accepts a subscription only when its endpoint is `https` on a host of the known browser push
services (`fcm.googleapis.com`, `updates.push.services.mozilla.com`, `*.push.apple.com`,
`*.notify.windows.com`), so a crafted subscription cannot make the host call an address on the
tailnet or the internet of an attacker's choosing. It sends `Content-Length: 0`, a TTL and the
VAPID authorisation, with a timeout, and drops a subscription the service answers 404 or 410. The
VAPID private key is generated on the host, stored `0600` under the Console state and never
leaves it. The notifier reads the attention read at most once a minute and only while a
subscription exists, notifies only for a row that is new since its last read, and sends at most
one push per device per five minutes. It reads; it never writes to Beads, never signals a session
and is not part of dispatch, loops or session wake, so the feature freeze holds.

### 11. First steps and German everywhere

While a project has no human ticket and the owner no draft, Chat and Ideen show a short guide of
five steps, Idee → Plan → Freigabe → Umsetzung → Abnahme, each one sentence with a link to where it
happens; the owner can hide it in this browser. Empty states offer the Console action that fills
them (for example "Neue Idee" where no work exists) and keep the terminal command in a collapsed
"Im Terminal" detail for the operator. Ideen offers three starter ideas, each with an acceptance
check written in (for example "Zeige ‚Keine Treffer' bei einer leeren Suche; Abnahme: eine Suche
ohne Treffer zeigt genau diesen Text"); choosing one fills the idea field and sends nothing.

Every remaining Console-owned string goes through `messages.js`, and the document says
`lang="de"`. A test renders each route's loaded, empty, stale and error fixtures and fails on
Console-owned text that does not come from the message table, so new English cannot slip in.

### 12. Order, shared files and neighbouring changes

The tasks are serialised where they edit the same file: `router.js` and `shell.js` (TASK-CAX-001,
then TASK-CAX-002, then TASK-CAX-004, TASK-CAX-007), `views/ticket.js` (TASK-CAX-003, then
TASK-CAX-004, TASK-CAX-005, TASK-CAX-006), `index.html` (TASK-CAX-007, then TASK-CAX-009). Every
task adds its strings to `messages.js` in its own block of keys, so a rebase over a neighbour's
strings stays mechanical; that file alone does not serialise tasks. TASK-CAX-009 runs last because
it touches the text of every view.

`console-product-workspace` (TASK-NCW-030 exercises the responsive shell; TASK-NCW-031 packs the
client assets) and `plr-consent` (TASK-PLC-001 adds the Pi search approval view that the Inbox
hosts) edit the same Console files without a dependency on this change. Both conflicts are
recorded on the Roadmap so no move puts them in one step.

## Risks

- **A unified list hides a row the owner needed.** Mitigation: a dismissal holds only until the
  source changes, the count equals the rows, and the Overview's health panel stays below the list.
- **The push service learns timing.** Accepted, stated in `docs/security-model.md`, off by default.
- **A diff shows a secret a Lead committed.** The scrubber and sensitive-path hiding reduce it; the
  secret is already in Git, and the page says the diff is a read of the repository.
- **Two copies of an action drift.** Avoided by rendering the next-step control from the section's
  own action object and testing their equality.
