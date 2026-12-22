# The Console as the place to build software with agents

> **Withdrawn 2026-12-22 by change `t3-remove-console`** (stage 2 of the T3 rebuild, epic SPEC-9nrk5). The Product Owner ordered the Console and the dashboard removed, so the remaining tasks are void and this change is archived without applying its spec deltas. Its open Beads are named in `t3-remove-console/design.md` for the operator to close.

## Why

The Product Owner asked (2026-12-15) how the Console can be designed better and how it can let a
person build software with agents: from an idea, through a plan and its release, to the workers'
result and its review, on a phone. The Console has every piece of that path today, but the pieces
do not form one path:

- Important work hides behind "Mehr" on a phone: Planner, Inbox and Reviews are drawer entries
  (`console/web/router.js:25-57`), and Delivery, Dashboard and Usage overlap.
- Three lists answer "what needs me?": the waiting list on the Overview (`waiting-model.js`), the
  Inbox (`views/inbox.js`) and Reviews (`views/reviews.js`). They read one attention feed, and
  their dismissals and deferrals live in one browser's storage only (`waiting-dismiss.js:1-3`,
  `workspace-inbox-store.js:43-53`), so a phone and a laptop disagree.
- An idea has three doors (a chat, a Planner draft, a Board ticket) and the Planner shows its
  draft form only after a device is enrolled (`views/planner.js:24-37`).
- A ticket names its next step as text that points further down the page
  (`views/ticket.js:427`), below nine other sections (`views/ticket.js:440-455`).
- Reviews summarise a result and link out to GitHub (`views/reviews.js:22-40`); the changed code
  cannot be read in the Console, and a rejection cannot point at a line.
- There is no web app manifest, no service worker and no notification; only sessions follow a live
  event stream, everything else is polled while a page is open.
- Empty states send the owner to a terminal (`views/agents.js:172`,
  `views/cockpit-overview.js:26`), there is no first-run guidance, and English text remains
  (`ticket-stage.js:42-55`, `ticket-sendback.js:21`, `views/automation.js`,
  `views/planner-context-panel.js`, `views/cockpit-overview.js`) on a page whose document says
  `lang="en"` (`index.html:2`).

Products that people use to build with agents show the patterns that close these gaps: the plan as
reviewable documents (Kiro), an explicit step from plan to build (Devin, Lovable, Copilot), a
change summary with +N −M and line comments that go back with the next message (Claude Code on the
web), a full-file diff on a phone (Codex for iOS), one session list filtered by state (GitHub
Mobile) and an installable app that notifies (Cursor).

## What Changes

- **One "Wartet auf dich" list.** It absorbs the Inbox and Reviews: every owner decision, review
  and failure is one row with its detail behind it. Dismissals and deferrals are kept per owner on
  the Console host, so every paired device shows the same list. Old addresses keep working.
- **Phone navigation by task:** Chat · Wartet auf dich · Arbeit · Ideen · Mehr.
- **One "Neue Idee" entry.** One form takes an idea to a private Planner draft or to a new ticket,
  enrols the device inline when needed, and accepts a prefill link (`#/planner/new?q=`). A prefill
  never sends or creates anything by itself.
- **The next step first.** A ticket opens on a "Nächster Schritt" card that holds the existing
  primary control with its unchanged confirmation and grant; the other sections are collapsed.
- **Progress at a glance.** Board cards show tasks done, a running Lead and CI; Chat shows a
  read-only "Läuft gerade" strip.
- **Read the plan.** A read-only plan reader shows a change's proposal, design, tasks and spec
  deltas; "Kommentar an Planner" quotes a passage into a new idea, unsent.
- **Review the code on the phone.** A result's changed files with +/− counts and a plain-text
  unified diff; line comments are collected and quoted into the existing send-back reason.
- **An installable Console** with a shell-only offline cache, and opt-in **notifications** that
  carry no content and no actions: "Braucht dich" or "Info", and a tap opens the list.
- **First steps and German everywhere.** A first-run guide (Idee → Plan → Freigabe → Umsetzung →
  Abnahme), empty states that offer a Console action instead of a command, starter ideas that come
  with an acceptance check, the last English strings in the message table and `lang="de"`.

## Later proposals, not tasks of this change

- Merge Dashboard into Delivery and Usage. The `console-dashboard` change still has its live
  acceptance (TASK-CDB-007) in progress, which a merge would invalidate; plan it after that
  acceptance is recorded.
- Suggested edits in a line comment (a proposed replacement the Lead may apply).
- A worker "plan preview" before release that estimates time and tokens per task.
- A shared timeline per ticket that joins the planner chat, the Lead's progress notes and the
  review rounds.

## Capabilities

### New Capabilities

- `console-owner-journey`: the idea entry, the next-step card, progress at a glance, the plan
  reader, the diff review with line comments, first-run guidance and actionable empty states.
- `console-notifications`: the installable Console and its content-free notifications.

### Modified Capabilities

- `console-mobile-experience`: the phone navigation gains Ideen; the waiting list absorbs the
  Inbox and Reviews and keeps dismissals per owner on the host; the German-first rule covers the
  whole Console and the document language.

## Impact

Console web (`router.js`, `shell.js`, the waiting, inbox, review, planner, ticket, board, chat and
agents views, `messages.js`, `index.html`, new manifest and service worker), Console server (owner
routes for waiting dismissals and notification subscriptions, the request policy, a push sender,
the static map), two new read verbs `nogg api plan` and `nogg api diff` with schemas, and
`docs/console.md`, `docs/console-api.md`, `docs/security-model.md` and `docs/configuration.md`.

Out of scope by decision: no new feature for dispatch, loops or session wake (feature freeze of
2026-11-16); no button that starts a Lead, wakes or steers a session; no new Researcher role; voice
stays input only, with no speech output; nothing is exposed beyond the tailnet, and no project
data goes to a third party. Every path that reaches the orchestrator or an agent keeps its grant,
confirmation and idempotency checks.
