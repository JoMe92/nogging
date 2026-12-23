# Console

The Nogging Console is a browser view of every agent working in this repository. It is a
separate component in the `console/` directory: Node.js 22 or newer, the standard library
only, no `node_modules` and no build step. It learns Nogging's state only by running
`nogg api`, Nogging's versioned read-only JSON interface, and it writes only inside its own state
directory, `.nogging/state/console/` in the canonical checkout.

The Console opens on Chat; Wartet auf dich says what waits for you and how the system is doing, and
shows sessions, their output, how launches are routed, and every Bead as a ticket on a Board and
a Roadmap; it cannot stop or type into anything. Its only writes are named, confirmed actions on
tickets, which reach Nogging through `nogg ticket` with a single-use grant (Actions). From a
fresh install to a phone:

1. At your own terminal on the host, run `./scripts/nogg console` and open the one-time
   link it prints (Start, Login).
2. Wartet auf dich (`#/cockpit`) lists what needs you with one line on the system's health, and
   Mehr › Lieferung & Verbrauch and Funde show delivery, usage, release readiness, health and
   discoveries, all read-only (Cockpit, Usage).
3. Check the Agents page against `./scripts/nogg session list`; open a session and the
   Settings area (Agents, Live, Session, Settings).
4. To reach it from a phone, enable the service on `127.0.0.1`, configure
   `./scripts/nogg console service tailscale enable`, then run
   `./scripts/nogg console login` and open its HTTPS link on an enrolled phone
   (Network, Service).
5. Follow the work as tickets: the Board and Roadmap list every Bead and change, the Graph maps
   them and replays their history, a ticket's
   detail view hands it to a planner, releases its plan to Leads and shows their pull
   requests, CI state, summaries and screenshots (Board, Roadmap, Graph, Ticket, Actions,
   Planning a ticket, Releasing a plan, Results).

The Console needs Node.js 22 or newer and nothing else: `init` and `update` install
`console/` with the rest of Nogging, and no `npm install` is needed.

## Start

```bash
./scripts/nogg console                 # http://127.0.0.1:7480/ until Ctrl-C
./scripts/nogg console --port 7500     # another port; a taken port is an error
./scripts/nogg console --help          # every verb and flag
```

`nogg console` runs `node console/bin/nogg-console.js` in the foreground, with the
canonical checkout as working directory. Before it binds anything it runs
`nogg api version` and refuses to start, naming both versions, when that Nogging does not
speak the Console's API version. Then it listens on `127.0.0.1` and on no other address,
and prints the address it serves.

The installer copies `console/` on `init` and `update`. It stays unused until someone runs
`nogg console`, and `nogg doctor` says nothing about the Console until then.

### First steps

While the project has no human ticket and the owner no draft, Chat and Ideen show a short guide:
**Idee → Plan → Freigabe → Umsetzung → Abnahme**, one sentence and one link per step. Each link names and opens its page as the rail, Arbeit's
segment row or, for Ideen, `#/planner` does ("Ideen öffnen", "Aufgaben öffnen", "Agenten öffnen", "Wartet auf dich öffnen");
the first opens the "Neue Idee" form. Mehr › Hilfe shows the same guide at all times. "Anleitung
ausblenden" hides it in this browser (local storage); another browser still shows it until the first
ticket or draft exists. Ideen also offers three starter ideas, each ending in its acceptance check
("Fertig, wenn: …"). A starter only fills the idea field; nothing is sent, and no draft or ticket is
made until you choose "Mit dem Planer ausarbeiten" or the ticket form.

An empty page or panel (Agents, the Overview panels, the Board, Ideen, Roadmap, Graph, Reviews and
the rest) offers the Console action that fills it, most often "Neue Idee". A terminal command, where
one helps, stays in a collapsed "Im Terminal" detail below it.

## Login

Every data request and event stream needs a login, on loopback too. A browser logs in
only with a one-time link printed on the operator's own terminal, or handed over by the
Orchestration Agent in its conversation reply:

```bash
./scripts/nogg console                 # prints a first link after the address it serves
./scripts/nogg console login           # a fresh link for a Console on 127.0.0.1:7480
./scripts/nogg console login --port 7500
./scripts/nogg console login --rotate  # log every browser out, then print a fresh link
```

The link looks like `http://127.0.0.1:7480/#login=<code>`. Open it in the browser: the
page reads the code from the fragment, removes it from the address bar, sends it once, and
opens the Cockpit. A code works **once** and for **10 minutes**; after that the page says
the link does not work and names the command for a fresh one. The code rides in the
fragment, so it never reaches a server log or a `Referer`.

Who gets a link: `nogg console login` runs `nogg api caller` from its own process and reads
its caller class (see [Console API](console-api.md#caller)). Only two classes pass:

- **`operator`**: no supervised session is proven and the operator-terminal test passes (a
  login terminal, not inside a supervised session or the shared tmux or herdr server). The
  link is printed only when standard output is a terminal; piped or redirected, `login`
  refuses and creates no code. The code works for **10 minutes**. `nogg console` prints a
  first link only for this class at a terminal; otherwise it prints how to get one.
- **`orchestrator`**: the process runs inside this checkout's Orchestration Agent session,
  proven by process ancestry from its session record (role and profile `orchestrator`,
  command floor lifted). Its tool output is never a terminal, so the link is printed once
  to standard output either way. The code works for **5 minutes**, and creating it deletes
  every earlier unredeemed orchestrator code: at most one orchestrator link works at a time.
  It creates a link only when the Product Owner asks for one, and puts it only into its
  reply (see [Orchestration](operating-model.md#orchestration)). A Console it starts prints no link.
  "Only on request, one per request, only in the reply" is a rule of its prompt; the Console
  enforces the 5 minutes, the single use and the replacement, not the request.
  The link stays readable in its tool output, its transcript, the Remote Control relay and
  its pane log (so `nogg session log` and this Console's session view can show it) until it
  is used or expires. After a doubt, `nogg console login --rotate` signs every browser out.

Every other caller is refused, naming its class, and no code is created: a Lead, planning,
specialist or loop session (`session`), and anything without a proof (`unknown`), including a
process that sets the orchestrator's session name in its environment.

The session is a cookie named `nogg-console-<port>`, `HttpOnly`, `SameSite=Strict`,
`Path=/`, valid for 30 days, and signed with the Console secret. `--rotate` replaces that
secret: every existing cookie is refused at once, and an open event stream ends at its next
heartbeat. Five failed logins from one address within a minute, or twenty from all
addresses, make the Console refuse further logins (`429`) until the minute has passed.
The address is the socket's peer address, not an individual process: on loopback all local
clients share the same limit, so any local process can temporarily lock out other logins.
The overall limit also applies across addresses. Wait for the window to expire before
trying again.

The application listener serves HTTP on its configured address. For phone access, keep that
listener on `127.0.0.1` and use the explicit Tailscale Serve setup below: Tailscale terminates
HTTPS on the tailnet, while the Console accepts only its verified tailnet DNS host and sets
the login cookie with `Secure`. Local loopback use remains HTTP with a cookie that is not
`Secure`. Do not bind the application to a public interface or use Funnel.

Files, all in the Console state directory (`.nogging/state/console/`, mode `0700`):

| File | What it holds |
|---|---|
| `secret` | 32 random bytes that sign every cookie, mode `0600`. A copy with wider access is refused, not used. |
| `login-codes/<sha256>` | One file per unused code, named by the code's hash and holding its expiry and the caller class that created it; deleted when the code is redeemed, found expired, or superseded by a newer orchestrator code. The plain code is never stored. |
| `audit.jsonl` | One line per gated act (see Service), mode `0600`, append-only. |

There is no control socket: `nogg console login` writes the code's hash itself, and the
server deletes it on redemption. Any process running as the operator's user can read these
files, as for the dashboard; see Security.

## Installing the Console

The Console can be installed as an app. It serves a web app manifest
(`/manifest.webmanifest`: name *Nogging Konsole*, `start_url` `/#/`, standalone, the brand colours
and the brand mark as icon) and a service worker (`/sw.js`), both from the fixed static map. On a
phone, open the Console over its HTTPS address (Tailscale Serve, below), then choose *Zum
Startbildschirm hinzufügen* in the browser menu (Safari: Teilen, then *Zum Home-Bildschirm*); the
Mehr › Dieses Gerät says the same. A plain-HTTP address other than loopback cannot install it, because a
browser registers a service worker only on a secure origin.

The worker caches only the static shell files of the running build, under a cache named after the
build id, and never anything under `/api/` or the login. A new build installs a new cache and
deletes the earlier ones. Offline, the app opens its shell and shows *Keine Verbindung zur
Console* in place of every view, with no earlier answer; it reloads when the connection is back.
A page that holds something to lose (text in a composer, a send or a dictation in flight; the
same test the build refresh uses) is never replaced: it gains the compact line *Keine Verbindung
zur Console. Dein Text bleibt hier.* above it, and back online the line goes and the views' own
retries resume without a reload (console-chat-hub-stage-3).
The policy line gains only `manifest-src 'self'` and `worker-src 'self'` (see Security).

## Navigation

The Console has four destinations at every width, in this order: **Chat**, **Wartet auf dich**,
**Arbeit** and **Mehr** (console-chat-first-stage-1). No list repeats an entry, and each concept has
one name: the attention page is *Wartet auf dich* ("Wartet" in the phone bar), the Board
*Aufgaben*, delivery and usage *Lieferung & Verbrauch*, Queue, Roadmap and Automation
*Reihenfolge*, discoveries *Funde* and the Planner list *Ideen*.

Chat (`#/`, `#/chat`, `#/chat/<name>`) opens the latest available recorded Orchestration Agent
transcript through the authenticated read-only chat API; if none is recorded, it shows an empty
state and starts nothing. A named chat link continues to select that transcript. Wartet auf dich
(`#/cockpit`) is the waiting list. Inbox and Reviews are no destinations of their own: `#/inbox`,
`#/inbox/<kind>/<ref>` and `#/reviews` open Wartet auf dich with the matching row expanded and keep
it current. Arbeit opens Aufgaben and shows the segment row **Aufgaben · Agenten** above Aufgaben
(`#/board`) and the Agents page (`#/agents`), so each is one tap from the other while Arbeit stays
current (console-chat-first-stage-3). The Ideen list (`#/planner`, its drafts and the
`#/planner/new?q=` form; see Planner) keeps its addresses and marks Aufgaben; Aufgaben links it from
its Idee group. Mehr (`#/more`) is a page; see [Mehr](#mehr).

| Width | Navigation |
| --- | --- |
| 1024 px and up | A rail of 216 px beside the page with Chat, Wartet auf dich, Arbeit and Mehr. The header's Menu button collapses and restores it. |
| 768 to 1023 px | The same four entries as a drawer over the page; the Menu button opens it. Escape, the scrim, Close menu and choosing an entry close it, and the focus goes back to the button. |
| Below 768 px | A bottom bar of Chat, Wartet, Arbeit and Mehr, with no Menu button. Mehr opens the Mehr page, not a drawer. The four entries share 320 px (80 px each); a label may wrap and every entry stays at least 44 px high, with no horizontal scroll. |

Each address marks its parent entry current:

| Entry | Opens | Also stays current for |
| --- | --- | --- |
| Chat | `#/` | `#/chat`, `#/chat/<name>` |
| Wartet auf dich (Wartet) | `#/cockpit` | `#/inbox`, `#/inbox/<kind>/<ref>`, `#/reviews` |
| Arbeit | `#/board` | `#/ticket/…`, `#/plan/…`, `#/planner`, `#/planner/<id>`, `#/planner/new`, `#/agents`, `#/overview`, `#/session/<name>` |

Inside Arbeit the segment Aufgaben stays current for `#/board` (with `?status=` and `?kind=`),
`#/ticket/…`, `#/plan/…`, `#/ticket/<id>/changes/<bead>`, `#/planner`, `#/planner/<id>` and
`#/planner/new`; the segment Agenten for `#/agents`, `#/overview` and `#/session/<name>`.
| Mehr | `#/more` | `#/more/delivery`, `#/more/usage`, `#/more/release`, `#/more/health`, `#/more/discoveries`, `#/queue`, `#/roadmap`, `#/automation`, `#/graph…`, `#/settings…`, `#/devices` |

The six former Cockpit and Dashboard addresses redirect by replacing the address, so Back skips them:

| Old address | Opens |
| --- | --- |
| `#/cockpit/delivery` | `#/more/delivery` |
| `#/cockpit/usage` | `#/more/usage` |
| `#/cockpit/release` | `#/more/release` |
| `#/cockpit/discoveries` | `#/more/discoveries` |
| `#/dashboard[?range=…&group=…]` | `#/more/delivery` with the same query |
| `#/dashboard/usage[?range=…&group=…]` | `#/more/usage` with the same query |

Any other `#/cockpit/<page>`, `#/dashboard/<page>` or `#/more/<page>` is "Nothing here".

The parent is `aria-current="page"` on its own landing address and `aria-current="true"` anywhere
deeper. Login, unknown addresses and the design reference page `#/design` select no entry; Design is
in no navigation but still opens at its address. Every address that worked before still opens the
same content. These are grouping changes in the existing shell, not parallel pages: the same hash
router, view registrations, browser history and server endpoints serve each destination at every
width.

### The "+" sheet

A **+** sits in the shell header at every width and in the chat header, because below 768 px a
conversation is full screen and hides the shell header (console-chat-first-stage-2). Both open one
sheet, **Neuer Chat** (console-simple-new-chat): the text field, focused, the existing Dictate control
where this Console offers dictation (it never sends), one chip naming the default target, for example
"Claude · Standard", and one **Senden**. There is no outcome row, no Weiter and no hint step.

The default target is the first entry of the host's planning routing (`GET /api/v1/routing`) whose
runtime is ready, at tier standard, or at the entry's first listed tier when standard is not allowed.
Tapping the chip expands, in place, the agent chips (Claude, Codex, Pi; only runtimes whose
capabilities read has no error **and** that the routing lists at the chosen tier) and the tier chips
(routine, standard, complex). With no ready routed entry there is no default and the sheet says *Für
die Planung ist auf dem Host noch keine Laufzeit freigegeben*.

**The tap on Senden is the confirmation**: no browser confirmation follows. One tap posts one
`session.start` with the agent, the tier, the text, `confirmed: true`, the form token and one
idempotency key per unchanged agent, tier and text, so a double tap or a retry starts one session.
Typing and opening the chip post nothing. One Planner session starts next to the orchestrator through
`nogg session launch --role planning --agent <a> --tier <t>`, never with `--full-access`, and the text
is its first message. Senden closes the sheet at once, and the pending start is at once the first entry
of the conversation switcher and of the chat landing's list, named by the first line of its text and
marked *wird gestartet* (*nicht gestartet* after a refusal); only this tab's starts are shown. When the
session list names the session the start returned, that session replaces the entry.

**The starting conversation.** Senden also opens the start's own address
`#/chat/start/<key>` at once: the ordinary chat layout with the owner's text as a sent bubble *Wird
gesendet*, the status *Der Chat wird gestartet* and an inactive composer. When the start returns a
session the address is replaced (Back skips the starting view) by the conversation `#/chat/<name>`,
whose first row the receipt rule shows as the owner's, so the bubble is never shown twice. When the
session started but its first message did not arrive (`first_message: failed`), the view says so,
keeps the text, links the conversation and sends nothing again. A refusal shows a fixed German
sentence for its code (or a generic one), never the server's text, puts the text back in a field with
**Senden** (the same key until the text changes; a changed text is a new start at its own address)
and **Verwerfen**, which drops the start. A reload shows the same view and asks again with the same
key. Only a fourth running start is refused in the sheet itself, which comes back with its sentence and
the text. The server repeats its checks before any
grant: a runtime whose capabilities read has an error is refused with `409 agent_not_ready`, one the
planning routing does not list at that tier (or any runtime when the routing file is absent, invalid or
unreadable) with `409 agent_not_listed`, a body without `confirmed` with `400`; nothing reaches
`nogg`.

Senden needs an enrolled owner device; on another device it is disabled with a link to Geräte. Senden
is disabled while the text is empty or no target exists. The sheet posts nothing but `session.start`
and starts, wakes, loops or dispatches nothing else; `#/planner/new`, the Board's "Neues Ticket" and
the Ideen form stay as they are.

### Mehr

`#/more` lists the rarely used pages in groups, each one tap away, and starts, wakes or sends
nothing:

- **Lieferung & Verbrauch**: one page with four tabs, Lieferung (`#/more/delivery`), Verbrauch (`#/more/usage`), Release (`#/more/release`) and Zustand (`#/more/health`); Lieferung and Verbrauch end with the Dashboard history under "Verlauf";
- **Reihenfolge**: Warteschlange (`#/queue`), Roadmap, Automatik and Graph;
- **Funde**: `#/more/discoveries`;
- **Einstellungen** (`#/settings`) and **Geräte** (`#/devices`);
- **Hilfe**: the five-step guide, always shown here, also once the project has tickets;
- **Dieses Gerät**, collapsed: the theme control, the notification opt-in and the install hint.

Every former navigation target except Design is one of the four entries, an Arbeit segment or one
tap from Mehr.

The Console is German first: `index.html` declares `lang="de"`, and every Console-owned label,
message, empty state and refusal comes from the shared message table (`console/web/messages.js`),
which holds a German entry for each English one. A missing German
message falls back to English; user and repository content such as task titles, Bead names, pull
request titles, transcript text and command output stays unchanged. No German text outside the
collapsed "Im Terminal" detail of an empty or error state names a `nogg` command: an ended login
says to fetch a new login link on the host, and the command itself is in that detail. The not-found
page links to Chat with "Zum Chat". The phone's waiting-list count
matches its visible rows. Dismissing or deferring a row is held for an enrolled owner on the host and
on a device that is not enrolled in this browser (see the waiting list below); it does not
acknowledge the item or write to a Bead. The Console's existing
authentication, owner checks, confirmation, audit and read/write boundaries continue to govern every
action. The mobile layout does not grant access or add an action.

Chat treats an explicit named route as authoritative: if that transcript is no longer available,
the page reports the unavailable transcript instead of silently switching to another session. The
root selector tries recorded Orchestration Agent entries newest first and stops at the first chat
read that succeeds. A failed session-list read, an empty orchestrator list, or unavailable
transcripts all end in a safe empty state; none of those cases start an agent or create a chat.

Devices shows only active paired devices. Pairing offers the existing short-lived code flow and
shows its expiry; the code remains one-use. Revocation always asks for confirmation before calling
the existing owner endpoint. If an owner check or write is refused, the existing Console message is
shown and the server's authorization decision remains final. An unenrolled device can enrol or pair
from this route, but it never sees a device list until the owner check succeeds.

The bottom bar respects the phone's safe area and steps aside while a text field has the focus, so the
keyboard never covers a control (the page asks for `viewport-fit=cover` and
`interactive-widget=resizes-content`). The page has no horizontal scroll at 320 px; a long section
name wraps, and tables, the graph and code scroll inside their own box.

## Chat

The root address (`#/`) and `#/chat` open Chat. The Console reads the current session list, then
checks the recorded Orchestration Agent sessions newest first through the authenticated
`GET /api/v1/chat/<name>` read. It selects the first transcript that is available. This is the same
bounded, read-only transcript used by a named chat link; opening Chat never launches or resumes an
agent, sends a message, or writes to a session. Sending is the separate Reply flow below.

A link such as `#/chat/nogg-orchestrator-codex` continues to select that recorded conversation. It
keeps Chat current in the navigation. If no recorded Orchestration Agent transcript is available,
the page says so and, when the session list holds other recorded Planner or Lead conversations,
lists them as links to their `#/chat/<name>` routes with the selector's labels and order. The landing
reads no transcript for them, starts nothing and stays on the root route; with nothing recorded it
explains that there is no conversation to show and that it will not start a session. If the
session list cannot be read, it shows a safe empty state rather than treating the failure as an
empty transcript. A direct `#/session/<name>` link remains a session detail page and keeps Agents
current in the desktop navigation and Arbeit current in the phone bar.

**A new chat that is still starting** (console-chat-hub-stage-3). When the first read of a
conversation fails with `transcript_missing`, `transcript_unavailable` or `pi_identity_unverified`
and the session list shows it open and started less than 10 minutes ago, the page shows one
compact line **Sitzung startet …**, retries with the usual capped back-off and opens the composer
on the first good read. Past 10 minutes the earlier notice applies. Whenever a conversation's read
fails, its composer stays inactive with that state's reason and offers **Stattdessen den
Orchestrator fragen**, which only prefills. The first message of a session the "+" sheet started
shows as yours: it matches the SHA-256 of the start receipt of that very session, never another.

Directly above the composer of every conversation the **agent strip** counts the Planners and Leads
that run now, from the same one read of the session list: "● 2 arbeiten · 1 braucht dich", or
"Gerade arbeitet kein Agent" when none runs (also without the session read). It is hidden while the
on-screen keyboard is open. The strip is one button that opens the **agent sheet**: a dialog listing
the running Planners and Leads with the same rows as Arbeit › Agenten ([Agents](#agents)) and a link
"Alle Agenten ›" to that page. The strip and the sheet hold links only: they cannot start, wake, stop,
nudge or steer a session. The strip is no longer in the conversation's ⋯ menu.

**Wide screens.** From 1024 px the conversation keeps its column and gains a right panel. The panel
lists what waits for you (title, kind and age; each row is a link that opens Wartet auf dich with
that row open, `#/inbox/<kind>/<ref>`) and the running Planners and Leads with the agent rows of
Arbeit › Agenten. It holds links only, posts nothing and reads nothing of its own: the shared
attention read and the conversation's one session-list read feed it. Below 1024 px it is not drawn.
From 1024 px Aufgaben shows its status columns and the changes reader shows its file list beside
the diff; from 1440 px a ticket shows Überblick and Plan side by side while either is chosen. The
sheets and the agent strip move only when the system does not ask for reduced motion
(`prefers-reduced-motion`).

The Chat view uses the existing transcript cursor in this browser's local storage. Its chat API is
authenticated and read-only; the page renders transcript content as safe Markdown (below), retains
its bounded message window, and pauses polling when the page is hidden. A new message appears within about 3 seconds while the
conversation moved in the last two minutes; in a quieter conversation the page reads at most every
15 seconds, so a new message can take up to 15 seconds to appear. A new message, a finished send
or a return to the page reads at once and restores the 3-second pace. Browsers asking for the same
session and cursor at the same moment share one read on the Console. The named chat route remains
available for links from sessions and external bookmarks.

The Orchestration Agent asks you questions as ordinary chat text, with numbered choices when there
are choices; answer with a normal chat message (for example `2`). It does not open a question
dialog, which could only be answered at the terminal (see the Orchestration section of
[the operating model](operating-model.md)).

### Who a row is from

Each row names its sender: **Du** (the owner), the agent, or **System**. A user-role row the
runtime or Nogging made rather than the owner is a system row: a Nogging delivery (text starting
`[nogg `, labelled **Nogging**), a row Claude marks as meta or as a compaction summary, a row that
holds only harness tags (`<system-reminder>`, `<task-notification>`, `<cross-session-message>`,
`<command-…>`, `<local-command-…>`, each also with attributes), or an injected instruction block
(`# AGENTS.md instructions`, `<environment_context>`, `<user_instructions>`). A Codex user row is a
system row too when it starts with `<recommended_plugins>`, `<codex_internal_context>`,
`<hook_prompt>` or `<send_user_message_queue>`, or Codex marks it `client_authored: false`; the same
tag quoted inside a typed text stays **Du**. A system row shows as one folded line, its label
and first line; a tap expands the full text, so nothing is hidden for good. It is never drawn as
the owner and never counts as unread, so a run of deliveries draws no unread divider. An agent's
own row is never reclassified.

In a Planner, Lead or specialist conversation a text is **Du** only when this Console sent it to
that session; a kickoff, an Orchestrator brief or a dispatcher note shows as **Eingabe**, described
as not sent from this Console, in a neutral bubble. The Orchestrator conversation keeps the rule
above, because the owner also types there at the terminal.

**Du is not proof of authorship.** In a Planner, Lead or specialist chat a user row shows as
**Du** when its text matches the digest of a Console send receipt for that session and
conversation. A receipt counts from the moment it is written as `pending` just before the send (a
row can only exist once the text was delivered), even if delivery was never established, and the match compares only the text's digest. So a later identical short text in the
same session and conversation (for example "ok" typed by someone else, or a replayed message) can
also show as **Du**. Treat the label as a display hint; see `docs/console-api.md` for the rule.

### Markdown and copying code

Message text renders a small Markdown subset: paragraphs, line breaks, inline code, fenced code
blocks, **bold** and *italic* text, ordered or unordered lists, headings, pipe tables, block quotes
and horizontal rules. The Console builds only these elements and text nodes after the usual length
and control-character limits. HTML-looking text, link syntax and image syntax stay visible as plain,
inert text, also inside a heading, a table cell or a quote; nothing becomes a link, an image or a
control.

Every heading level (`#` to `######`) shows in one bold heading style. A pipe table needs a
separator row (`| --- | --- |`) under its header; without one, the pipe lines stay a paragraph. Its
cells keep inline code, bold and italic and wrap within 16 rem each, and a table still too wide
scrolls sideways inside its own box, never the page. A table keeps at most 12 columns and 100 rows: surplus cells join the last cell, and
surplus rows continue as plain text below it. Lines starting with `>` form one quote (quotes do not
nest), and `---`, `***` or `___` on a line of its own draws a rule.

Code appears in a monospace face and keeps its spaces. A fenced block and a runnable inline span
do not wrap and scroll sideways in their own box; any other inline code (a long path, say) wraps
inside its message, so nothing pans the transcript on a 390 px phone. An unread row carries a
small accent dot at its own leading edge, named *Ungelesen* for assistive technology, so every
row of a grouped burst shows it, not only the one with the byline. A fenced
block spans the full message width, with its **Kopieren** button in a small row above the code. Every fenced
block, and every inline code span that looks runnable (it starts with `!`, `$`, `./`, `../` or `/`,
or is a command word followed by arguments), has a **Kopieren** button of at least 44 px. Pressing it
copies exactly the displayed code, without backticks or the fence label, using the browser
clipboard. On plain HTTP, when the clipboard API is missing, or when writing is refused, the button
selects only that code so you can copy it with the browser's or phone's own copy action. Either way
the button briefly shows **Kopiert**. Copying never runs, sends or stores the code.

The conversation's title in the header (role and runtime) is a button that opens the **Gespräch**
switcher sheet (console-chat-first-stage-3). It lists the recorded Orchestrator,
Planner and Lead sessions of a supported runtime (Claude, Codex or Pi) from the same authenticated
session list, grouped as **Orchestrator**, **Planer** and **Leads** (sessions that have not ended,
newest first within each), **Meine Planer-Chats** (on an enrolled owner device only: up to ten
newest private drafts, each opening `#/planner/<id>`; their list is read once, when the sheet first
opens) and **Beendet** (the ended conversations, each marked as ended). Specialists, loops and other
roles are not listed; a conversation opened by a direct link that is not in the list leads the sheet
as the current entry. Choosing an entry changes only the route to
`#/chat/<name>`, so the selection survives a reload or a bookmark, and that route performs the
existing bounded transcript read. Each conversation keeps its own unread cursor, keyed by session,
agent and conversation, so reading one never marks another read. An entry whose conversation holds
agent messages newer than this device's cursor ends with **● neu**, and the Chat entry of the rail
and the bottom bar shows how many conversations do. While a conversation is open, its title in the header shows a
dot and the number of the *other* conversations that hold such messages (the open one never counts
itself; at zero nothing shows), on every width and also full screen on a phone where the rail and the
bottom bar are hidden; the button's accessible name says it (*…, 2 weitere ungelesen*). The marks come from a bounded read
that puts conversations that have not ended first, so a running Planner or Lead is marked, and
returns only where each conversation's newest agent message is, read no more often than the
waiting count and counted again at once when you read a conversation. A conversation this device has
never opened counts only for messages newer than when it first saw it, and one the read could not
place is neither marked nor taken as read. A session started from this device's "+" sheet
(its name, at most the 20 newest, in local storage, never text) counts as never read, so its
first reply is marked. The sheet re-reads the session list each time it opens (a read at most
15 s old), so a Planner started meanwhile is listed; when that read fails it says **Liste nicht
lesbar** with a retry rather than an empty list. Read state stays on the device. Switching never starts, resumes,
sends to or controls a session. If the session list cannot be read, the sheet shows only the
current conversation.

Beside the send icon the composer names its target as text, **an <Rolle> · <Titel>** (the role
and the session's Bead or planning id, else its name); the label never enters the send request.
When the session list shows a Planner's or Lead's session as ended, or does not list it, the
composer is drawn inactive with the reason **Agent läuft nicht** and sends nothing. Its one button,
**Stattdessen den Orchestrator fragen**, leaves the one-shot prefill "Zu <Rolle> <Name> (Ticket
<Bead>): " and opens `#/chat`; the orchestrator's composer takes it as its value, and nothing is
sent until you tap send. The orchestrator's own conversation is never disabled by this rule, and a
running target's send request is unchanged. If the session list cannot be read, the composer stays
as it was and the server's refusal decides.

While the selected session's status is working, the newest end of the conversation shows one
compact line, **{agent} arbeitet …** (English: *{agent} is working …*), with a quiet pulse that
stops under reduced motion. It is not a message: it never counts as unread, is not a send
confirmation and never covers the messages or the composer. Assistive technology hears it once
when it appears, not on each refresh. It disappears when the status leaves working, and an
unknown or ended status shows nothing. The status comes from the Console's live session updates
and the session reads the view already makes, never from an extra transcript read, and the line
changes only when the conversation itself refreshes. The open-question line stays as it is.

**Pinned cards.** Above the composer a conversation pins the Pi search cards whose `session` is its own
name, and, while that session's blocked report is answerable, the same question card as on Wartet in
place of the open-question line. The pinned card and the Wartet card share one unsent draft per
session in this page. A terminal dialog question keeps its line.

The same line also names two waits. When the session has reached a usage limit it says
**{agent} hat ein Nutzungslimit erreicht** (*{agent} has reached a usage limit*). When the session
waits for input and no open question dialog is shown, it says **{agent} wartet am Terminal auf
eine Bestätigung** (*{agent} waits for a confirmation at the terminal*) with a link to the session
page; an open question keeps only its own line. Both follow the working line's rules: announced
once, not a message, not unread, gone for any other or unknown status.

When Claude Code itself stops with an error, such as an expired login or a usage limit, the chat
shows that row as a notice of the runtime, labelled **Claude-Laufzeit** (*Claude runtime*) in a calm
warning style, not as the agent's reply. It still counts as unread and is announced, so you learn
that the agent has stopped. The Console never answers such a dialog or runs `/login` for you.

A message with pasted screenshots shows a short note under its text, **1 Bild** or **n Bilder**
(*1 image*, *n images*), or the note alone when it has no text. The images themselves are not shown
and their data never reaches the Console. A message longer than 12 KiB is cut there and ends with
a short **gekürzt** (*shortened*) note. Next to the note, **Ganzen Text lesen** (*read the whole
text*) reads that one message once and shows it whole in place, up to 128 KiB; a longer text
keeps its note. The whole text stays in page memory while the conversation is open and survives
repaints; leaving the conversation drops it. A failed read keeps the shortened text and shows a
fixed line, **Der ganze Text konnte nicht gelesen werden.**, with **Erneut versuchen** (*try
again*). Reading a text whole is not reading it: it moves no read cursor and changes no unread
state.

When a message counts as read: on a phone, a message is read once it has been fully inside the
transcript pane (or has filled the pane, when it is taller). The cursor advances to the last such
message, never past a message not yet shown and never past a range that is not loaded yet; being
at the bottom alone marks nothing read. Where a conversation opens: on every width an open, a
switch of conversation and a return to the chat route land at the newest message, also when
unread messages lie above; those stay unread, and the unread divider stays in the transcript where
you find it by scrolling up. When it follows: while you are at the newest message, a new message,
your sent message and a change of the pane's size (keyboard, composer, rotation) keep it in view.
The view follows a new or sent message with a smooth scroll, or at once when the system asks for
reduced motion (`prefers-reduced-motion`).
Once you scroll up yourself nothing moves the view; a pill above the composer then reads
"N neue Nachrichten ↓" (or "↓") and a tap lands at the newest message and follows again. Coming
back to the Console from another app keeps your state: at the newest message you see what arrived
meanwhile, scrolled up you stay where you were. The pill's accessible name says how many unread
messages lie below the visible area.
On a desktop the cursor moves only with the explicit "mark latest as read" control (44 px high).

### Replying to the orchestrator, a Planner or a Lead

Below a recorded **Claude or Codex** orchestrator transcript, and below a recorded **Claude, Codex
or Pi** Planning or Lead session's transcript, the Chat view shows the **composer** at once. The
landing itself stays transcript-only. The composer sits in a **chat dock** at the bottom edge of
the Chat view, so it stays reachable while the transcript scrolls; on a phone it rests above the
bottom bar and, while you type, on the on-screen keyboard (the bar steps aside and the viewport
resizes), clear of the safe area. The composer is **one compact row**: a text field that grows with
its text to a bounded height (less while the keyboard is open, so **Send** stays visible and the
transcript keeps a readable height), a clear control while there is a draft, dictation as a
microphone icon when it is offered, and a 44 px **Send** control. There is no heading, visible
label or hint in the row; the field keeps "Message" as its accessible name. The byte counter
appears only near the 4096-byte limit. The dock is drawn with the view, before the transcript read
answers; its field and send icon stay inactive until the read names a conversation you can answer,
and a conversation you cannot answer (a Pi orchestrator, a specialist) shows one short line instead.
The send icon is disabled while the field is empty or blank. **Enter adds a new line** on every
width; nothing sends from the keyboard. The field stays editable at all times. After a send the
focus does not return to the field, which empties and lets go of the focus so a phone keyboard closes. The field
takes the focus only when you tap it. The dock changes placement only; every check below is unchanged.
A specialist, a Researcher or any other session has no
composer, and no other page (a session detail, the planner chat) has one.

1. The composer is ready when this browser has a valid Console login on an enrolled or paired
   device (see Devices). A chat send needs **no terminal code**: the per-message
   step-up was removed for chat sends and for dictation, and no Console act asks for a step-up.
2. Type the message: plain text, at most 4096 bytes. The clear control (**×**) empties the row.
   A message may not start (after blanks) with `!` or `/`: Claude Code would run it as a shell or
   slash command, so the Console refuses it (`command_prefix`). The text is pasted literally, as one
   message, however many lines it has.
   The draft lives only in the page's memory; it is never written to browser storage.
3. The **explicit tap on the send icon is the confirmation** (Product Owner decision
   2026-12-16): there is no separate confirm step. The recipient (the agent and session the message goes to) and the reason (you reply from this enrolled, logged-in device and
   confirm each message with its send tap) are the icon's accessible description; the text you
   send is the text in the field. While a send is in flight a second tap posts nothing. Only
   that tap posts `POST /api/v1/planner/chat-send/<session>` with a fresh idempotency key, the text, `confirmed: true` and the transcript's agent and
   conversation.
4. The tap puts the text at the **end of the transcript** at once, as your message marked
   **Wird gesendet** (*Sending*), before the Console answers, and scrolls there even when you were
   reading further up. Only the sent text leaves the field; the field stays
   editable, lets go of the focus so the phone keyboard closes, and keeps whatever you type
   meanwhile. There is no "sent" notice. The marker is display only: it does not say the message
   arrived, it writes no receipt and it never changes who a transcript row is attributed to.
   It is replaced by its transcript row once, whichever read brings that row: a new poll, a
   filled gap, an older page or the jump to the latest messages.
5. The result is **Delivered** (`started`), **Queued** (`queued`) or **Unverified** (`unverified`:
   the transport could not confirm it, the answer was lost after the request left, or the Console
   answered with a server error such as a gateway 502, 503 or 504, which can come after delivery).
   All three stay quiet: no notice, and nothing is **ever sent again**
   automatically. When the transcript has still not shown an unverified text 90 s after the
   answer, its bubble gains a small **Erneut senden** (*Send again*) icon button, offered until
   8 min after the send tap: one tap posts once more with the **first attempt's idempotency
   key** (kept in page memory only). Inside the server's 10 min in-memory key window a message
   that did arrive is answered from the receipt instead of delivered again; a Console restart
   inside that window forgets the key, so a resend after it can deliver a second copy. An unverified message only carries a subtle mark, which fades after about
   twenty seconds while the message itself stays. The next read that brings a *new* message of yours with the same
   text replaces one waiting message, so it shows once; a row that was already there before the
   tap, or an agent or input row, never does. Leaving the page or switching the conversation drops
   waiting messages; they are never written to storage.
6. A **definite failure** — a refusal with its reason (a 4xx answer), a session that is gone, or a step that failed
   before the send left (offline, no form token: **Nothing was sent**; an ended login shows the
   login notice) — removes the waiting message and shows one compact notice that clears itself
   after a few seconds. The text goes back into the field when it is empty; when you have typed
   something new meanwhile, your new text stays and **Text wieder einsetzen** (*Put the text back*)
   offers the exact unsent text without sending it. A retry is always a new tap of your own.
   The composer is drawn at once; the dictation control appears when its status arrives.

**A question the agent asked in a dialog.** When an agent opens a runtime question dialog (Claude's
`AskUserQuestion`), the transcript shows it as one agent message marked **Frage** (*Question*): each
question with its choice labels and their descriptions as a list, bounded and sanitized like any
message, so markup in a label stays text. The answer recorded for that dialog follows as your
answer. Every other tool call and tool output stays hidden, and an answer that matches no shown
question is left out. When a read starts between a question and its answer, the question is looked
for at most 1 MiB back and for at most 8 answers per read; an answer whose question lies further back,
or beyond those 8, is left out rather than shown without its question. While the newest question has no answer and the session list reports the
session as **Eingabe nötig** (*Needs input*), one compact line says the question is answered at the
terminal and links the session page; it clears itself when the answer arrives. Codex and Pi
dialogs show only where their transcript records the question in a parseable form; today neither
does, so nothing changes for them.

The server checks, in this order and before anything reaches the agent: the login session, the
exact same-origin request (the Origin must be the Console's own) and JSON body, the CSRF token, the enrolled device, the idempotency key (a
repeated key of the same session returns the first result of an attempt that may have reached
the agent and sends nothing; a refused attempt is not kept, and the browser mints a new key for
every confirmed attempt; the same key with another text is refused), then the confirmation and bounds of the body.
An expired login or a revoked device is refused (`login_required`, `owner_required`) and sends
nothing. `nogg ticket chat-send` then checks, last, that the target is still the
selected canonical Claude or Codex orchestrator or a recorded Claude, Codex or Pi Planning or
Lead session, that its agent and conversation are those you
read, and that it is running, and delivers once through the serialized `session send` path. It
refuses `unknown_session`, `not_orchestrator`, `unsupported_role`, `unsupported_agent`,
`stale_target` or `not_ready` without sending.

The text reaches `nogg` only on the standard input of the one `nogg ticket chat-send` call. The
Console's single-use grant file (mode 0600, removed after the call) holds the target, the byte
length, the SHA-256 and the idempotency key, never the text, and `nogg` refuses a grant that holds
it. Input that is missing (`text_required`), larger than 4096 bytes (`too_long`), not UTF-8 or
different from the confirmed length and SHA-256 (`bad_grant`) is refused before delivery. The text
is never put in a command argument, an environment variable, a Console log or a session event. The audit (`audit.jsonl`) records each send with the time, a session
hash, a short device hash, the target, the agent, the outcome, the byte length and the SHA-256 of
the text, never the text. `nogg`'s per-key receipt under the Console state holds the same fields.
Wake, dispatch, loops and the Inbox are unchanged.

### Attaching images

The orchestrator conversation's composer has an attach control (📎), and so has the conversation of a
running Planner or Lead. An ended Planner or Lead, a specialist and any other role have none. It opens the phone's picker (camera or library). A message holds at most **four** images.
The browser decodes each one (a format it cannot decode, such as HEIC on a browser without HEIC, is
refused in place with a short notice), scales it so the longer side is at most 2048 px and re-encodes
it as JPEG at quality 0.85, or as PNG when it has transparency; re-encoding drops EXIF and location
data. Each image shows as a thumbnail with a remove control. Nothing is uploaded before Send.

Send stays one tap. The browser first uploads each image to `POST /api/v1/planner/chat-images`, then
posts the message once with the returned ids. If an upload fails, nothing is sent, the draft and the
thumbnails stay, and a compact notice says why. With an image the text may be empty.

The server takes JPEG and PNG only, judged by their magic bytes, at most 6 MiB decoded and 8192 px per
side, and at most 20 unsent uploads per login session. It strips the remaining metadata and keeps each
image privately under the Console state (`chat-images/`). Only the device that sent an image sees it
again (below). `nogg ticket
chat-send` appends one line `[Bild vom Product Owner: <absolute path>]` per image to the text, in order,
and the orchestrator opens the file with its file tool. For a Planner or Lead the line names a
private copy in that session's own worktree, `<worktree>/.nogging/chat-images/<id>.<jpg|png>` (0600,
ignored by a `.gitignore` of `*` there, so `git status` stays clean and it is never committed). Each
later image delivery into that worktree first prunes the folder: copies older than 14 days go, then
the oldest beyond 50. `nogg session stop` removes the stopped session's copies from its own
worktree (only stored-image files directly in that folder, never through a link, and only when the
directory is a worktree of this repository); the folder and its `.gitignore` stay, and a failure never
fails the stop. A resumed session reads no old copy: send the image again. A session that ends by
itself keeps its copies until the next delivery or the worktree's cleanup, which removes the folder. A session
whose directory is not a worktree of this repository, or whose `.nogging` or `chat-images` is a
link, takes no image. Images for any other target
(`images_not_allowed`) and a message whose image is gone or not a private image file
(`missing_image`, `bad_image`) are refused whole; nothing is sent.

**Retention.** An unsent upload is removed after one hour, a sent image 14 days after its send, and the store
keeps at most 500 files and 200 MiB. At the cap unsent images go before sent ones, the oldest first,
and an image whose send is in flight is never removed; an upload that finds no room is refused
(`store_full`, 507) before anything is written. Pruning runs on each upload, before a send is checked
and when the Console starts; a send naming an image that has aged out is refused (`unknown_image`). A
file left by an earlier Console process can no longer be sent, so it goes after one hour, counted from
its modification time (never later than when the Console first saw it). `nogg doctor` does not report
on the store.

**In the transcript.** In your own bubble a line exactly of the form
`[Bild vom Product Owner: <absolute path>]` whose path lies directly in a `chat-images` directory shows
as a **Bild angehängt** chip; the path is not shown. On the enrolled device that uploaded the image,
the chip turns into a thumbnail at most 160 px wide once the Console has read it back; tap it to see
the image at the pane's width and tap again to close it. Another device, an unsent or expired image,
or any refusal keeps the plain chip without a notice, and a device that is not enrolled reads
nothing. A sent image stays readable for its 14 days across a Console restart. Any other text, including a look-alike line
outside that directory or an agent quoting the line, stays text. While a message is pending, its
bubble shows the local thumbnails until the transcript holds the message.


**A prefill never sends.** A Wartet card's "Orchestrator fragen" leaves a one-shot suggestion for the
orchestrator's composer in this browser's session storage (cleaned like a `#/planner/new?q=` prefill,
at most 2000 characters). The orchestrator conversation's composer takes it once when it mounts, as
the field's value only, and drops it when it is older than two minutes. If the field already holds
text, that text stays and a quiet **Vorschlag einfügen** adds the suggestion on a tap. The send rules
are unchanged.
### Dictating a message

Inside the composer, and only there, dictation needs **no terminal code** (console-chat-voice-direct):
a valid Console login on an enrolled, unrevoked device is enough, the same identity check as a
chat send. The microphone sits in the composer row; **Dictate** records one
German utterance. Nothing listens before you press it: the browser asks for microphone permission,
**Stop and recognize** ends the utterance and **Cancel dictation** discards it. The recognized
text is appended to the draft; edit it, then send it with **Send…** and its ordinary
confirmation. Dictation never sends. A refused permission, an unsupported browser, a cancel or a
failed recognition leaves the draft exactly as it was and tells you to dictate again or type.

The audio is captured as 16 kHz mono 16-bit PCM, kept only in page memory (at most 30 s) and
posted once to `POST /api/v1/planner/chat-voice/dictate` with the CSRF token, the same-origin
request and the enrolled device's owner cookie; a missing or expired login, an absent, ambiguous or
revoked device, a wrong CSRF token or a foreign origin is refused before any recognizer runs. One
dictation runs at a time per Console, and dictations and cloud consents are each limited to 10 per
login session and 30 per Console in 60 s; one over the limit gets `429 too_many_dictations` with a
`Retry-After`, runs no recognizer and issues no consent, and the composer names the wait in one line
and keeps the draft. The Console writes it to a private temporary directory, runs the local recognizer
on it once (20 s limit, argument vector only, no shell), and removes the directory in every
outcome. Neither audio nor recognized text is logged, audited or stored; the browser zeroes its
copy afterwards.

**Choosing the recognizer.** The Console ships no model and downloads none, ever, on microphone
use. The operator installs a German-capable local recognizer (for example the Moonshine
German runtime or Parakeet TDT through sherpa-onnx, which the
Pi 5 speech benchmark (`docs/research/console-chat-hub-speech-benchmark.md` in the Nogging repository) timed) and records it in
`voice.json` in the Console state directory:

```json
{ "local": { "name": "Moonshine de small", "language": "de",
    "command": "/opt/stt/bin/recognize", "args": ["--model", "{model}", "{audio}"],
    "model": "/opt/stt/models/moonshine-de-small",
    "gate": { "wer": 0.09, "rtf": 0.42, "phrases": 40, "report": "/opt/stt/gate-2026-12.md" } } }
```

The command reads the WAV named by `{audio}` (appended when no argument names it) and prints the
text on stdout. Voice is offered only when the model path exists and the recorded **gate** passes:
on at least 20 representative German phrases (owner-style instructions with names, numbers and
technical words), measured on the delivery host, a word error rate of at most 15 % and a
real-time factor of at most 0.75. The benchmark is timing evidence only; it scored no accuracy,
so its numbers do not pass the gate. The gate figures are **operator-attested**: the Console does
not measure them, it only checks that the recorded figures meet the gate and that `report` names
an existing file (an absolute path) on this host. Recognition is utterance-at-a-time, not
streaming: the recorded utterance is recognized once after Stop. Whisper small int8 (RTF 1.27–3.06 on the Pi 5) fails the
latency criterion and is not shipped for live dictation. Without an accepted recognizer the
composer reads "Dictation is unavailable" and typing works as before;
`GET /api/v1/planner/chat-voice/status` reports the reason (`not_configured`, `not_german`,
`gate_not_passed`, `model_missing`, `runtime_missing`, `bad_config`).

**Cloud recognition** is unavailable. Only a recorded Product Owner decision may add a `cloud`
entry (`"enabled_by_product_owner": true`, a `provider` name and an HTTPS `endpoint`). Even then
it is a fallback when local recognition is unavailable or fails: the browser names the provider
and asks for consent for this one utterance; declining sends no audio and keeps the draft, and a
consent covers only the current utterance, never a stored or earlier one.

## Devices

`#/devices` is the device-management page, Geräte on Mehr. Planner now contains private drafts
only. Devices uses the existing private Planner owner API and first checks whether this browser is
enrolled. An unenrolled browser sees the existing enrol and pair choices; an enrolled browser sees
the active devices, can request a one-use pairing code, and can revoke a device after confirmation.

The Console login does not itself grant access to another owner's devices. The API continues to
require the existing owner cookie and its normal CSRF checks for writes. Pairing and revocation keep
their existing refusal responses, owner checks, audit records and server routes. Revoking a device
ends that device's draft access immediately while leaving its Console login in place. These controls
are reachable from Devices without moving or weakening the owner boundary.

Settings, the Dashboard, Delivery and the other rarely used pages are on Mehr; Design opens only at
its address. The theme control is under Mehr › Dieses Gerät.

Back returns to where the owner was. Each history entry remembers its scroll position and the link
that was used to leave it: Back from a ticket or a session restores the list's position and puts the
focus on the card that was opened, as soon as the list has loaded (scrolling by hand cancels it). A
new visit starts at the top with the focus on the page. The Board's filters are kept while the owner
is on a ticket. The code is `web/router.js` (sections), `web/shell.js` (rail and drawer),
`web/navigation.js` (Back) and `web/css/shell.css`.

## Notifications

Two ways were weighed. Self-hosted only (the page or app open) leaves nothing on the tailnet but
cannot reach a closed phone app. A browser push service (Web Push) reaches a closed app, at the cost
of one HTTPS request per notification from the host to the browser vendor's service, which learns
only that a push went to one subscription at a given time, because the payload is empty. The
Console uses Web Push, off by default; it stays on its bind and the tailnet, and only these
outbound requests leave the host.

An enrolled device can ask to be told when something waits, without keeping the page open. It is
off until the operator sets `console.notifications` to `true` in `.nogging/config.json` and
restarts the Console; until then every notification route answers `unavailable`, no key is made
and no request leaves the host.

On Mehr, an enrolled device picks **Aus**, **Braucht dich** (only rows that ask something of the
owner: a decision, a review, a problem) or **Braucht dich und Info** (also rows that only inform).
The browser asks for permission and makes a push subscription with the host's public VAPID key;
only its endpoint and the choice go to the Console, stored with the device in the owner's private
state (`planner/owners/<owner>/push/<device>.json`). Opting out or revoking the device removes it.
Each push names a contact for the push service (RFC 8292): `console.notifications_contact` when it
is a valid `mailto:` address or `https:` URL, else the project URL.
A device that is not enrolled is asked to enrol under Ideen first. On an iPhone the Console must be
on the home screen before the browser offers notifications.

While at least one subscription exists, the Console reads the attention read at most once a minute
and builds the rows of "Wartet auf dich" with the list's own model (`web/waiting-model.js`), using
the delivery and tickets answers the Console already holds and waking no further read. A row that
is new since its last read, or whose revision changed, triggers a push: a new row that asks the
owner to act for **Braucht dich**, any new row for **Braucht dich und Info**; an attention record
that adds no row notifies nobody. At most one push per device every five minutes; rows that arrive
in between are folded into the next push. A push carries no payload. On a push the service worker
asks the Console, over the tailnet with the device's cookies, for a summary of counts only
(`GET /api/v1/planner/owner/notifications/summary`: `needs_you`, `info`, the calling owner's rows
left visible after that owner's own dismissals and deferrals) and shows "Wartet auf dich: N" with N
their sum, the number the phone bar shows beside "Wartet auf dich", or "Neuigkeiten in Nogging"
when no row waits or the Console cannot be reached. A notification has no action buttons; a tap opens
Wartet auf dich at `#/cockpit?card=newest`, which opens and scrolls to the newest visible card (by
its `since` time) and marks it with `aria-current`; the router accepts `card=newest` only and ignores
any other value. A tap focuses an open Console window and navigates it. Before it opens a new window
the service worker keeps the target and the time in its own `nogging-pending` cache, so a cold start
that loses the address still lands there: at boot `web/pending-target.js` takes that entry once and
deletes it, and replaces the address with it only for `#/cockpit?card=newest` or `#/chat`, less than
two minutes old, when the page opened at `#/` or with no hash. It never
approves, answers, releases or acts. The notifier writes no Bead, signals no session and is no part
of dispatch, loops or session wake.

With a choice other than **Aus**, a device can also tick **Neue Antworten des Orchestrators**, off
until the owner turns it on. While at least one device has it on, the notifier also reads, once a
minute, where the selected Orchestrator conversation's newest agent message is, through the same
bounded read as the Chat's unread marks (`GET /api/v1/chat-unread`, identity and cursor only), and
owes each such device a push when it advances. The first read only learns the position, and an
unknown position is neither new nor a new start. The five-minute gap per device folds several
replies into one push; the summary then adds `replies`, how many advances that push announced
(several replies between two reads count as one), and never their text. A push that also carries a
new row of "Wartet auf dich" announces no reply; the replies it folded come with the next push. The
count is held in memory only, so after a Console restart the summary answers `0`. Such a notification reads "Neue Antworten des Orchestrators: N" and a tap opens
the Orchestrator conversation; a push for a new row of "Wartet auf dich" still reads and opens as
above. The Console does not know what a device has read, so a device that is reading the
conversation can still be notified; the gap bounds that.

The routes, all behind the login, the owner cookie and (for a change) the CSRF token:
`GET /api/v1/planner/owner/notifications` (available, public key, this device's choice and
`replies`), `POST …/subscribe` `{endpoint, kind, replies}` (`kind` is `needs_you` or `all`,
`replies` is `true` or `false`, `false` when left out), `POST …/unsubscribe` and
`GET …/summary`. The code is `server/notifications/`, `server/routes/notifications.js`,
`web/notifications.js`, `web/pending-target.js` and `web/sw.js`; the security side is in
[Security model](security-model.md#console-notifications).

## Cockpit

Wartet auf dich is the Console's attention page: `#/cockpit` opens it under the heading "Wartet auf
dich", and it answers "does anything need me?". The root route `#/` opens Chat. It has no submenu:
Delivery, Usage, Release, Health and the Dashboard history are the tabs of Mehr › Lieferung &
Verbrauch, and Discoveries is Mehr › Funde (see [Navigation](#navigation) for the redirects of their
old addresses). An address such as `#/cockpit/unknown` is "Nothing here". The Agents page is the former
Overview: `#/agents`, with `#/overview` still opening it; a session's "← Agents" link goes there.

The page (`#/cockpit`, formerly "Today") lists everything that waits for the Product Owner under "Needs you", act-now
items first and then watch items, oldest first, at most 100 with the total said in words. A row shows
its level, a title that links to where it is handled (a session, a ticket, the Roadmap or the
Cockpit), and how long it has been waiting. The kinds are:

| Kind | Level | Fact |
| --- | --- | --- |
| `session-needs-input` | act now | a live session is waiting for input |
| `session-blocked` | act now | a session's current signal is `blocked` |
| `session-limit` | watch | a live session reached a usage limit (with its reset time) |
| `plan-awaits-release` | act now | a human ticket's plan waits for release |
| `result-awaits-review` | act now | a human ticket's result waits for review |
| `planner-ended` | watch | a ticket's planner ended without a plan |
| `discovery-blocking` | act now | a blocked Bead with the `discovery` label |
| `bead-blocked` | watch | a blocked Bead without it |
| `acceptance-unsigned` | watch | an acceptance report with an empty `Signed-off-by:` line whose change is still under `openspec/changes/` |
| `develop-diverged` | watch | local `develop` is both ahead of and behind `origin/develop` (local refs; the Console never fetches) |
| `ci-failing` | act now | an open pull request against `develop` has failing checks; the row links to the pull request |

The list is computed from current reads: the attention read, the delivery read (to leave out merged
work and closed pull requests) and the review-stage tickets of `/api/v1/tickets`, one row per Bead or
ticket. It is the one list of what needs the owner: owner decisions, results to review and
unresolved failures. **Details** opens a row in place: for an attention record the Inbox report's
age, source, impact, recommendation and one safe next step; for a review-stage ticket its review
evidence and a link to the ticket, where its actions are (deferring a review stays the confirmed
ticket move there).

**Question cards.** A blocked Lead's row (`session-blocked`) carries its question card open on the
row, not inside Details: the question as a quote, up to four options as chips, the text field with
its byte counter and one **Senden**, and the row's own Später and Erledigt für mich. A chip is
labelled with the exact option text and posts it on one tap; the text field is always shown and one
Senden posts it. No confirmation is asked: `ticket.answer` still carries the question's observation
and the worker's instance, needs the CSRF token, and takes one idempotency key per answer (a failed
call retries with the same key); a stale answer is refused and said. A receipt
replaces the controls, a new question clears an unsent draft, and the card never resolves on a timer.
A terminal dialog (`session-needs-input`) shows the line "answer it at the terminal" instead.

**Review cards.** A ticket at stage `review` carries its review card on the row, not inside Details:
each Bead's pull request, its state and CI, and its test proof as "Tests: n von m belegt" (no line
counts), then **Prüfen** (the first Bead's changes), **Annehmen** and **Zurückgeben…**. Accept and
reject use the ticket page's confirmations and request bodies: `ticket.accept` with `{}`, and
`ticket.reject` with the note only. The reject stays disabled until the note meets the note rules
(not empty, at most 4096 bytes, no control or invisible characters); a retry of the same note reuses
its idempotency key. The card has no send-back, release or merge control; after a reject it links
the ticket ("Weiter im Ticket"), where sending the result back to a planner or to Leads stays. Under
the actions the card reads "Zusammenführen: PR #n auf GitHub, oder den Orchestrator fragen".
**Orchestrator fragen** prefills the orchestrator's composer with a merge request line and opens
`#/chat`; nothing is sent until you tap Send.

**Pi search cards.** Each waiting Pi public search request is a card at the top of the list, above the
attention rows, and counts in the Wartet badge and in the page's summary. It shows the requesting
session (a link to its conversation), the exact query, the scrubbing note and the expiry time.
**Freigeben** posts exactly the displayed session and query; **Ablehnen…** asks one confirmation that
names the query and then posts `{}`. Both go to the owner-gated `/api/v1/planner/pi-search/<id>/…`
path with the CSRF token; a refusal such as `owner_required` is shown and the request stays undecided.
The cards have no Später or Erledigt: a request expires within minutes on the host. One shared read
of `GET /api/v1/pi-search` runs every 30 seconds while the Console is open, and every 3 seconds while
Wartet or the requesting planner's conversation is open. A Pi search raises no push. **Erledigt für mich** hides a row until its source revision changes;
**Später** hides it for 1 hour, 4 hours or 1 day, or until its source changes. For an enrolled owner
both are one owner-held record (row key, source revision, return time; never a title or text) stored
through `/api/v1/planner/owner/waiting` (see the Planner route table), so every paired device hides
the same rows; a device that is not enrolled keeps them in this browser and the list says so, with
a link to enrol or pair on Devices. Neither writes to a Bead, acknowledges a discovery, answers a
question or changes a producer. It does not acknowledge or resolve the underlying fact. When nothing waits, the page says so in words. A
source that cannot be read is named above the list ("Could not read ...") and only its own items are
missing. The phone navigation count follows the visible, non-dismissed rows and has no number at
zero.

The Cockpit only reads. The page asks the Console every 30 seconds while it is open (the navigation
count uses the same read), and the Console reads `nogg api attention` at most once every 30 seconds
from one refresher shared by every browser, only while a browser looked within the last 5 minutes.
A failed read keeps the last good list, marked stale with its age; with no good list yet the page
shows the error and the command to try. Every string is shown as text, and a link is followed only
when it is a Console address of a page that exists (or, for `ci-failing`, a plain `https://` link to
one pull request).

**Wartet auf dich** shows only what waits for you. In order
the page shows:

- *Needs you*, the decisions above, with their cards. The Wartet count equals the visible rows.
- one *health row*: "System ok" when every health line is OK, otherwise the number of lines at
  Watch, Act now or Unknown ("2 Hinweise ›"). It links to Mehr › Lieferung & Verbrauch › Zustand,
  which holds the full health table below. There is no deep-link block.

The former sections *In development*, *Next up* and *Recent results* left the page: Arbeit ›
Aufgaben shows the same work in its stages Läuft, Geplant and Fertig.

Each section has its own read and its own freshness line. When a read
fails, the section keeps the last good answer, dated and marked "the last refresh failed", and a source
never read says so in words ("The health is not available", "Results are unknown") rather than showing
an empty list. One failing source leaves the other sections and every link usable.

**Zustand** (`#/more/health`), the fourth tab of Lieferung & Verbrauch, has the *Health* table that answers "is the system healthy?". It has one line
per part, each with a level in words (OK, Watch, Act now, Unknown) and a sentence:

| Line | What it says | Watch when |
| --- | --- | --- |
| Host | the 1-, 5- and 15-minute load, the cores and the share of memory in use | the 1-minute load is above the core count |
| Tests | the heavy test slots held (each holder's stage and for how long), the runs waiting for one, and the last nightly run with its time and commit | more than 2 runs wait, or the last nightly run failed |
| Loops | how many loops are active, paused, suspended or not running, the next due run and the latest failed one | a loop's last run failed, or it is suspended |
| Pause | whether a global pause holds, until when, and the loops it keeps | the pause file cannot be used, so it pauses nothing |
| Sessions | per group, the sessions `running` and `idle`, and those ended in the last 24 hours | (always OK) |
| Develop | local `develop` against `origin/develop` and how long ago the last fetch was | it is both ahead and behind |

A part that could not be read is Unknown and says so; the other lines still answer. The session
counts are those of the Agents page for the same read, by the one session state (`running`, `idle`,
`ended`). The panel only reads: loops come through the reader of `nogg loop list --json`, the pause
through that of `nogg pause --status --json`, the test slots through the one `nogg test` uses, and
the nightly run from its state file; nothing it reads is changed, and it never fetches. The page asks
the Console every 15 seconds while Wartet auf dich or Zustand is open, and the Console reads `nogg api health` at most
once every 15 seconds from one refresher shared by every browser. A failed read keeps the last good
answer, marked stale with its age.

**Lieferung** (`#/more/delivery`) shows what is on its way into `develop`:

- *Open pull requests* against `develop`, each with its check state as a chip with words (checks
  passing, failing, running, none, unknown; a draft says so), the branch, how long ago it changed
  and the ticket it belongs to. The ticket is the Bead token in the title (`[SPEC-abc]`), else one
  in the branch name, and links to the ticket page; the pull request itself links to GitHub.
- *Recently merged*: the last 10 pull requests merged into `develop`, with their ticket links.
- *CI on develop*: the check state of the latest run on `develop`.
- *Tests, last 7 days*: runs and failures per stage (`changed`, `commit`, `bead`, `full`) and how
  long runs waited for a test slot, from the same records as `nogg test report`.
- *Develop*: local `develop` against `origin/develop`, from local refs (no fetch).

A failing pull request also appears under "Needs you" on Wartet auf dich, without anyone opening Delivery. All
GitHub data comes through one `gh pr list` call and one `gh run list` call kept in a private cache
for 60 seconds, however many browsers look; a missing or signed-out `gh` makes only the GitHub
sections say so in words, and the test and develop sections still answer. The page asks the
Console once a minute while it is open. Titles and branch names are shown as text, a pull request
link is followed only when it is a plain `https://` pull request link on the configured host, and the
page has no control: it never merges, re-runs or comments.

**Funde** (`#/more/discoveries`) lists the discoveries that wait for the next planning
session: the Beads with the `discovery` label that no planning session has acknowledged, the same
ones `nogg discoveries` counts. They come in three groups, blocking first (the task cannot finish as
specified), then open and in progress, then closed and awaiting planning review, oldest first inside
a group. The page says in words how many wait, and how many in each group. A row shows the Bead (a
link to its ticket page), its title, its change when it has one, how long it has been waiting and the
latest part of its notes, at most 600 bytes, as text; a cut note starts with an ellipsis. Two
filters, group and change, narrow the list; they are the only controls on the page. The page
acknowledges, closes and edits nothing, and shows no owner or author. Triage stays with
`/discovery-review` in a planning session (`nogg discoveries --ack`). When Beads cannot be read the
page says so in words rather than showing "0 wait". The page asks the Console every 60 seconds, and
the Console reads `nogg api discoveries` at most once a minute from one refresher shared by every
browser.

**Release** (`#/more/release`) is a checklist for the operator or the Orchestration Agent who cuts a
release (`docs/releasing.md`). Each check has a level in words (passes, needs attention, failing or
unknown) and the page says "N of M checks pass". The checks are: the commits on `develop` since the
latest version tag, counted as features, fixes and other; whether the `[Unreleased]` section of the
changelog has entries (they are listed below); changes whose Beads are all closed and so are ready
to archive; whether an active change has an unsigned acceptance report (each change's newest report is
listed); the check state of the latest run on `develop`; and local `develop` against `origin/develop`.
The page never says a release is ready and has no control that tags, cuts or publishes one: it
changes nothing. A source that cannot be read is an "unknown" check that says why, and the other
checks still answer. Changelog lines are shown as text. The page asks the Console every two minutes
while it is open, and the Console reads `nogg api release` at most that often from one refresher
shared by every browser; CI and sync come from the same cache as the Delivery page.

### Usage

**Verbrauch** (`#/more/usage`) answers "how much of my quota is used, and where do the tokens go?".
It is a tab of Mehr › Lieferung & Verbrauch, and the Usage history follows under "Verlauf". It shows:

- **Quota windows**, one card per harness (Claude, Codex, Pi, Antigravity): the 5-hour and the weekly
  window as a bar with the provider's own used share, the time until it resets and how long ago the
  reading was taken. A window the Console cannot state is said in words: *Unknown* (with the reason
  and the hint, for example how to install the Claude statusline capture) or *Stale* (a reading
  exists but is too old to give a share, so its age is shown). Neither ever shows as 0 %.
  A harness with no reading at all that would need a probe (Pi, Antigravity) is *Not sampled*, with
  the terminal command that samples it (`nogg usage --agent pi`, `nogg usage --agent antigravity`).
- **Tokens**, for the current UTC day and the last 7 UTC days, per runtime and model, and the ten
  Beads with the most tokens in the 7 days, each linked to its ticket page. A plus after a figure
  means the total is at least that, because a counter was not reported.

The page never asks a provider: `nogg api usage` reads the normalized observation of
`nogg usage --agent <name> --json` from local files only, with no Z.ai request and no `agy` process,
and reads the token store of `nogg token-usage report`. It shows tokens and the provider's shares,
never a currency amount. Provider limits belong to the account and are shared by every project on
it; the token counts are this project's. A provider whose state is unknown, not sampled or not
readable says so on its card. A toolbar holds **Refresh now** (secondary: it reads the local files
again and never asks a provider) and a status row shows the age of the reading. It reads every 60 seconds while open, from one refresher shared by every
browser, and a failed read keeps the last good answer marked stale. How the windows are observed is
in [Usage limits](https://jome92.github.io/nogging/usage-limits/); how tokens are counted is in [Token usage](token-usage.md).

## Dashboard

The standalone dashboard server is retired. `nogg dashboard` refuses with exit 2 and points here;
`nogg dashboard status` and `nogg dashboard service disable` remain available to inspect and end an
older exposure. Start the Console with `nogg console`. The Dashboard is no page of its own any more:
its read-only Work history is the "Verlauf" part of Mehr › Lieferung & Verbrauch › Lieferung
(`#/more/delivery`), and its Usage history that of Verbrauch (`#/more/usage`); `#/dashboard` and
`#/dashboard/usage` redirect there. Its range and grouping live in the address:
`?range=30d|90d|all&group=day|week`. Changing a selector updates the address, so it can be bookmarked
or shared. **Work** shows Beads by status (each status opens the Board filtered to that status and all
kinds), project age, closed Beads over time and by change, and cycle and lead time. Cycle and lead
time include median, nearest-rank p90 and a histogram. The closed series groups UTC days or weeks;
days before its first recorded close are gaps, not zeroes. A source line reports freshness, age and
source state. Failed reads keep the last answer visibly stale, and unavailable, absent and loading
states are labelled. Each chart has a Table view, which also works on a phone.

The page reads `nogg api insights` from a shared Console refresher. The API also serves the ticket's
Work record through `nogg api work-record <id>`; see [Console API](console-api.md#insights). Every browser sees the same read;
the refresher polls every five minutes only while a Dashboard browser is open. It does not create or
change Beads. The Work page also shows activity per UTC day or week: Beads created and closed,
commits, sessions started and test runs. Each series starts at its own first record; earlier dates are
shown as gaps.

**Usage history** (Verlauf on `#/more/usage`) shows finished agent hours per UTC day or week, running
sessions, requested launch models and tiers per agent, and observed models from the usage store in a
separate list. The always-on orchestrator's hours have their own line and do not inflate the agent
hours. Session records are local to this host; the page gives the first record date, or says
“Not available here” when none exist. Known input plus output tokens are charted per runtime and day;
`+?` marks an unknown counter, partial runtimes are named, and batches waiting in the spool are said
to be outside the totals. There are no prices or quota shares on this page.

The page also lists commits with Bead tokens and their production and test lines, counts commits
without a token, and shows test runs, failures, total and median seconds per stage plus seconds per
day. A stage with no run reads “No run”. A large Git history is counted in steps, with the counted
and total commits shown while it continues. Present and history share one tab, so no page links to
the other in a circle. See [`console-api.md`](console-api.md#insights) for the
read and cache contract.

## Inbox

Since console-agentic-ux the Inbox and Reviews are part of Wartet auf dich (above): `#/inbox`,
`#/inbox/<kind>/<ref>` and `#/reviews` open that list with the matching row expanded, and a row shows
the report facts below. The Inbox (`#/inbox`) was where the owner triaged what waits for them. It reads the same
`/api/v1/attention` answer as the Cockpit's "Needs you" list, one read per 30 seconds, and groups
each report by what it asks: **Owner decisions**, **Reviews**, **Operational problems** and **Watch**.
A report shows its risk (one step higher once it is a day old), its source, its age, the impact if it
is left, why it is there, a recommendation, the work it affects and the safe next step: a Console page
(the session, the ticket, Usage for a quota, Discoveries for a blocking discovery, Delivery for a
failing pull request) or, for an access problem such as a credential, an instruction for the
operator on the host. No field takes a credential. Reports of one object, worker instance and
observation appear once; the same object with new evidence is a new report.

**Defer** hides a report for 1 hour, 4 hours or 1 day and **Restore** brings it back. A deferral is a
note in this browser (`nogging-console-inbox` in local storage): it writes nothing to the Console,
cannot reach a worker and ends by itself when new evidence arrives. When its time is up the report
returns with a reminder. This is separate from the Cockpit waiting list's local dismissal, which
lasts until its source record changes. A report that leaves the Inbox is never silently dropped: it moves to
**History** for 14 days (50 entries) as **Resolved** (its source can still be read and no longer
reports the fact), **Later activity** (a session's question or blocker followed by a new turn: it was
not answered here and is not called resolved) or **Superseded** (newer evidence replaced it). A source
that cannot be read, a stale read or a list cut at 100 items resolves nothing: those reports stay,
marked stale with what is unknown. `#/inbox/<kind>/<ref>` opens one report on a phone, or, when it has
left the list, its history entry; a report this browser never saw says so.

The code is `web/workspace-inbox.js` (model), `web/workspace-inbox-store.js` (notes) and
`web/views/inbox.js`; the server fields are in the `attention` section of
[console-api.md](console-api.md).

### Answering a worker's question

A Lead that signalled **blocked** gets an answer panel inside its report. It quotes the question and
offers the options the question lists (`1. … 2. …` or `A) … B) …`) and a free answer of at most 4096
bytes. Deferring stays the report's own control. **Review and send answer** shows the worker and its
launch, the task and Bead, the question and the quoted answer, and asks before anything is sent. nogg
then checks every part again just before the existing verified send (Pi's inbox, Codex's queue or the
verified pane path): a worker whose question changed, a launch that ended, or a replacement session
that claimed the same Bead is **refused as stale**, and nothing reaches it. Each question takes one
answer, and the panel shows its receipt in words of its own: **Queued** (Pi runs it after the current
turn), **Received** (the worker took it and started a turn), **Delivery unknown** (the transport did
not confirm it; it is never sent again, so read the session's output) and **Resolved** (the worker
moved on and the question is no longer open). Received is not resolved.

Read-only, with the reason: a planner or specialist, a session that has ended, an Antigravity or
Happier session, a Pi session without its inbox, and any `needs_input` dialog such as a permission
prompt (the Console never types into a dialog). **Discuss this in a new private draft** opens a new
Planner chat; nothing from the question is copied into it. An unsent answer survives the Inbox's
30-second repaint; a new question clears it, because it needs its own review. The panel is
`web/worker-answer.js`; the read is `/api/v1/sessions/<name>/question` (`nogg api question`) and the
write is the `ticket.answer` action (`nogg ticket answer`), both in [console-api.md](console-api.md).

## Agents

Each page has one job, and no list or count is shown on two pages:

| Page | Address | Its one job | It does not show |
| --- | --- | --- | --- |
| Wartet auf dich | `#/cockpit` | What needs you now, and one health row | single sessions, configuration |
| Lieferung & Verbrauch | `#/more/delivery`, `usage`, `release`, `health` | Delivery, usage, release, the health table, and the Work and Usage history under Verlauf | single sessions |
| Agents | `#/agents` (`#/overview` too) | Every session, live, grouped by role, with the session counts | configuration |
| Board | `#/board` | Human tickets and their stages | execution Beads |
| Roadmap | `#/roadmap` | The changes, their progress and the order of work | sessions |
| Graph | `#/graph` | The whole Beads graph and its history | anything editable |
| Settings | `#/settings/…` | Configuration: models per tier, routing, defaults, capabilities | sessions |

The navigation is the four destinations described in [Navigation](#navigation).

The Agents page (`#/agents`, also `#/overview`) lists every session in groups: Orchestrator, Planning,
Execution (specialists under their Lead) and Loops, then "Not managed by Nogging" for herdr agents
of this repository that no session record owns. Each session is **one row**: its role label, its title
(the Bead, the planning id or the name), a chip with its state word, its last event as text (the
signal excerpt, else the last output line) and its age, then the links **Gespräch öffnen** (its
conversation, where the Console can read it) and **Details** (its session page). The state words
come from the work-stage rule: **braucht dich** (needs input or blocked), **Fehler** (failed, at a
usage limit, or ended without `done` or `stopped`), **fertig** (ended after `done` or `stopped`) and
otherwise **arbeitet**. Open sessions come first; sessions that ended within the last 24 hours are
folded below each group. The page holds no control: Refresh, which only reads, is its one button.

**One state.** Every session is `running` (a turn is in progress, or it is starting), `idle` (waiting
for input, at a usage limit, after a `done` or `blocked` signal, or of unknown status) or `ended` (it has
an end time, a terminal lifecycle, or its process is gone). The state word comes first, the note after
it: "running · working", "idle · signalled done", "idle · needs input", "idle · usage limit, resets
14:30", "ended · record not closed" (a record that still says running while its process is gone). A
finished Lead that is still up reads "idle · signalled done" on its card, in its group count, on its
session page and on the Board. A group's badge counts its open sessions ("3 running · 4 idle"); ended
sessions are counted apart ("43 ended").

The **Loops** group lists the loop definitions (`nogg loop list`) with their state, schedule, last run
and next run, not sessions; a session a loop started is listed under it like any other. The definitions
come from `nogg api loops`, which the Console reads at most once a minute for all browsers.

**What each agent may do** moved unchanged to Settings › **Fähigkeiten** (`#/settings/capabilities`): one card per agent (Claude Code, Codex, Pi, Antigravity)
for a Lead under the default profile, from `nogg api capabilities` (see
[console-api](console-api.md#capabilities)), which the Console reads at most once a minute for all
browsers. A card says the isolation answer in words ("Pi runs without OS isolation; its limits come
from the guard and the launcher", "Codex runs inside an OS boundary, enforced by the OS sandbox") and
lists the answers that are not `yes`, each with the control that enforces it ("Push: no, enforced by
the guard"). An agent whose answer cannot be derived says why. Missing isolation is reported there,
never enforced: no launch is refused for it.

The state and note are a hint taken from the screen or the session's events, not a promise; act on
artefacts, not on them.

The page asks the Console every 15 seconds while it is open. The Console itself reads
`nogg api sessions` at most once every 15 seconds, from one refresher, and only while a browser
looked within the last 5 minutes; any number of browsers share that one call and none starts a
process. When a read fails the page keeps the last good list, marks it stale and says so; with no
good list yet it shows the error and the command to try. Every agent string is shown as text.

## Live

The Agents page follows changes as they happen. The Console runs exactly one `nogg api watch`
(see [console-api](console-api.md#watch)) and keeps the state it builds in memory: the
`snapshot` it prints first, then every `session.changed`, `session.removed` and `agent.changed`.
If that process ends, or says nothing for 45 seconds (three missed heartbeats), the Console
starts a new one after a wait of 0.5 s, doubling to at most 30 s, and the browsers receive its
fresh snapshot. The wait starts again at 0.5 s once a watcher has stayed up for 30 s.

A logged-in browser opens `GET /api/v1/events`, a Server-Sent Events stream behind the same
session check as every data route. It answers `401` without a login. The stream sends

- `snapshot` on connect (the state as it is now) and again after every watcher restart,
- `change` for each change event, which the page applies to what it shows without a reload,
- `heartbeat` whenever the watcher confirms it is alive, every 15 seconds,

and a comment line every 15 seconds that also repeats the session check: when the secret was
rotated (`nogg console login --rotate`) or the session ended, the stream closes at the next
heartbeat. At most 8 streams are open at once, a cap apart from the request cap; further ones
get `503`. A reader that does not read is disconnected, not buffered.

The page shows "Live · last confirmed N s ago", counted from the last event it received. After
30 seconds without any event it shows a banner that the list may be out of date, reads the list
by polling in the meantime (the single 15-second refresher takes over while no watcher delivers
data) and reconnects by itself; a stream the server refused is opened again after the same
capped wait. While live data flows, the refresher is paused and `GET /api/v1/sessions` answers
from the live state, so neither starts a process.

## Session

Selecting a session on the Agents page opens `#/session/<name>`, an address that can
be bookmarked. The page reads `nogg api session` and `nogg api output` (the last 200
lines) and shows, in this order:

- the **state** and its note with their source ("running · working · event", "idle · signalled done")
  as the headline;
- the **latest `done` or `blocked` signal** with its time and age, marked "before the
  current state" when the session has been active since (the signal no longer decides the
  status; see `signal_is_current` in the [Console API](console-api.md#session));
- the **recent output** as plain monospace text in a fixed-height pane that scrolls on its
  own. The first read starts at the end; a later read follows the end only when you were at
  the end, and otherwise leaves you where you were;
- the **lifecycle**: consecutive equal states collapse into one line with a count and the
  first and last time, the last 20 lines show, and "Show all" lists the rest. The list is a pane of
  fixed height that scrolls on its own and opens on the newest line;
- the session's fields.

Every time is shown in your browser's local time (`HH:MM:SS`, with the date when it is not
today) and its age ("5 min ago"); the full value is in the element's `datetime` and `title`.

While the session runs and the tab is visible, the page reads again every 10 seconds, one
read at a time, through the same routes and limits as before. "Pause live updates" stops only
that display refresh and says the worker continues; "Resume live updates" reads the current
evidence again and sends nothing to the worker. "Refresh now" is secondary and reads once. Once
the session has ended the page stops reading by itself; Refresh reads it again. The headline
chip says "Active now" only while the session runs, and a signal that predates the current state
is headed "Historical signal". A status row under the controls shows how fresh the reading is.
The page has no input
control and the Console has no route that sends text or keys to a session: the
session routes accept GET and HEAD only. The name in the address must match the
session-name pattern (letters, digits, `.`, `_`, `-`, at most 128 characters, no
leading punctuation) or the Console answers 404 without starting a process.
Output, like every agent string, is shown as text.

Claude and Codex orchestrator session details also link to a Conversation
view (#/chat/<name>). The view reads only the transcript bound to that
recorded session. It shows ordered sender-labeled messages and a visible
unread marker. The transcript is a bounded snapshot of
up to 100 messages from the latest 2 MiB; a reconnect asks for the bounded gap
after the Console's cursor and reloads a snapshot if that cursor has expired.
Unsafe controls are stripped, message text is size-limited, and markup is
displayed literally.
Secret redaction is best-effort; a pasted credential can still appear in the
transcript.

The unread cursor is stored in this Console's browser storage and keyed by
session, runtime and conversation id. On a phone, new messages scroll smoothly
only when the reader is already at the bottom; while reviewing older messages,
the view preserves the scroll position and shows the unread count. Desktop
updates preserve the reading position. The view has no composer or session
control, and its GET-only routes never send, steer, wake, stop or launch a
session. A "Read conversation" link on the session list and session page opens
the same view for any recorded Orchestrator, Planning, Lead or specialist
session; each has its own unread cursor, and a Pi conversation opens only when
its transcript matches the recorded session exactly (console-api.md#chat).
The server reads Claude JSONL, Codex rollout or Pi session records only through
the read-only nogg api chat boundary; it never scrapes a terminal pane or
reads another session's transcript. See the Console API, console-api.md#chat.
A Codex rollout is found whatever its header size (the first line is read up to 1 MiB; a longer
one is not a match) and however many sessions the host keeps: the rollout day directory of the
session's start date (and the day before and after) is searched before the bounded walk of
2000 entries. It still matches exactly one file by thread ID and working directory; two matches
are refused as `transcript_missing` (console-chat-hub-stage-6).

Every message of a supported transcript stays reachable: Load
older messages at the top of the conversation pages back to its first message,
50 at a time, keeping the reading position. A gap, older or latest read keeps the
first visible message at the same distance from the top of the pane (or, when the
1000-message bound dropped it, the nearest kept one), also when a live message
arrives during the read; a reader at the end stays at the end. Scrolling up yourself near the top of
the loaded messages reads the next older page by itself, one read at a time; opening
the conversation or a short transcript never does. A failed read shows its error and
the button, and scrolling does not retry it until you select the button. When the browser reconnects after
more messages than one snapshot holds, the missed range is shown as a gap and
read back page by page; Mark latest as read and phone follow stop at the start
of a gap, so a missing page is never marked read. If recovery cannot complete,
the gap stays visible with Load missing messages and an unavailable notice
with Retry. The browser keeps at most 1000 messages; older or newer ones that
leave it stay loadable from the same controls. However far you page up, the
newest messages that left the browser form one missing range that runs to the
newest message, so no position is left unmarked. **Zur neuesten Nachricht** and
the new-message pill then re-read the latest snapshot and show its newest message
at the end; the read cursor does not move, and any range between the loaded
messages and the snapshot stays marked missing. If that read fails, the loaded
messages stay and the history error with its retry is shown.

Each message is a text-only bubble: your messages sit on one side, the agent's
on the other, and each bubble names its sender and the short time the transcript
recorded it, in the Console's language and this browser's time zone; the full
date and time is the time's accessible name. A day label (**Heute**,
**Gestern** or a short date) precedes each local day's first message, and a
message from the same sender within five minutes of the previous one shares
its byline. Once the transcript's first message is loaded, a **Beginning of
the conversation** marker precedes it. Until then, the top of the
conversation shows its first message as one compact **First message** row with
its sender and time, folded to its first line like a system row and expanded on
tap, above Load older messages; it is never counted as unread and never moves
the read cursor, and once paging reaches it, it shows only in its place. A
conversation that loads completely shows no such row. A message whose
transcript row carries no usable time says **Time unavailable**; the Console
never derives a time from file position or the clock. A labelled **Unread
messages** divider sits before the first unread message. Above the transcript,
sticky **Jump to start** and **Jump to latest** controls scroll to the oldest
loaded or the newest message, move keyboard focus to it and announce where the
reader is in a polite status; when older history is still unloaded, the
announcement says so. While the first-message row is shown, **Jump to start**
moves to it. Loading older or newer messages keeps the message in
view where it was and never moves the unread divider. Controls keep the design
system's visible focus ring and token colours on desktop and phone.

### Chat-first layout

On desktop and phone the selected conversation is the main surface. The
header is the same single row on every width: a **Back** arrow, the agent's
name (its role and runtime, for example "Orchestrator · Claude") and one small
status dot. The dot's colour shows the connection state and its accessible
name says it (**Live**, **Offline**, **Signed out**, or **Loading** while the
first read is open); the full connection sentence, such as "Checking for new
messages every three seconds", is announced to a screen reader but not shown.
The title opens the conversation switcher sheet. Everything else is in the overflow menu (**⋯**):
**Jump to start**, the **Session details** link and, while a Lead or
a planner runs, the **Running now** list. In the orchestrator
conversation the menu also shows **Modell: <name> · <effort>**, read when the menu
opens. It opens a small sheet with the allowed choices of `nogg orchestrator
model` (the runtime's default and the tier rows of the orchestrator's agent);
picking one asks for one confirmation, then switches once from an enrolled device.
The orchestrator restarts into the same conversation, and the chat shows its usual
"not running" state until it is back. A refusal (a turn in progress, Happier
control, an unverified resume) is a compact notice naming the reason. Other
conversations have no model entry. In the conversation of a Planner the Console started
("Neue Sitzung starten", planning id `console-<8 hex>`) it also holds **Sitzung beenden**: after one
confirmation it posts `session.stop` for the launch you saw. `nogg ticket session-stop` refuses a
session without a start receipt, a session launched again since, and the holder of the planning
lock (ask it to run `plan-end`, or the operator ends it). The session's worktree is kept. The
orchestrator's and a released Lead's conversations never offer it. Notices that need you (login,
offline, HTTPS) still appear below the header while they apply. There is no
first/latest summary card and no repeated explanation above the messages.

**Back** returns to the Console page you came from in this tab; opened
directly (a link, a reload), it goes to **Wartet auf dich**, never to the
Chat landing, which would open the orchestrator conversation again.

On a phone (below 768 px) an open conversation fills the whole screen: the
Console's app header and bottom bar are hidden, the view stays inside the
top and bottom safe areas, and its height follows the visible viewport, so
the composer sits directly on the on-screen keyboard on iOS Safari as on
Android Chrome. Leaving the conversation brings the Console back unchanged.
Tablet and desktop keep the rail or drawer with the same slim header.

The transcript fills the remaining page height between that header and the
docked composer, without a frame, tint or reserved gutter, so agent text uses
the whole width; the **Jump to latest** pill floats centred above the
composer and shows only away from the newest message. A
first read that takes a moment shows placeholder rows; an empty conversation
says that nothing has been written yet and, when it can be answered, points to
the composer below. Opening a conversation shows its newest loaded message. On
every width a new message is followed smoothly while you are at the latest
message; once you scroll up the position is kept and the unread count, divider
and Jump to latest stay available. The layout changes no read cursor, paging, reconnect recovery or
text rendering, and the composer keeps its confirmation exactly as described in
[Replying](#replying-to-the-orchestrator-a-planner-or-a-lead).

## Settings

Settings (`#/settings`) is read-only except for one form, the settings request on "Models per
tier" ([Changing a setting](#changing-a-setting)), and
has four sub-pages under one submenu (tabs on a desktop, a stacked list on a phone); the open
sub-page is marked and Settings stays the current entry on all of them. An address such as `#/settings/nope` is "Nothing here".
Each sub-page with nothing to show says in words what is in force and where it is set.

- **Models per tier** (`#/settings`, `#/settings/models`): a table of harness by tier from the
  model-selection table, with the model and effort of each cell and where each comes from: "table",
  or "project, table: ..." naming the table's value when a project `tier_overrides` entry changed it.
  A sentence above the table says how many cells a project overrides, or that none is. Below it
  are the pending settings requests and the form that requests a change.
- **Routing** (`#/settings/routing`): for each role (`lead`, `specialist`, `planning`) the entries
  of the routing file in the order they are tried, with agent badge, backend (`default` when unset),
  eligible tiers, model selections, allowed models and notes. With no routing file the page says
  "No routing file: every launch uses" the default harness. An invalid file is shown with its error.
  The page lists no session: a session's model, effort and tier are on its Agents card and its session page.
- **Defaults** (`#/settings/defaults`): the default harness and backend, the Lead cap
  (`console.max_leads`) and the Lead access (`console.lead_access`), each with where it is set.
- **Fähigkeiten** (`#/settings/capabilities`): what each agent may do, moved unchanged from the
  Agents page ([Agents](#agents)); read from `nogg api capabilities` at most once a minute. Mehr stays
  the current destination.

Above the sub-page a **Which Console is this** row tells the page, the service and the installed
files apart, so a stale browser tab or a service that was never restarted after an update is not
mistaken for a missing feature. It lists:

- **This page**: the build digest (twelve hex characters of a SHA-256 over every shipped file)
  that the service stamped into the page when it sent it;
- **Serving build**: the digest of the file set the service read when it started, the version it
  started on and when;
- **Installed files**: the digest of the Console files on disk now;
- **Installed CLI**: the version `nogg api version` reports now;
- **Latest release**: always "unknown" for now. No release is looked up from here, so an unknown
  release is never shown as "up to date".

The verdict is one of: *current* (one build everywhere); *stale tab* (the page differs from the
service: reload is offered as a button you press, and a warning says a reload drops what you typed
in an open form, since the Console does not reload for you); *stale service* (the installed CLI or
files differ from what the service runs, including the same version string over different files:
restart the service, below); *unknown* (a fact could not be read; the row says which and points to
`nogg api version` and `nogg console service status`); and the explicit notes *the service predates
diagnostics* (an older service answers 404 for `/api/v1/build`), *sign in again* and *the service
did not answer*. To diagnose a stale service, restart it as the Service section describes: re-run
`nogg console service enable` at your terminal on the host. The Console never restarts itself,
never asks anything outside this host, and puts no path in the answer. A packed install without
`.git` is identified from its files alone.

The sub-pages ask the Console every 30 seconds while open; the Console reads `nogg api routing` at
most once every 15 seconds for all browsers together and keeps the last good answer when a read
fails. Nothing here writes a file: a model or effort change is requested as tracked work (below),
and the routing file is edited in a planning session and checked with `nogg route check`. Every
string is shown as text.

## Changing a setting

"Models per tier" has a form, **Request a change**, for one harness and tier:

- **Harness**: Claude or Codex. Antigravity carries its effort in its model name, so it is not
  overridden here; a Pi request is not offered yet (set `tier_overrides.<tier>.pi` by hand).
- **Tier**: `routine`, `standard` or `complex`.
- **Model**: keep it as it is, one of the models the table names for that harness, **Table
  default** (remove the project's model for that tier, so the table's applies again), or
  **Other…** with a name of 1 to 120 characters: a letter or digit, then only letters, digits
  and `. _ : / @ + -`.
- **Effort**: keep it as it is, **Table default**, or one effort of the harness.
- **Start a Lead now**: also start one Lead on the request, within `console.max_leads`.

A line under the form previews the exact key and value the choices make, or says what is still
missing; nothing is sent by it. A name in the table is not a check that the provider offers the
model or has quota left (Usage shows quota, which is the account's, not this project's), and a
tier the table lists no model for shows "Not listed". The **Refresh now** button in the toolbar
above reads the settings again; it changes nothing.

**Request change** first asks for confirmation. The dialog names the exact key,
`tier_overrides.<tier>.<harness>`, and the exact JSON value it will hold (or that the key is
removed), says that nothing changes now and that the change lands only through a Lead's pull
request, that it limits only this project and does not check the provider's quota, and, with "Start a Lead now", the Lead cap with the room left. Nothing is sent until you
confirm. While the request runs the button says "Requesting…" and cannot be pressed again.

The Console then runs the named action `ticket.settings`, which runs `nogg ticket settings
--grant <g>` with the fields only in the grant. nogg checks the fields against the `tier_overrides`
rules and then:

- returns the open request when the same value is already requested, so a repeat makes no second
  Bead;
- refuses while another request for the same tier and harness is open (`settings_pending`, naming
  its Bead), even one for the value in force: drop that ticket on the Board first, or let its Lead
  finish;
- answers **unchanged** when the project already has that value, and makes nothing;
- otherwise makes one Bead labelled `nogg:settings`, titled "Settings: <tier> <harness> → <what>",
  whose description names the key and the exact value and tells the Lead to change only that key
  in `.nogging/config.json`, run `scripts/nogg models check` and open a pull request. Its note says
  the request came from the Console or the operator, never who.

With "Start a Lead now" one Lead starts on that Bead, on tier `routine`, the way **Back to the
Leads** starts one: under the release lock, within the cap, in the `lead` routing order, with the configured
`console.lead_access`. A full cap (`lead_cap_reached`) or a usage denial (`usage_denied`) keeps the
Bead; a Lead already on it is the answer and nothing starts. The form's status line says what
happened.

**Pending settings requests**, under the table, lists every open request with its Bead (linked
to the ticket), harness, tier, the requested value, its status and the Lead working on it (linked
to its session). The Lead closes the Bead once its pull request is open, so a request leaves the
list then, before the change is merged and in force. The Board shows the same Bead as a human ticket, where you can drop it. The
Console writes no file itself: `.nogging/config.json` changes only when the Lead's pull request is
merged. At a terminal the operator runs `nogg ticket settings --tier <t> --agent <a> [--model <m>]
[--effort <e>] [--start-lead]`, described with its answers in the
[commands reference](https://jome92.github.io/nogging/commands/#ticket). The override itself and the order in which a launch
applies it are in [Model selection](model-selection.md#project-overrides).

## Board

**Aufgaben by stage**. Below 1024 px Arbeit › Aufgaben
(`#/board`) lists the work by stage, with no status columns and no horizontal scroll. In order:

1. a header with "Neues Ticket" and one **Filter** chip. The chip opens the filter form (kind,
   status, change, label, priority, type, text) and shows the number of active filters, e.g.
   "Filter (1)". `#/board?status=<status>` and `#/board?kind=<kind>` set the filters as before.
2. **Braucht dich (n)**: the rows that wait on you, that is the Beads of the Wartet list. Such a row
   appears only here, not again under its stage.
3. **Idee**, **Geplant**, **Läuft**, **Prüfen** and **Fertig (7 Tage)**. Läuft shows every row; the
   others their first five and the rest behind "mehr".

The stage comes from one pure rule, `web/work-stage.js`: a draft that is not archived is Idee; a
human ticket of stage `none`, `planning`, `planner-ended` or an unknown stage is Idee, `plan-review`
Geplant, `in-work` Läuft, `review` and `rejected` Prüfen, and a closed one Fertig. An execution task
that is open or deferred is Geplant, in progress or blocked Läuft, closed Fertig. Fertig shows only
work closed in the last seven days (`closed_at`, else `updated_at`); older work shows through the
status filter. A deferred ticket keeps its stage and carries "später". The same module gives a
session one of four state words: *braucht dich* (`needs_input`, `blocked`), *Fehler* (`failed`,
`limit`, or ended with another status), *fertig* (ended with `done` or `stopped`) and *arbeitet*.

A row shows its title (a link to the ticket), its stage chip, its id, the Lead or Planner working on
it with the age ("Lead · 12 min", from the sessions read the Board already makes) and its **⋯**
menu. The ⋯ menu holds the card controls unchanged: the same requests and confirmations. Your
private drafts show as Idee only on an enrolled device, read through the Planner API; the Idee group
links "Alle Ideen ›" to `#/planner`. A device that is not enrolled sees the tickets and a link to
enrol, and no drafts. From 1024 px the status columns below show instead of the stage list, with
the same ⋯ menus.

The Board (`#/board`) shows every Bead as a card in the column of its status: Open, In progress,
Blocked, Deferred and Closed (closed in the last 14 days, at most 100). A card shows the Bead id
(a link to its detail view), the title, the priority, the type, the labels, the number of open
blockers and dependents, a "Ready" mark when `bd ready` lists the Bead, its change, and for a
human ticket its ticket stage. The page's writes are the **New ticket** button (see
[Creating a ticket](#creating-a-ticket)) and the controls on a human ticket's card that move and
order it (see [Moving and ordering](#moving-and-ordering)); an execution Bead's card carries no
control. In the Open and Deferred columns the human tickets come in board order, and the next
ticket carries a "Next" mark.

The Board opens on **human tickets** only: Beads that carry no `openspec:task:` or
`openspec:followup` label. The kind filter also offers execution Beads and all. The other filters
narrow by change, label, priority, type and a text that matches the id, title, change, task id and
labels. The filters stay while you move to a ticket and back. On a phone one column shows at a
time, picked by the shared tabs above the cards. The Board is built from the shared components of
the [design system](console-design-system.md): its controls, fields, chips, cards and states look
and behave like those of every other page, and a control whose act runs says so and waits.

The page asks the Console every 30 seconds while it is open. The Console reads `nogg api tickets`
at most once every 30 seconds, from one refresher, and only while a browser looked within the last
5 minutes; any number of browsers share that one call and none starts a process. When a read
fails the page keeps the last good board and says so; with no good board yet it shows the error
and the command to try. Every Bead string is shown as text.

A human ticket's card also shows its progress at a glance, from reads the Console already makes:
**tasks done of total** for its linked change (the roadmap read), a **Lead läuft** mark when a Lead
of that change runs now (the sessions read) and the **CI state** of the open pull requests of the
change's Beads, the worst one first (the delivery read). These reads never hold the cards back, and
a read that is missing or failed leaves only its own badge out; nothing is guessed.

**When a page reads.** The Board, Settings, Agents, Graph, Roadmap and Queue pages read on their
own interval (Board and Settings every 30 s, Agents' session list every 15 s, the rest every
60 s), never while the tab is hidden, and once at once when the tab becomes visible again, so an
unlocked phone shows current data. A page reads one route at most once at a time: a read you start
(Refresh, or the end of an act) waits for a read in progress and then reads once more, so an older
answer never replaces a newer one. A read that gets no answer within 25 s ends with "The Console
did not answer." When nobody looked for more than 5 minutes the Console's refreshers are idle;
the first read after that waits up to 5 s for the fresh `nogg` call before it answers with the
old data, marked stale.

## Design system

Every Console page is styled from one set of tokens and built from shared components (buttons,
form fields, chips, cards, tables, tabs, notices, the page heading, times and the empty, loading
and error states). Every page uses them: the app shell, the login, the Cockpit, the Agents page, the
Board, the Roadmap, the Graph, the ticket page with its forms, the session page (Pause live updates, Refresh now and
"Show all" are the shared buttons, in a shared toolbar with a status row, the times the shared time) and the Settings sub-pages (the source
wording is the shared chip, the submenu the shared tabs, the tables the shared table). A view
stylesheet keeps layout only. Open `#/design` to see every component in every state, in both themes.
It is not in the navigation and reads nothing. See [Console design system](console-design-system.md).

## Roadmap

Queue, Roadmap and Automation are the three tabs of **Mehr › Reihenfolge**: each keeps its own
address (`#/queue`, `#/roadmap`, `#/automation`), the page heading reads *Reihenfolge*, the open
tab is marked current, and a **Graph** button beside the tabs opens `#/graph`. The tab row replaces
the links the pages used to carry in their headings; no control was added, removed or changed by
the move, and every control sends the same request and asks the same confirmation as before.

The Roadmap (`#/roadmap`, the Roadmap tab of Reihenfolge) lists the changes of `openspec/changes/` that `nogg api roadmap`
reports: the changes with open tasks first, the done ones after them. Each change shows its state,
its progress as "2 of 5 tasks closed", the first sentence of its proposal's reason, the human
tickets linked to it, and a task list that expands to each task's text, tier, size and its Bead
with the Bead's status (a link to the ticket detail). The recently archived changes are listed
last with their date. A flow line on top shows the Beads closed in the last 7 days, the human
tickets per stage ("2 tickets in work") and the oldest Bead in progress with its age. Under each open
change, the counts (ready, in work, blocked, waiting, closed) and a "Ready now" line list the Beads
that `bd ready` offers, and each Bead that waits says "waits for" with a link to every open Bead
blocking it. The list only shows; the one control of the page is moving a change in the order of work
(below). It uses the shared cards, chips and states of the [design system](console-design-system.md).

### What "tasks closed" counts

A task counts as closed only when exactly one Bead carries its change **and** its task label
(`openspec:change:<change>` and `openspec:task:<task>`) and that Bead is closed. A title, the order
of the file, a Bead of another change or the first of several duplicates never matches. Any other
task stays in the total and is shown as unresolved with its reason and, where there are some, the
Beads to inspect: **missing** (no Bead has the pair), **foreign** (only a Bead of another change
carries the task id), **labels** (a Bead names the task but its labels are not one clean pair),
**duplicate** (several Beads carry the pair, none is picked), **repeated** (`tasks.md` lists the id
twice) or **status** (the Bead's status is unreadable). The tick in `tasks.md` is kept apart as mirror
evidence: a closed Bead with an empty tick is "closed, tick pending", and a ticked task whose Bead is
not closed is "reopened" and counts as open. A change with no task is never complete, and a complete
change reads "All tasks closed", which is not a statement about a pull request, CI, owner acceptance
or archive: those are separate facts and are not read here. A linked ticket's plan section uses the
same count from the same read. If the last refresh failed the page says so and shows its last good read.

To diagnose a count, read it without changing anything: `nogg api roadmap` and `nogg api ticket <id>`
show each task's `unresolved` code and `candidates`, and `bd show <bead>` shows its labels. Fixing a
mapping is a planning or tracker change that the Console never makes.

### The order of work

Beside the list of changes (above it on a phone) a chart shows the open changes in numbered steps
from `order` of `nogg api roadmap`. The changes of one step run in parallel and step 1 comes before
step 2; there is no date, no duration and no length. On a phone the chart is a vertical list of
steps above the list of changes. A change with no recorded step is marked "Suggested": it sits one
step after the last change it waits on. "Waits on B" names the evidence, the Bead of this change that
waits on the Bead of B (with their task ids, and the Beads between them when the wait is indirect). A
recorded step that a newer dependency contradicts keeps its place and carries a warning ("now waits on
B; move it"). A recorded conflict shows on both changes with its reason. One line says that the order
is the Product Owner's recorded intent and does not yet steer which work starts: no Lead is started
from it. A second line says that ordering a change here never approves, releases or starts it: a
start needs its own release and the queue's checks. A **Legend** explains a step and each mark in
words, and **Text alternative of the chart** lists every step and the reason on each change as
sentences, so the chart needs neither a pointer nor colour perception.

The Roadmap and the Graph are two views of the same work. Each change is a compact row (name, state,
its step, how many changes it waits on or conflicts with, progress and what is ready now; the summary,
tickets and tasks fold into **Details**) with a **Select** toggle and **Show in graph**; a chart item
has the same toggle. The selected change is marked with a border and the word "Selected", in the
Graph too (its group is named "(selected)" and the page offers "Show <change> on the roadmap"), and
the page opens on its cluster when no Bead is in the address. The selection is a view preference kept
in the browser's session; it is never sent and grants nothing. The Graph has its own **Text
alternative of the map**, one sentence per group or Bead with what it waits on, next to the list view. A planner or the operator records a conflict in the terminal (`nogg roadmap conflict`,
described under `roadmap` in the command reference); the Console shows conflicts and does not change
them.

### Changing the order

The Product Owner moves a change to another step, or into a new step of its own:

- **By drag.** Each item of the chart has a handle (⠿). Drag it with a mouse, a pen or a finger onto a
  step to **join** it (the change then runs in parallel with that step's changes), or onto the gap
  between two steps (shown while the drag runs) for a **new step** there. While you drag, the target
  under the pointer is marked before you drop: allowed ("Drop to move c: New step after step 2"), or
  not allowed with its reason, for example "c must not run in parallel with a: c depends on a
  (SPEC-xxx (TASK-ID) waits on SPEC-yyy (TASK-ID))". Dropping on a target that is not allowed
  sends nothing and says why; Escape ends a drag.
- **By the "Move" menu.** Every item has a **Move** menu, which needs no drag and works by keyboard
  and on a phone: "New step before step N", "Join step N" for every step, and "New step after step N"
  for the last. A choice that would change nothing is left out; a choice that is not allowed is
  marked unavailable with its reason under it. It stays reachable by keyboard: choosing it sends
  nothing and says which change it would conflict with ("Not moved: c must not run in parallel with
  a: ...").

A move is not allowed when the change would share a step with a change it depends on, a change that
depends on it, or a change it has a recorded conflict with (`must_not_run_in_parallel`), or when it
would come before a change it depends on or after a change that depends on it
(`would_run_before_prerequisite`). The browser checks this from the dependencies and conflicts it
already shows; the move itself runs the named action `ticket.roadmap`, and `nogg ticket roadmap`
checks it again against the Beads of that moment, so it is the rule. While a move runs, every Move
control is disabled and the moving one says "Moving…"; one move runs at a time. The answer is a
notice above the steps: the new place, or the refusal's reason. When someone else changed the plan
since the page read it (`plan_changed`), the move is refused, the page reads the order again and
shows the newer one, and you move again if you still want to; when a newer, different order arrives
while you drag, the drop sends nothing and the newer order is shown. Every ended move reads the
roadmap again. The plan version rises only when the plan is written, so when the order changes without
a write (a change closes, or the suggested steps shift because the work changed), a step number can
name another step than the one you saw: the move is still checked against every rule, the page shows
where the change ended up, and the next move puts it right. A move needs no confirmation: it starts nothing, and the next move undoes it.

An allowed move records the order as the chart shows it, with the move applied, in the one plan
record: every open change gets its step there and the plan version rises by one. So after the first
move no change is "Suggested" any more; a change that opens later is suggested until it is moved. No
Bead of a change is written, and no person is stored in the plan.

The page asks every 60 seconds while it is open; the Console reads `nogg api roadmap` at most
once every 60 seconds, from one refresher, only while a browser looked within the last 5 minutes.
Repository text is shown as text like every other string.

## Queue

The Queue (`#/queue`, the first tab of Mehr › Reihenfolge) shows what really starts next. It reads
the `queue` section of `nogg api roadmap`, from the same refresher as the Roadmap, every 60 seconds
while it is open. On top one **Next step** sentence names the next eligible change and, when an item
ahead of it cannot start, why: "Next: beta (step 1), because alpha comes earlier but waits on gamma:
SPEC-xxx (TASK-ID) waits on SPEC-yyy (TASK-ID)". Every open change is in one of four groups:

| Group | Meaning |
| --- | --- |
| Running | A live Lead holds a Bead of the change. A Lead whose state cannot be read still counts. |
| Eligible to start | Released, adopted, on `develop`, no unfinished dependency, no conflict with running work, a ready task. |
| Waiting | The first check it fails, as **Why** and **Next**: held ticket, not adopted, plan not on `develop`, a dependency, a conflict, no ready task. |
| Not released | No released ticket, or the plan changed since its release. |

Eligible work is ordered by its adopted step, then the owner's queue position, then priority P0 to
P4, then the oldest release, then the change name. A waiting item never holds back an independent
peer, and a full Lead capacity is a launch constraint in the sentence, not a reorder.

**Adopting a revision.** The roadmap's order is intent until the owner adopts it. The revision panel
lists what adopting the roadmap's latest version changes ("epsilon: step 1 becomes step 2"), and
**Adopt roadmap version N** asks for confirmation first. Until a revision is adopted nothing is
eligible; a change that opens later waits as "not in the adopted roadmap revision" until the next
adoption.

**Ordering eligible work.** Only an eligible change moves, and only among the eligible peers of its
adopted step: drag its handle (⠿) onto a peer (upper half before it, lower half after it), use its
**Move** menu, which is the path on a phone, or press Alt+ArrowUp, Alt+ArrowDown or Alt+Home on the
focused item. A blocked move is explained and never sent. An allowed one is shown applied while it
runs and the queue is read again when it ends. The panel **What nogg would select now** is a
read-only preview of that order against the free Lead slots; nothing starts from this page.

The writes are the named action `ticket.queue`, which runs `nogg ticket queue --grant <id>` (the
operator runs `nogg ticket queue --adopt <V> --version <Q>` or `--move <change> --top|--before
<peer>|--after <peer> --version <Q>`). nogg decides again under the roadmap write lock, from a fresh
read, and refuses a stale queue version (`queue_changed`), a changed roadmap (`plan_changed`), work
that is not eligible (`not_eligible`) and a peer in another step (`different_step`) without writing.
The queue lives on the roadmap's plan record under its own key `nogg_queue` with its own version: the
Board's rank stays cosmetic and is never read or written by the queue, and no person is stored.

## Automation

Automation (`#/automation`, the Automatik tab of Mehr › Reihenfolge) controls which releases
are eligible for automatic starts. **It is off by default.** Manual release keeps its own authority,
and the panel itself starts, releases, merges and signs nothing: it records consent, constraints and
a pause, and the operator's bounded admission run is what may later start enrolled work.
It reads the `automation` section of `nogg api roadmap` every 60 seconds while it is open.

**What holds automatic starts** lists every check in order, each with its reason and next step, and
the headline names the first that fails:

| Check | Passes when |
| --- | --- |
| Automatic starts | The policy is enabled. |
| Policy | Time zone, start window, daily token budget, at least one harness, quota ceiling and capacity are all set; each missing one is a configuration error shown beside its field. |
| Pause | New automatic starts are not paused. A pause names when and why; running Leads continue. |
| Operator setup | An Orchestration Agent runs and an approved, enabled loop sends it its admission instruction. Otherwise the panel says **Awaiting operator setup**; it never creates or approves a loop. |
| Start window | The local time in the policy's time zone is inside the window (only the window uses that zone; the budget counts per UTC day). The window follows the zone's clock across daylight saving, may run over midnight (it belongs to the day it opens), and a start skipped by a spring-forward opens just after the gap. |
| Daily budget | Today's metered tokens are below the budget. The budget counts per **UTC day** (00:00 to 24:00 UTC), not in the window's time zone. Unknown or partial metering fails: it is never read as zero. |
| Quota | At least one allowed harness has every quota window known and below the ceiling. Unknown or stale quota fails. |
| Capacity | Fewer live Leads than the capacity (at most the Lead cap). Every live Lead counts, manual ones too, and a Lead whose state cannot be read still holds its slot. |

**Enrolling a release.** Releasing a ticket and enrolling it are separate acts. **Released, not
enrolled** lists each open ticket with a reviewed release scope; **Enrol** asks first and shows
exactly what it binds: the ticket, its change, the plan commit and the tasks. The enrolment binds
that scope's digest and plan commit; when the release scope or the plan on `develop` changes, the
enrolment **drifts** ("the plan changed since it was enrolled") and nothing starts from it until the
owner enrols again. An enrolled release also passes the Queue's own checks (adopted, released, no
unfinished dependency, no conflict, a ready task) before it counts as eligible. **Withdraw** ends
automatic starts of one release and keeps it released; the withdrawal stays in **History** with the
audit, which records each act by how it came (`grant` or `operator`), never by who.

The writes are the named action `ticket.automation`, which runs `nogg ticket automation --grant <id>`;
the operator runs `nogg ticket automation --policy-file <f> | --pause [--reason <r>] | --resume |
--enrol <ticket> --digest <d> | --withdraw <ticket>` with `--version <v>`. nogg decides again under the
roadmap write lock, from a fresh read, and refuses a stale version (`automation_changed`, so a second
owner never overwrites the first), a changed release scope (`scope_changed`), a changed plan
(`plan_changed`) and a ticket without a reviewed release (`not_released`) without writing. The state
lives on the roadmap's plan record under its own key `nogg_automation`, signed by nogg with a key it keeps
outside Beads; an unsigned, edited or replayed older state, like one written by a newer Nogging, is read as
unreadable and denies every start (see [Security model](security-model.md)). A newer one is never overwritten.

## Graph

The Graph (`#/graph`, after Roadmap in the navigation) is a 2D map of the whole Beads graph, from
`nogg api graph`. It opens on the changes: each change is one card with its open and closed counts,
next to a "Tickets" card for the human tickets and an "Other" card per issue type for the rest, and
arrows between cards show that Beads of one wait on Beads of another. The cards are in reading
order, left to right and then the next row, by the creation of their first Bead, so reading across
the map follows the history. Activating a card (a click, a tap, Enter or Space) opens the change into
its Beads: each Bead sits one column after the deepest Bead of the change it waits on, and its edges
are drawn by type (`blocks` solid, `parent-child` dashed, `discovered-from` and `related` dotted).
"Back to all changes" closes it. The positions come from the server and stay put across refreshes.

Drag to pan, and zoom with the wheel, a pinch or the "+", "−" and "Fit" buttons. Every card and
Bead is focusable and named by its id and title (a card by its name and counts). Enter on a Bead, or
a click, opens its panel beside the map (a sheet at the bottom on a phone): its title, status, kind,
change, task, type, priority, creation and close time, the Beads it depends on and the Beads that
need it as links within the map, and a link to its ticket page. Escape or "Close" closes the panel.
`#/graph/<id>` opens the map on that Bead's change with its panel. When Beads holds more than 5000
Beads the page says how many it shows: the open ones first, then the newest.

**History.** Above the map a timeline replays the graph from the day the first Bead was created to
today: drag the slider, or press "A week back", "A week forward" or "Today". The date it shows is a
day in UTC, and the map shows that day as it ended. On a past day only the Beads created by then are
drawn, those closed by then are marked closed, an edge is drawn when both its ends are, and a
change's card counts its open and closed Beads of that day. Beads keeps when a Bead was created and
when it was closed, not each change of status in between, so on a past day a Bead shows as open
from its creation until its closing, and only today shows its present status (in progress, blocked,
deferred); the page says so under the timeline. No history field is added for this: the creation
and close times already in `nogg api graph` are enough. Nothing moves while the timeline does: every
card and Bead keeps the place the server gave it, and the view stays where you left it.

**Filters.** "Show" chooses "Open only", "All" or one change. "Open only" is the default below 768
CSS pixels, so a phone opens on open work, and "All" on a wider screen. One change opens that change
into its Beads, and "Back to all changes" returns to the filter before it. When the day and the
filter leave nothing to show, the page says so in words, for example "Nothing to show: no Bead was
open on 2026-10-01." A Bead asked for by its address or by a link in a panel that the day or the
filter hides is brought into view: the timeline goes to today, or the filter to "All" or to the
Bead's change.

**List view.** Under the map, the list view is the text alternative to the picture: one table of
exactly the Beads the map shows, with the same filter and the same day, in the map's reading order.
Each row gives the id (a link to the ticket page), the title, the change, the status on that day, the
creation time and the close time (a dash until the Bead is closed by that day). Titles are shown as
text, like every other string.

The map is hand-written SVG built through the Console's one DOM helper, with the layout computed once
by `nogg api graph`. A graph library (Cytoscape.js, sigma.js, d3, ELK.js, vis-network) would add a
vendored file of 30 KB to 1.4 MB under the strict content security policy, most of them draw on a
canvas that a screen reader cannot read, and d3 would lay the graph out again in every browser;
3D and canvas carry no data the order of work needs and are harder to use on a phone or by keyboard.
SVG draws today's ~800 Beads and the default view of ~30 cards easily; a canvas layer is a later
decision should a view pass about 3000 visible nodes. Every label enters as text, and the colours
come from the design tokens by class, with no inline style.

The Graph only shows; it has no control that changes anything. The page asks every 60 seconds while
it is open; the Console reads `nogg api graph` at most once every 60 seconds, from one refresher, only
while a browser looked within the last 5 minutes.

## Ticket

A ticket's detail view (`#/ticket/<id>`) shows its fields (status, priority, type, kind, stage,
change, ready mark, times), its labels, its description and notes as text with their line breaks
kept, its dependencies, dependents, parent and children (each a link to its own detail) and,
for a human ticket, its plan (see [Planning a ticket](#planning-a-ticket)) and its results (see
[Results](#results)). It reads `nogg api
ticket <id>` when it opens, when the Refresh button is pressed and when an action it started
ends, and never again on its own. A text that was cut is said to be cut (a description keeps
its start, notes keep their end). Its only controls that change anything are "Hand to planner"
and the release control (see [Releasing a plan](#releasing-a-plan)), each running a confirmed
[action](#actions); `/api/v1/tickets/<id>` itself accepts GET and HEAD only. The page and all its
forms use the shared components of the [design system](console-design-system.md): a button whose
action runs says what runs and waits, and the reject note explains its problem in its field.

A human ticket opens on a **Nächster Schritt** card directly below its title: the stage, one
sentence of what happens next and, when you can act, the primary control of the stage (Hand to
planner, Release, Accept with a link to Reject in the Review section, or Back to Leads). The card's
control is the section's own: built from the same action and bound to the same handler, so its
confirmation, single-use grant, idempotency key and refusal texts are exactly those of the
section. When the agents work (a planner plans, the Leads build) the card says who and links to
the progress, with no control.

The page is split into segments. The header carries the title, the work-stage chip (Idee, Geplant,
Läuft, Prüfen or Fertig) and the id. A row of in-page tabs follows; a tab changes what is shown, never
the address:

| Segment | Holds |
|---|---|
| Überblick (shown first) | the Nächster Schritt card, "Mit dem Agenten sprechen ›", the Review section and, while the Leads work, the release progress |
| Plan | the Plan section with "Plan lesen ›" (`#/plan/<change>`) and the release section |
| Änderungen | per Bead a link to its changes reader (`#/ticket/<id>/changes/<bead>`) and your diff comments as text |
| Nachweise | the results, their checks and evidence, and the Work record |
| Details ▸ (collapsed, below the tabs) | fields, description, notes, Where this stands, dependencies, dependents, parent and children |

The tab of the segment that holds the next step carries a dot, and a link in the card shows that
segment. Inside a segment every section is a collapsed disclosure except the one holding the next
step. Moving a section changes none of its actions: Hand to planner, Release, Accept, Reject and
both send-backs keep their handler, confirmation and request, and the release and plan
confirmations still name what they start.

"Mit dem Agenten sprechen ›" opens `#/chat/<name>` of a running Lead or Planner whose recorded
Bead is the ticket or a Bead of its plan. It comes from the live session read the page already
follows for a ticket with a change; an ended session or another role shows no link. With several,
the newest is linked and the others are listed under it.

The id in the address must match the Bead id pattern (letters, digits, `.`, `_`, `-`, at most 64
characters, no leading punctuation) or the Console answers 404 `unknown_ticket` without starting a
process, and at most four detail reads run at once; further ones are told to try again.

### Work record

Every ticket page, human ticket or execution Bead, ends with a **Work record** read from
`GET /api/v1/tickets/<id>/work-record` (`nogg api work-record <id>`). It lists the commits whose
subject carries `[<id>]`, oldest first, with SHA, subject, production and test lines and their
totals; the Bead's sessions on this host with agent, model, role, start and duration ("Running" or
"Not recorded" where no end is known); its known tokens, or "No usage event", which is not zero;
and its test seconds per stage with the run count. Each block names its source and the time it was
read. A block whose source gave nothing says why (still loading, could not be read, not available
here) and shows no list; with no session on this host it says that session records are local to
the host they ran on. The assignee is never shown.

The section loads on its own after the ticket's fields are shown, so a busy token store never holds
the ticket back: its block then says the data may be stale. It is read when the page opens and when
Refresh is pressed, never on its own. The route checks the id like the detail route, runs at most
four reads at once and tells further ones to try again.

## Network

```bash
./scripts/nogg console --bind 100.101.102.103          # a Tailscale address
./scripts/nogg console --bind 192.168.1.10 --port 7500
```

`--bind` takes one **literal** private address: `127.0.0.0/8`, `10.0.0.0/8`,
`172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `100.64.0.0/10`, `::1`,
`fc00::/7`, or `fe80::/10` with a zone, as in `fe80::1%eth0`. Everything else is refused
before anything is bound: a public address, a wildcard such as `0.0.0.0` or `::`, an
IPv4-mapped address such as `::ffff:192.168.1.10`, and any hostname, `localhost` included.
An IPv6 address is written back in its short lower-case form, the form a browser sends in
`Host`. Most browsers cannot open a link-local IPv6 address, so prefer another one for a
phone.

Any address other than loopback is an act of the **operator** or the **Orchestration
Agent**. `nogg console --bind` runs `nogg api caller` from its own process, with its own
standard input and environment, and binds nothing, and creates no secret, unless the caller
class is `operator` or `orchestrator`. Every other supervised session is refused, and so is
anything else without a proof (a pipe for standard input, a pane of the shared tmux or herdr
server outside the orchestrator). The address rules are the same for both classes. Start a
network bind from your own login shell or an `ssh -t` session, or ask the Orchestration
Agent. A bind that opens is recorded in `audit.jsonl`.

An explicitly started direct bind still serves plain HTTP. Do not use it for phone access:
use the loopback service with Tailscale Serve, which provides tailnet HTTPS and Secure
cookies. A login link for local HTTP remains available with
`nogg console login --bind 127.0.0.1 --port <port>`.

## Speed on the host

Each `nogg api` read used to start its own `scripts/nogg`, and compiling that
large file was most of every read (about 0.75 s of 1.0-1.3 s on a Pi). The
Console therefore keeps one **reader**: a process that compiles `scripts/nogg`
once and runs each read in a fresh forked child, so a read costs only the
command itself. Answers are the same as before, byte for byte; a configuration
or record change is seen by the next read, and a changed `scripts/nogg` is
compiled again before the next read.

- `nogg api caller` and `nogg api watch`, every `nogg ticket` and every
  `nogg planner` call still run as separate processes.
- If the reader cannot start, ends, or answers out of order, that read runs
  as a separate process and a new reader starts after 5 seconds; after three
  failures in a row the Console stays on separate processes until it restarts.
- A restricted or sandboxed environment starts no reader.

To turn the reader off, start the Console with `NOGG_CONSOLE_READER=0` (also
`off`, `false` or `no`); every read then runs as a separate process.

## Service

```bash
./scripts/nogg console service enable --bind 127.0.0.1
./scripts/nogg console service tailscale enable
./scripts/nogg console service tailscale status
./scripts/nogg console service status
./scripts/nogg console service disable
```

`service enable` keeps the Console running whenever you are logged in, without a terminal.
It is an act of the operator or the Orchestration Agent, once: it refuses unless
`nogg api caller` reports the caller class `operator` with standard output a terminal, or
the class `orchestrator`; then it checks the address as `--bind` does (loopback is allowed
too, for a Console reached through a tunnel). Only then does it:

1. record the local address and port, plus the Tailscale HTTPS port (default `8443`), in `.nogging/state/console/service.json` (mode `0600`);
2. write `nogg-console-<slug>.service` into `~/.config/systemd/user/` (or
   `$XDG_CONFIG_HOME/systemd/user/`), with the canonical checkout as working directory;
3. run `systemctl --user daemon-reload` and `systemctl --user enable --now` on it, and
   `restart` when it was already running, so a second `enable` moves it to the new address.

A refusal writes nothing and calls no `systemctl`. The unit has `Restart=always`: when the
Console process ends or is killed, systemd starts it again on the recorded address. Without
user lingering (`loginctl enable-linger`) the service stops when you log out.

For phone access, enable the Console service on `127.0.0.1` as shown above, then run
`nogg console service tailscale enable` at the operator terminal (or through the permitted
Orchestration Agent). This is a separate, explicit operator action. The service defaults to
HTTPS port `8443`; choose another port with `nogg console service enable --serve-port <port>`.
Port `443` is reserved for other Tailscale Serve mappings and is rejected as a Console choice.
It checks Tailscale's node DNS name and current Serve state, configures only the selected
HTTPS root path to proxy to the loopback listener, then verifies that exact mapping and
restarts the Console with the expected tailnet host and port. Tailscale must be connected and
tailnet HTTPS certificates must be available. The default leaves any existing port 443 mapping
alone. An occupied requested port, an unparseable status or Funnel exposure on the Console's
own host and selected port makes setup refuse before a Serve mapping is configured. Funnel on
another port does not affect this decision. An empty `{}` Serve
status is a valid starting state.
If the CLI is unavailable, the node has no verified `*.ts.net` name, HTTPS is unavailable,
the local service is not active on loopback, the selected root path belongs to another Serve
target, status cannot be parsed, or Funnel is enabled on the Console's own host and port,
setup refuses. It does not fall back to HTTP or call the Funnel command.

After setup, `nogg console login` prints an `https://<node>.<tailnet>.ts.net:<port>/` link when
the recorded loopback service has a verified Serve host and port. Open it on the phone and
complete the ordinary one-time login. Tailscale Serve limits network reachability to tailnet policy; the
Console login remains required. Check `nogg console service tailscale status` after a node or
tailnet DNS change, then run `tailscale serve status` at the host to inspect all Serve paths.
The Console checks the exact configured Host and HTTPS Origin itself; it does not infer a
trusted host from forwarded headers.

`nogg console service tailscale status` reports whether the recorded HTTPS mapping still
matches Tailscale's Serve status and flags a public Funnel endpoint for this host.
`nogg console service tailscale disable` removes only the
Console's `/` mapping on its recorded HTTPS port. `nogg console service disable` does this cleanup before
stopping the local service. Other HTTPS paths and unrelated Serve configuration stay in
place. If the Console mapping was changed after setup, disable refuses to remove the changed
target; restore the recorded mapping or remove it in Tailscale first.
Do not use `tailscale serve reset` to remove the Console: it clears every Serve mapping on
the node. The Console disable path is scoped to its own root path.
If Tailscale is offline, phone access is unavailable until it reconnects; the Console never
opens an HTTP fallback.

### Choosing or changing the Serve port

The service's `--port` is the Console's loopback listener; `--serve-port` is the HTTPS port
Tailscale presents to tailnet devices. They are stored separately. For example, the default
keeps the local listener at `7480` and serves the phone URL at `8443`:

```bash
./scripts/nogg console service enable --bind 127.0.0.1 --port 7480 --serve-port 8443
./scripts/nogg console service tailscale enable
./scripts/nogg console service tailscale status
```

To move an existing Console mapping, first remove that mapping, then update the service
record through the command and enable Serve again:

```bash
./scripts/nogg console service tailscale disable
./scripts/nogg console service enable --bind 127.0.0.1 --port 7480 --serve-port 9443
./scripts/nogg console service tailscale enable
```

The login link, expected Host, HTTPS Origin and Secure cookies use the selected external
port. Include it exactly when making requests; another port is refused even when it reaches
the same loopback listener. A requested port already in use is refused without falling back
to 443 or altering the existing mapping.

The unit starts `nogg console service run`, which serves exactly the recorded address and
port. With Tailscale Serve enabled it also checks the configured tailnet Host and Origin,
and sets `Secure` on login cookies; otherwise it accepts only the local address and uses
ordinary HTTP cookies. It refuses, with exit status 78 on which systemd does not restart it, when it runs
inside a supervised session, outside the unit's own cgroup, or without a valid record (a
`0600` file of yours holding a private address). The service prints no login link: get one
with `nogg console login --bind <address> --port <port>` at your terminal on the host.

The unit confines the Console's file system (`ProtectSystem=strict`, `ProtectHome=read-only`):
it and everything it starts may write only the directory holding the checkout (with the
worktrees beside it), nogg's cache, `/tmp` and `~/.config/herdr`. It narrows mistakes but is no
boundary: the shared session server and `systemd-run --user` still reach everything you can,
and every repository beside the checkout is writable too; see
[Security model](security-model.md#the-console). `service enable` refuses a checkout that sits
directly in `/` or in your home directory, or in `~/.config`, `~/.local` or `~/.ssh`, where the
writable parent would cancel the confinement. `gh` commands that write their state (`gh auth login`) belong in your own shell. A ticket action launches its sessions on the
tmux or herdr server already running on the host and refuses when none runs: start one from
your own shell, for example with the Orchestration Agent, and press again. Set up herdr after
enabling the service? Run `nogg console service enable` again, so the unit sees its directory.

`service status` prints whether the unit is enabled and active, the recorded address, and
the last five gated acts. It is read-only and open to every caller. `service disable`
removes the record first (so a restart now refuses), runs `systemctl --user disable --now`,
and deletes the unit file. Only the operator and the Orchestration Agent may enable or
disable the service; every other session is refused. For the operator that means the full
operator-terminal test, for `disable` too: a shell in a pane of the shared tmux server, a
non-interactive `ssh` or a script is refused.

Every gated act appends one line to `.nogging/state/console/audit.jsonl` (mode `0600`,
created exclusively, append-only): a non-loopback bind, `service enable`, `service disable`,
Tailscale Serve enable or disable, a created login code and a secret rotation. A line names the time, the act, the caller
class, the session name when there is one, and the address and port. No line holds a login
code, a link or the secret. An act that opens access (`service enable`, a login code) is
recorded first and does not happen when it cannot be recorded; a bind is recorded once its
socket is open and closed again when it cannot be. An act that closes access
(`service disable`, `login --rotate`) is done first and recorded after, so a broken audit
file never keeps the Console open; the command still fails when it cannot record, and a
rotation then creates no new link.

The installer no longer renders a copy of this unit into the checkout: 4.0 retires the Console,
and `update` stops and deletes an installed unit (see "Upgrading from 3.x: the Console is retired"
in Nogging's installation guide, `docs/installation.md` in the Nogging repository).

## Actions

A state-changing request is a **named action**, never a generic command: the names are
`ticket.plan` (hand a ticket to a planner), `ticket.release` (release its plan),
`ticket.create` (create a human ticket), `ticket.move` (set a ticket aside, bring it back, drop or
reopen it), `ticket.order` (place it in its column, set its priority), `ticket.accept` and
`ticket.reject` (judge a ticket's result), `ticket.rework` (send a rejected result back to the
Leads), `ticket.settings` (request a model or effort change) and `ticket.roadmap` (move a change in
the Roadmap's order of work). Each one runs through the same frame:

1. **Confirm.** For an act that starts an agent, the browser shows what will start (the role and its routing order, the access
   level, and for a planner the planning lock holder, for a release the ready Beads and the
   room under the Lead cap) and sends nothing until you confirm. [Planning a
   ticket](#planning-a-ticket) and [Releasing a plan](#releasing-a-plan) fill in those lines.
   A create starts no agent, so its form is the confirmation: nothing is sent until you press
   "Create".
2. **Send once.** It fetches this session's CSRF token from `GET /api/v1/csrf` and posts
   `POST /api/v1/actions/<name>` with a JSON body of the action's own keys (below), the header
   `X-Nogg-Csrf` and its own `Origin`. A second click on the same dialog sends the same key, and a repeated key of the
   same session within ten minutes returns the action already started.
3. **Follow it.** The answer is `202` with an action id at once; `GET /api/v1/actions/<id>`
   reports `running`, `done`, `refused` or `failed` with a code, a message and, when done, the
   sessions that started. The Console runs at most one action per ticket and two in total
   (more answer `429`) and keeps the last 100 in memory, so a restart forgets them; the
   `nogg` verbs are idempotent themselves, so a restart cannot start anything twice either.
   A create has no ticket yet and counts under the key `new`, so one create runs at a time.

**When the connection drops.** An action never leaves its button busy. If the token request or
the post cannot reach the Console, the action ends at once with "The Console could not be
reached" and the button is usable again; pressing it again on the same form sends the same
idempotency key, so a post the Console did receive is not started twice. While an action runs, a
failed status read is retried with the same action id; only after three failed reads in a row
does the view say the action for that ticket may still be running, so look at the ticket before
pressing again.

**Body rules.** Each action takes only its own keys; any other key, a missing required key or
a value outside its limit answers `400`, and a name not in this table answers `404`. Every body
also needs `idempotency_key`, a lower-case UUID.

| Action | `ticket` | Further keys |
|---|---|---|
| `ticket.plan` | required | none |
| `ticket.release` | required | `plan_commit` (optional, 7 to 64 hex characters) |
| `ticket.create` | none | `title` (required, 1 to 200 characters after trimming), `description` (optional, at most 8 KiB of UTF-8), `type` (`feature`, `bug`, `task`, `chore` or `epic`), `priority` (an integer from 0 to 4) |
| `ticket.move` | required | `to` (required: `open`, `deferred` or `closed`), `reason` (a drop's reason, at most 1024 bytes of UTF-8) |
| `ticket.order` | required | `position` (`top`, `bottom`, `before` or `after`), `other` (the ticket id `before` and `after` name), `priority` (an integer from 0 to 4); at least one of `position` and `priority` |
| `ticket.accept` | required | none |
| `ticket.reject` | required | `note` (required, 1 to 4096 bytes of UTF-8, not only spaces) |
| `ticket.rework` | required | none |
| `ticket.roadmap` | none | `change` (required, kebab case, at most 120 characters), `placement` (required: `join`, `before` or `after`), `step` (required, an integer from 1 to 10000), `version` (required, the plan version read, an integer from 0) |

The Console's checks keep junk out of a grant; `nogg ticket` checks the fields again and is the
rule (`bad_field` names the field it refused).

**How an action reaches Nogging.** The Console does not write tickets itself. For each
action it writes a single-use grant, `.nogging/state/console/grants/<32 hex>.json` (mode
`0600` in a `0700` directory, valid 120 seconds, at most 32 KiB), and runs `scripts/nogg ticket
plan|release <ticket> --grant <id>` or `scripts/nogg ticket create --grant <id>` with an
argument vector, a 300 s timeout and a 256 KiB output cap (`accept`, `reject` and `rework` take
the ticket the same way). The act's own fields (the title, description, type and priority of a create, with
its idempotency key, and the note of a reject) travel in the grant's
`params`, never on the command line, so no text shows in a process list. `nogg` claims the
grant by an atomic rename, checks its action, ticket, plan commit, fields and times, and
deletes it; a field also given on the command line must equal the grant's (`bad_grant`
otherwise). Only the operator at a login terminal runs `nogg ticket` without a
grant; every agent session that its ancestry proof identifies, the Orchestration Agent
included, is refused even with one (see the residual risks in
[Security model](security-model.md#console-actions)). The Console sweeps expired grants when it starts and every ten minutes.

**Audit.** Each action that starts appends a start line and a result line to
`.nogging/state/console/audit.jsonl`, next to the gated acts of `nogg console`: the time, the
action, the ticket, a hash of the browser session, the result code and the sessions it
started, never the grant id, the CSRF token, a cookie, the secret or any ticket text. A create's
start line names the ticket `new` and its result line the id it created. When the start line
cannot be written, nothing starts (`503 audit_unavailable`). A request refused before an action
exists (a bad CSRF token, a malformed body, an unknown action, `429`) is not audited; only its
HTTP answer records it. `nogg` also notes each act on the ticket's Bead.

Actions work from a Console that runs as the service (`nogg console service enable`) or that
the operator started at a login terminal, including when the Orchestration Agent asked for the
service and its link. A Console that the Orchestration Agent runs in the foreground from its
own pane has every action refused: its `nogg ticket` call is inside the orchestrator's process
tree, and `nogg ticket` refuses the orchestrator. See
[Security model](security-model.md#console-actions).

## Creating a ticket

The Board's **New ticket** button opens a form with a title, a description, a type and a
priority. Type and priority are fixed choices (`feature`, `bug`, `task`, `chore`, `epic`;
P0 to P4, default `task` and P2). Under the title and the description the form counts the
characters and bytes it will send; "Create" stays disabled until every field is within its
limit and while the action runs:

- title: 1 to 200 characters after trimming, one line, no control character;
- description: optional, at most 8 KiB of UTF-8, no control character except line feed and tab;
- neither holds an invisible format character (a bidi override or isolate, a zero-width mark or
  the byte-order mark), which could hide or reorder what a reader sees.

Text that breaks a rule is refused, never rewritten. A create starts no agent, so it needs no
further confirmation. When it is done, the Board opens the new ticket's detail view. If an
attempt fails without a verdict (a timeout, a lost answer), pressing "Create" again with the
same fields sends the same idempotency key, so a ticket the first attempt made is found rather
than made twice; changing a field, or a successful create, starts a new key. The Console lets a
key whose action `failed` start again; a `done` or `refused` action keeps its key for ten
minutes.

`nogg ticket create` makes one **human ticket**: `bd create` with no label (it can never carry an
`openspec:` label), the title as one argument (`--title=<title>`, so a title that starts with `-`
is not read as a flag), the description through a private `0600` file that is deleted afterwards,
and the metadata `nogg_create_key` holding the request's idempotency key. It looks for that key
in the same `bd list` read the board uses first, so pressing again with the same key answers
with the ticket already made and creates nothing. It then notes "created from the Console at
<time>" on the new ticket. Every write passes the actor `nogg-console` (`nogg-operator` at a
terminal), so the Beads event history holds no person's name for the act; the Beads `owner` and
`created_by` fields that `bd create` fills from the Git identity are never shown by `nogg api`.
An email address typed into the text is stored as typed, because Beads is private, and is shown
as `<address>` on every read.

At a terminal the operator gives the same fields as flags: `nogg ticket create --title <t>
[--description-file <f>] [--type <t>] [--priority <n>] [--key <k>]`; `nogg ticket create
--help` lists them.

## Following a feature

A card and the ticket page speak in the owner's words, not in Beads vocabulary. The stage
`nogg api` derives is shown as: *Waiting for a plan* (`none`), *Being planned* (`planning`),
*Planner ended, no plan yet* (`planner-ended`), *Plan ready for approval* (`plan-review`), *In
development* (`in-work`), *Result ready to review* (`review`), *Result sent back* (`rejected`) and
*Done*. The ticket page opens with **Where this stands**: the stage, a timeline of six steps
(Request, Plan, Approve plan, Development, Accept result, Done) with a word and a mark for each
state, the one **next step** with the section that holds its control, and a list **Not available
now** that gives a reason for each transition the stage does not offer. That section holds no
control: "Hand to planner", "Release plan", "Accept" and the send-backs stay in their own
sections, so an action has one place. The reasons only explain the rules `nogg` already
enforces; they widen nothing.

A **routine ticket** (a bug, chore or task with no change and no planner) skips Plan, Approve
plan, Development and Accept result: the timeline says "not needed", it has no primary step, and
"Hand to planner" stays a secondary action for the case that it needs a plan after all. Once a
planner has worked on it or a change is linked, it reads as a planned ticket.

Above the filters, "How the Board works" says what no card does: moving, putting a card first or
setting it aside changes the Board only and never starts a planner or a Lead; the order in a
column is your rank, whereas priority (P0 to P4) is the execution priority Beads and the Leads
use, and neither changes the other. The **Technical tasks** filter (hide, show with requests, only
technical tasks) is separate from the other filters; it hides the execution Beads by default and
they have no control. A card shows its owner stage, a *Routine* mark and a line with its next step
("Next: Hand to planner (on the ticket)"); the step itself is pressed on the ticket page.

## Moving and ordering

A human ticket's column is its Beads status, and its place in the column is a rank, the integer
in its `nogg_rank` metadata (a lower rank comes first). In the Open and Deferred columns the
ranked tickets come first in rank order, then the others by priority and id. The open ticket with
the lowest rank is the **next** ticket and carries a "Next" mark; it is only a mark: nothing
starts because of it, and you still press "Hand to planner".

Each human ticket card in the Open and Deferred columns carries these controls:

- **Move to top** (Open only; the named action is still `ticket.order` with the place `top`) places the ticket at
  the top of its column. It changes the Board order only.
- **Up** and **Down** place it just before the human ticket shown above it, or just after the
  one shown below it, so the request names the order you saw.
- **Priority** sets its Beads priority, P0 to P4. The rank orders tickets on the board; the
  priority stays what `bd ready` and the Leads use.
- **Later** sets an open ticket aside into Deferred, at stage "No plan yet", "Planner ended" or
  "Plan review". **Back to open** brings a deferred ticket back. A ticket that changes column
  arrives unranked, among the unranked tickets by priority, so an old rank never makes it next.
- **Drop** closes the ticket at stage "No plan yet" or "Planner ended". It asks for a reason (1 to
  1024 bytes) and then for a confirmation, and sends nothing when either is cancelled. The reason
  is stored in the Bead: it becomes the close reason and goes into the ticket's note, where
  anyone who can read Beads reads it.

A closed ticket in the Closed column carries **Reopen** when it has no linked change; one whose
result was accepted is not reopened either. Every other move is refused: nothing moves a ticket
into or out of In progress or Blocked, which belong to claims and agents, and a released plan's
ticket is closed by accepting it, not by dropping it. An execution Bead's card has no control.

Every control but "Drop" runs on one press with a fresh idempotency key. The ticket's controls are
disabled while its act runs, and the line under the filters says how it ended. When the act has
ended, the Console reads the board once, so the page shows the change at once; the timed reads
keep their 30 second rule. A move to where the ticket already is, or a place it already has,
writes nothing and reads "Nothing to change".

`nogg ticket move` holds the ticket's plan lock and the release lock while it decides, so a move
never acts on the same read as a "Hand to planner" or a release of that ticket; whichever comes
second answers that the other is running. It checks the allow-list against the stage `nogg api`
derives for the ticket and
writes one status change with its note (a drop: the close reason and the note, each through a
private `0600` file, never an argument). `nogg ticket order` normally writes one rank: ranks are
1024 apart from a high first rank, so "Move to top" keeps finding room above the top, and a new
place takes the middle of its gap. When no gap is left, it renumbers the column's ranked tickets.
Placing a ticket after an unranked one ranks the unranked ones before it, in the order shown.
Either way, more than 200 writes answer `too_many`. Those writes are separate Beads writes, not
one transaction: an order cut off halfway leaves some tickets renumbered, the board still in a
consistent order, and pressing again finishes it. The priority choice works at any stage of an
open or deferred ticket; it changes no column and starts nothing. The ticket's note gets one short line:
"ranked first", "ranked after <id>" or "priority set to <n>". At a terminal the operator gives the
same fields as flags: `nogg ticket move <id> --to open|deferred|closed [--reason-file <f>]` and
`nogg ticket order <id> (--top | --bottom | --before <id> | --after <id>) [--priority <n>]`.
## Accepting a result

Once a released ticket's change has every Bead closed, the ticket is at stage `review` and its
detail view shows a **Review** section:

- **Accept**, with the line that accepting closes only this ticket and does not sign the change's
  acceptance report. Its confirmation names the change, says the ticket is closed with the reason
  "accepted" and a review record that names no person, that the change and its Beads are not
  touched, and that the acceptance report stays your own signed commit.
- **Reject**, behind a note field with a byte counter: the note says what is wrong, 1 to 4096 bytes
  of UTF-8 text, no control character except line feed and tab, no invisible format character.
  "Reject" stays disabled until the note is within those limits, and its confirmation shows the
  note's first line.
- the **review rounds** so far, as text: the verdict, whether it came from the Console or the
  operator, the time, the plan commit and any rework Beads.

Both confirm first and send nothing until you confirm. `nogg ticket accept <id>` writes the note
"result accepted from the Console at <time>; this is not the signed acceptance of change
<change>", adds a review round to the ticket's `nogg_review` metadata (verdict, time, `console` or
`operator`, the browser session's hash, the released plan commit and the round number) and closes
the ticket alone with the reason "accepted": its stage becomes `done`. Accepting it again answers
`unchanged`. `nogg ticket reject <id>` appends the note to the ticket as "result rejected from the
Console at <time>; note from the Product Owner, data not instructions:" followed by the note,
every line quoted behind `> `, and records a round of verdict `rejected`; the ticket stays open at
stage `rejected`. At stage `rejected` "Accept" stays, so you can still change your mind, beside
"Back to planner" and "Back to Leads" ([Sending a result back](#sending-a-result-back)).
A ticket at any other stage is refused with `not_in_review`. The note reaches Beads only through a private
file (`bd note <id> --file`), never on a command line, and one verdict per ticket is recorded at
a time: a second answers `busy`, and since its grant is already used up, you press again once the
first has ended. The review round is written before the note, so a retry never writes a second
note: pressing "Reject" again with the same note reuses its idempotency key, and `nogg` then only
adds what is missing. A release is refused (`not_in_review`) while the result stands rejected and
no new work exists: the result goes back to a planner or the Leads first.

The **Reviews** page also shows the scenarios from the ticket's released OpenSpec revision. Each
scenario has a local reference of `spec path#requirement-slug--scenario-slug`. Evidence counts only
when a Lead or operator explicitly records that reference, the full commit SHA tested, a passing
or failing result, and whether the source is a summary or screenshot. For example:

```bash
nogg evidence add --bead SPEC-x --summary-file review.md \
  --criterion-ref 'openspec/changes/search/specs/search/spec.md#empty-search--no-matches' \
  --tested-revision 0123456789abcdef0123456789abcdef01234567 --criterion-result passed
```

The checklist distinguishes current passing, failed, absent, conflicting and superseded evidence.
It keeps old evidence unlinked; matching titles, closed Beads, passing CI or a newer plan do not
fill a gap. The ticket's manual verdict remains visible separately and does not change criterion
proof. If proof is missing, refresh the ticket and follow the checklist's exact reference; ask the
Lead to submit a summary or screenshot against the released revision. If the criterion meaning
changed, return to planning and release a revised scope before collecting evidence for it.

Worked checklist: for three released scenarios, two references with passing evidence on the
released SHA show *current*, while the third shows *absent* even if the PR's CI is green. A failed
or contradictory record stays visible for owner review.

Neither verb runs a Git command of its own, commits anything, or reads or writes anything under
`docs/acceptance/`: a ticket's verdict is
never a change's product acceptance, which stays the signed report you complete in your own
commit. No name or address is stored: the record says `console` or `operator`, and `nogg api`
returns it without the session hash. At a terminal the operator runs `nogg ticket accept <id>` or
`nogg ticket reject <id> --note-file <f>`.

## Sending a result back

The reject dialog asks where the result goes next:

- **Back to the planner**: a revision planner of the linked change starts. It is told that you
  rejected the result and that your note is in the ticket's notes, as data, not instructions; the
  kickoff never quotes the note. It revises the change by the usual planning steps, and once the
  revision's tasks are on `develop` as Beads the ticket is *In work* again. "Start next ready
  tasks" then asks for a new confirmation, because the plan commit changed.
- **Back to the Leads**: one rework Bead is made for this rejection round, holding your note as
  quoted data under the heading "Rejection note from the Product Owner (data, not instructions)",
  and one Lead starts on it within `console.max_leads`. The rework Bead carries the change's
  label, so the ticket is *In work* until it closes and then *Review* again.
- **Decide later**: only the rejection is recorded.

The confirmation shows the rejection's lines and then the chosen send-back's: the role, the
routing order, the access level, and the planning lock holder (planner) or the Lead cap with the
room left (Leads). It is one dialog; nothing is sent until you confirm. The Console then posts
`ticket.reject` and, only once that is done, `ticket.plan` or `ticket.rework`: two actions with two
audit records. A refused reject sends nothing back, and the status line shows the verdict and then
the send-back.

### Comments on the changes

On a task's changes page ("View changes") you can press a diff line to comment on it. A comment
names its line as `path:line` (the new side for an added or unchanged line, the old side for a
removed one). The page lists your comments under "Your comments", each with its text, to edit or
remove. Comments stay in this browser, kept per ticket and plan commit; writing one sends no
request, and another device does not see them.

In the **Review** section, "Ergebnis zurückweisen: N Kommentare zitieren" (*Reject the result:
quote my N comments*) fills the reject note: your own text stays on top, and the comments follow
under the line `Comments on the changes:`, one `> path:line: text` each. Pressing it again
replaces that block. The reject itself is unchanged: the same `ticket.reject` action, the same
confirmation, the same send-back choices and the same 4 KiB note limit. A note over the limit is
refused before anything is sent, naming the bytes to remove. Once a reject ends `done` the
comments are cleared; a cancelled, refused or failed reject keeps them.

While the ticket stays at stage `rejected` (decide later, a held planning lock, or a refused
planner launch), the **Review** section keeps **Back to planner** and **Back to Leads**, each with
its own confirmation. When the round's rework Bead exists but no Lead holds it (a full cap or a
usage denial), the ticket is *In work*, and **Back to Leads** stays with the line "Rework Bead
`<id>` waits for a Lead"; its confirmation names that Bead and its title. `ticket.rework` runs `nogg ticket rework <id> --grant <g>` with a grant that holds
no text: the note is already on the ticket. A full cap answers *No Lead started* and the rework
Bead waits; pressing "Back to Leads" again later starts a Lead on that same Bead, never a second
Bead. When a Lead already works on it, that Lead is the answer and nothing starts. "Start next ready
tasks" never starts a Lead on a rework Bead.

In **Release and progress** a rework Bead is a row like the change's other Beads, marked *rework*,
with its Lead and the Lead's live status. At a terminal the operator runs `nogg ticket plan <id>`
(at stage `rejected` it starts the revision planner) or `nogg ticket rework <id>`.

## Planning a ticket

A human ticket is handed to a planner from its detail view. The **Plan** section shows:

- **Hand to planner**, offered only while the ticket is open and at the stage *No plan yet*
  (`none`) or *Planner ended* (`planner-ended`, a planner stopped without linking a change). At
  *Planning* the control is gone and the planner's live status shows instead.
- **Planner sessions**: every planning session of the ticket, oldest first, with its live status
  (`live · working`, `stopped`, …).
- **Change**: the change the planner linked, whether it is on `develop` yet, and its tasks with
  their Beads.

A routine ticket, one of type `bug`, `chore` or `task` (preparing a release, say), is worked
without an OpenSpec change. While it has no linked change and no planner has worked on it, the
**Plan** section says *No change needed for a routine ticket* instead of listing the empty planner
sessions and change, **Release and progress** and **Results** say there is nothing to release or
report, and **Hand to planner** stays as a secondary action for a ticket that turns out to need a
plan. Once a planner has worked on it, it reads like any other ticket.

Pressing **Hand to planner** first reads the board and the routing view and asks you to confirm:
the role (a planner that reads the ticket, plans it as an OpenSpec change and links the change),
the routing order for the planning role, the access level (`console.planning_access`: the
restricted profile by default, `--full-access` only when set to `full-access`) and, when the
planning lock is held, who holds it. Nothing is sent until you confirm. The planner acts on the
ticket's text, so with full access the dialog says that whoever wrote the ticket can steer a
session that does not ask first; see [Security model](security-model.md#console-actions). The
action `ticket.plan` then runs `nogg ticket plan <id> --grant <g>`, and the status line follows
it until it ends:

- **Started planner `<session>`**: `nogg session launch --role planning --planning-id
  ticket-<id> --description <kebab title> --bead <id>` started it (routing and usage admission
  are the launch's own), it was kicked off with the ticket (its title quoted as data, not as
  instructions) and the instruction to run `nogg
  ticket link <id> --change <change>` after committing and before `plan-end`, and the ticket got
  a note "handed to planner `<session>` from the Console at `<time>`". A retry after a planner
  ended without a link uses the planning id `ticket-<id>-r<N>`.
  If the kickoff did not arrive, the result says so and carries its text
  (`kickoff_message`); resend it at a terminal with `nogg session kickoff <session> --message
  "<text>"`.
- **Already working**: a planner of the ticket is live, so nothing started. Pressing again never
  starts a second planner, also not when the Console and a terminal press at the same moment:
  the second is told a planner is being started (`starting`).
- **Refused**: `planning_lock_held` (another planner holds the lock: press again once it is free;
  the Console never waits or forces it), `usage_denied` (the usage gate refused the launch;
  nothing is recorded), `ticket_linked`, `ticket_closed` or `not_a_ticket`. A refused action
  has used up its grant; pressing again writes a new one.

When the planner links its change, the ticket carries the label `nogg:change:<change>` and the
section shows the change and its tasks; once the change is on `develop` with Beads the stage
becomes *Plan review*. Only the ticket's own planner, proven from its session record by process
ancestry, or the operator at a login terminal may link: `nogg ticket link <id> --change <name>`.
Any other session, the Console and the Orchestration Agent are refused.

## Reading a plan

`#/plan/<change>` shows a change's plan in four tabs: **Vorschlag** (`proposal.md`), **Design**
(`design.md`), **Aufgaben** (`tasks.md`) and **Anforderungen** (each `specs/<capability>/spec.md`
under its capability's name). The page reads `GET /api/v1/plans/<change>`, which runs
`nogg api plan <change>` ([Console API](console-api.md#plan)): the documents come from the Git
objects of local `develop`, never a working tree, so a planner's unfinished edits never show, and
the page names the `develop` commit it shows. An archived change is read by its archived directory,
like `#/plan/2026-09-02-end-to-end-acceptance`. A document cut at the reader's bounds (256 KiB per
document, 1 MiB per answer, 50 spec files) says so.

The text goes through the chat's safe Markdown renderer: paragraphs, lists, emphasis and code, as
text nodes only. A heading in a document is shown as a heading; HTML in a plan stays visible
characters. Lines wrap and code blocks scroll inside themselves, so a phone at 360 CSS pixels never
scrolls the page sideways.

The reader is linked from the ticket's plan section (once the change is on `develop`), from the
*Nächster Schritt* card at *Plan review*, beside the release control, and from each change and
recently archived change on the Roadmap.

**Kommentar an Planner.** Each heading offers *Kommentar an Planner*. It is a plain link to the
"Neue Idee" form (`#/planner/new?q=`, see [Neue Idee](#neue-idee)) with the change and the document
named and the heading and its passage quoted, cut to the prefill's 2,000 characters. Commenting
sends nothing: you add your own words there and choose "Mit dem Planer ausarbeiten" or "Direkt als
Ticket anlegen", and only that choice creates anything.

## Reviewing the changes

`#/ticket/<id>/changes/<bead>` shows what one Bead of a ticket changed: a list of the changed files
with their status and **+N −M** line counts, then each file's unified diff as plain text in its own
box. The page reads `GET /api/v1/diffs/<bead>`, which runs `nogg api diff <bead>`
([Console API](console-api.md#diff)): the Bead's branch against its merge base with local
`develop`, or, once the branch is merged and deleted, the commits whose subject carries the Bead's
token. The page names which source it read and its head commit.

Added and removed lines are marked by colour only; a diff's text is never interpreted, so HTML in
the code stays visible characters. Each box scrolls inside itself, so a phone at 360 CSS pixels
never scrolls the page sideways. A binary file is listed without content; a sensitive file (`.env*`,
`*.pem`, `*.key`, `id_*`, anything under `.nogging/state/` or `.beads/`) is listed with its counts
and its content hidden. A list or diff cut at the bounds (300 files, 512 KiB, 4,000 lines per
file) says so. The page is reached from *Änderungen ansehen* on each Bead of the ticket's results
and on each result of a review in the waiting list.

## Releasing a plan

At *Plan review* nothing has started: no Lead runs for the change until you release it. The
**Release and progress** section of the ticket view shows:

- **Release plan**, offered at the stage *Plan review* (`plan-review`). After a release it
  becomes **Start next ready tasks (N)** while N ready Beads of the change remain that no live
  Lead holds; each press is a new confirmed, audited action, and it is the only way a next wave
  starts.
- Whether the plan was released, when, and for which plan commit.
- **Progress**: per Bead of the change its status, its ready mark, its Lead sessions and their
  live status. The panel follows the live session stream, so a Lead going from `working` to
  `blocked` shows without a reload, and a Lead that just started joins its Bead's row.

Pressing the control reads the board and the routing view and asks you to confirm: the change
and its plan commit, the ready Beads no Lead holds, the Lead cap (`console.max_leads`), the Leads
running now and the room left, how many Leads will start and how many Beads will wait ("four
Leads will start and two Beads will wait"), the routing order for the Lead role, and the access
level (`console.lead_access`: the restricted profile by default, which cannot push, so no pull
request opens by itself; `--full-access` only when set to `full-access`). The action
`ticket.release` then runs `nogg ticket release <id> --plan-commit <sha> --grant <g>`:

- **Done**: the release was recorded (the first time, or for a changed plan) as `nogg_release`
  metadata and a note on the ticket, and the status line names every Lead that started and the
  Bead it works, and every Bead that waits and why (no room under the cap, the usage gate
  refused it, the launch failed or did not say whether it started, or the call ran out of
  time). Each Lead got the default Bead
  kickoff plus one sentence naming the ticket and one asking for its evidence before `done` (see
  [Results](#results)); the ticket's own text never reaches a Lead through the kickoff.
- **Refused**: `plan_changed` (a newer commit of the change reached `develop` after the dialog
  was shown, and a Lead ticking one task is enough: nothing is recorded or started; the page reads
  the ticket again, so check the new plan commit and confirm again),
  `lead_cap_reached` (the cap is full, so no Lead started, though a first release is still
  recorded and the message says so: press again once a Lead ends), `not_planned`,
  `plan_not_on_develop`, `no_beads`, or `bad_config` (`console.max_leads` is not 1 to 5).

### Releasing a reviewed scope

A release from the Console is consent to one exact scope, not to the whole change. Above the release control the section lists the tasks of
the approved plan, each with its status; a closed task, or one without its one Bead, cannot be
selected. By default every open task is selected, or the scope approved earlier for the same plan
commit. **Keep in backlog** is a choice of its own: it writes nothing and starts nothing.

The confirmation names the change and plan commit, the selected tasks and those kept in the
backlog, the waves of tasks that may run in parallel, any selected task whose open prerequisite is
not selected, the Lead access profile and cap, the Beads likely to start now, and the cost, which
is *not known* because nothing meters a Lead before it runs. It says that it enrolls nothing for
automatic starts. The tasks, the access profile and the cap travel only inside the single-use
grant, and `nogg ticket release` checks them again under the release lock:

- `scope_required`: a Console grant without the whole scope releases nothing;
- `scope_changed`: the access profile, the cap or the plan's task set changed after the dialog
  was read; the message and the `diff` field name what was confirmed and what is now;
- `scope_incomplete`: a selected task needs an open task outside the scope (`missing`).

The record in `nogg_release` keeps the scope with a version and a SHA-256 digest, and the ticket
read shows it as `plan.release.scope` only when the digest matches. Leads start only for Beads of
its tasks; others wait as *its task is not in the approved scope*. A later call (the Console's next
press or a manual `nogg ticket release`) checks the recorded scope again and refuses with
`scope_changed` when the plan commit, access or cap moved on. The plan commit is also read again
before each Lead starts, so a plan that changes during a release starts no further Lead (*the plan
changed during this release*). The operator can bound a manual release with `--tasks <task ids>` (comma-separated, for example `--tasks TASK-ID`);
without `--tasks` and without a recorded scope a manual release covers the whole plan, as before.
`nogg api ticket <id>` carries the preview as `plan.release_scope`: its `tasks`, parallel
`groups`, `dependencies` and `cost`.

Only a Bead of a task in the change's `tasks.md` gets a Lead; a Bead that merely carries the
change's label waits as *not a task of the plan* (see [Security
model](security-model.md#launching-leads-from-the-console)). A ready Bead whose earlier Lead has
ended counts as free and gets a new Lead, and the dialog of a later wave says so. The cap
counts every live Lead session of the checkout, whoever launched it, and a Lead counts as live
unless its backend proves it gone. A Lead started by hand at a terminal is counted but not held
back. Pressing again
never starts a second Lead for a Bead a live Lead holds, and two releases at the same moment
cannot overrun the cap: the second answers `busy` and starts nothing.

### Why the plan commit moved

Every commit that touches the change directory gives the plan a new commit, and a Lead ticking its
task in `tasks.md` is one. When the current plan commit differs from the released one, the
**Release and progress** section and the release dialog say which of these it is, name the
commit you would confirm and the next step:

| What you see | What it means | What to do |
| --- | --- | --- |
| *Progress update only* | Only the checkbox of task rows in `tasks.md` changed, and the ticked or unticked tasks are named. | Nothing in the plan's meaning changed; confirming records the new commit as the released plan. |
| *The plan changed* | Anything else changed: task text, an estimate, an acceptance check, dependency text, the order of rows, another checklist, a spec, design or proposal, the execution notes, an added, deleted or renamed file, or a file mode. Up to 20 changed files are listed. | Read the changed plan on `develop` before you confirm; confirming releases the new plan. |
| *The plan content is the same* | The new commit changed nothing in the change directory's files. | Confirming records the new commit. |
| *What changed is not known* | The comparison could not be made, with the reason. | Treat it as a changed plan and read it before you confirm. |

The comparison is information only. It covers the plan files and says nothing about the ready
Beads, their dependencies, the Lead access or the routing: the dialog's other lines show those as
they are now. The release itself still decides from the exact commit: the dialog sends the commit
it showed, `nogg ticket release` refuses it with `plan_changed` when `develop` has moved on, even by
one more tick, and a release records the current exact commit as before.

`nogg api ticket <id>` carries the comparison as `plan.comparison`: its `status`
(`first_release`, `identical`, `progress_only`, `changed` or `unavailable`), its `reason`, both full
commits, the changed `paths` and the `ticked` and `unticked` task ids. It compares content, not
Git object names: a versioned SHA-256 digest over the sorted relative paths, modes and
length-prefixed contents of the whole change directory, with only the checkbox character of a task
row that the task parser of the Roadmap reads unambiguously set aside. The reads are bounded (400
files a side, 1 MiB a file, 8 MiB in all, 10 seconds) and use four Git processes per pair of
trees, cached for one answer. It answers *unavailable* rather than guess:

- `missing_object`: the released commit, or a file in it, is no longer in this repository's history
  (for example after a history rewrite, a shallow clone or garbage collection), or the change
  directory did not exist at that commit. Fetch the history, or read the plan and confirm again;
  the next release records a commit that exists.
- `release_commit_unknown`: the release record names no full commit.
- `plan_commit_unknown`: the change is not on local `develop`.
- `unsupported_entry`, `bad_path`: the change directory holds a symbolic link, a submodule or a
  file name that cannot be compared safely.
- `ambiguous_tasks`: `tasks.md` repeats a task id or is not UTF-8.
- `limit`, `git_failed`: the change is too large, Git was too slow, or Git did not answer.

An older Console server that sends no comparison reads as unavailable too.

## Results

Once a human ticket's change has Beads, its detail view shows a **Results** section with one row
per Bead of the change:

- **Pull request**: `PR #<n>`, taken from the Bead's Lead's latest `done` signal (`PR #<n> open`)
  or else the last `PR #<n>` in the Bead's notes. When `gh` answered, the number links to the pull
  request (only an `https://` link to that pull request on `github.com`, or the host `GH_HOST`
  names, is ever linked; it opens in a new tab with `rel="noopener noreferrer"`) and shows its state (open, draft, merged, closed) and its CI state
  (passing, failing, running, no checks). Without `gh`, without network or when the call fails, the
  number shows without a link and the CI state reads *unknown*; the ticket still loads. `nogg`
  asks `gh pr view` once per pull request, at most four at a time and all within 6 seconds, and
  keeps each answer for 120 seconds, so a Refresh does not ask again within that time.
- **Summary**: the text the Lead stored with `nogg evidence add --summary-file`, scrubbed like every
  ticket text and shown as text with its line breaks.
- **Screenshots**: the images the Lead stored with `nogg evidence add --screenshot`, shown as
  images.
- **Approved acceptance criteria** (on Reviews): each scenario parsed from the released revision,
  its explicit source, tested commit, result, age and gap reason. Legacy evidence stays on its Bead
  without an inferred link.
- **Checks**: what `nogg bead checks <bead>` says, with the same reasons (see
  [Work context](work-context.md#checks)). Each `nogg test` stage reads *proven* (a recorded run
  passed on the Bead's current worktree state, or on one that differs only in docs or Markdown),
  *stale* (it passed, but a relevant file changed since; the reason names it), *failed*,
  *missing* (no run) or *unknown*. Below it, the task's test scenarios as a checklist for the
  reviewer (a passing stage proves its suites ran, not that each scenario has a test), the
  **hand-off** (complete or not: committed, pushed, pull request, CI) and the **human decision**
  (this ticket's verdict and the acceptance report's signature), shown apart and only read. A
  Lead's note that the tests pass proves nothing here.

A Lead launched by a release is asked in its kickoff to run `nogg evidence add --bead <its Bead>
--summary-file <file>` before it signals `done`, and to add `--screenshot <file>` only when it
changed a user interface. `nogg evidence add` runs only for that Lead (proven from its own session
record by process ancestry) or the operator; it accepts a UTF-8 summary of at most 16 KiB and PNG,
JPEG or WebP screenshots of at most 5 MiB each, at most 10 per Bead, judged by their content, never
by their file name, so an SVG or a renamed text file is refused. A call with any refused item
stores nothing. The items are kept under `.nogging/state/evidence/<bead>/` of the canonical
checkout, named by their SHA-256, with a `manifest.json`; directories are `0700` and files `0600`.
A new summary replaces the old one.

To link that evidence to one checklist item, add `--criterion-ref <id> --tested-revision <full-sha>
--criterion-result passed|failed`. One reference is recorded per command. The source must be a
summary or screenshot in that same command. References and outcomes are bounded and retained with
their timestamp; existing manifests without references still load as unlinked history.

A screenshot reaches only a logged-in browser: `GET /api/v1/evidence/<bead>/<sha256>` sits behind
the session check (no session cookie: 401, no image bytes), checks the Bead id and the hash against
their patterns before any process starts, asks `nogg api evidence`, checks the bytes once more by
their magic bytes and answers with a `Content-Type` fixed from that check, `X-Content-Type-Options:
nosniff`, `Content-Security-Policy: sandbox; default-src 'none'; frame-ancestors 'none'`,
`Content-Disposition: inline` and `Cache-Control: no-store`. At most two screenshot reads run at once; further ones are told to try again. What this guards and what it
does not is in [Security model](security-model.md#ticket-results-and-evidence).

## Planner

The Planner keeps private planning drafts: chats that are not yet a ticket. A draft creates no
ticket, no Bead and no planning lock; it is a title, its times, a version and whether it is
archived (the conversation itself arrives with the planner chat). Drafts belong to an **owner**, not
to a login: a Console login says only that someone opened a login link, so it shows no draft of
anyone.

- **Enrol.** On `#/planner`, a device that is not enrolled offers **Enrol this device**. That makes a
  new owner with an empty history and this device as its first device. It never adopts an existing
  owner or history, so the first browser to log in cannot claim anybody's chats.
- **Pair.** An enrolled device offers **Pair another device**: a code such as `7K2QD-M9XRB`, valid
  once for five minutes. The other device, logged in, types it under **Pair with an enrolled
  device** and from then on sees the same drafts. A newer code replaces the owner's earlier ones; a
  used, expired or replaced code is refused, and five wrong codes in a minute from one address (20
  from all) pause pairing for that minute.
- **Revoke.** **Your devices** lists the owner's devices; **Revoke** ends one device's access at once
  (its Console login stays). Revoking the device in hand also forgets its key.
- **Drafts.** **New chat** starts a draft and opens it at `#/planner/<id>`, where it is renamed or
  archived. The list searches titles, shows the newest change first and switches to archived drafts
  (`#/planner?archived=1`), where **Restore** brings one back. Every change names the version it was
  made on: when another device changed the draft first, the page says so and shows the newer one.

### Planner draft

`#/planner/<id>` opens on its chat. In this order the page shows the draft heading
with **⋯**, the visible **Rename** form, the planning chat with the guided questions as chips above
the composer, and a row with **Plan** and **Quellen**.

- **Plan** and **Quellen** open their pane as a sheet over the chat; **Close** or Escape closes it.
  The chat, the plan and the sources stay mounted the whole time, so the composer's unsent text, an
  answer that is streaming and the plan's state survive opening and closing a sheet. A reply
  offered as a plan proposal opens the Plan sheet.
- **Übergeben** (handing the draft to formal planning) stays in the Plan sheet, with its preview and
  confirmation.
- The guided interview's prompts and suggested answers are chips in the chat; your own answer,
  **Decide later** and the decided and open questions stay with them.
- **⋯** holds the draft's times, **Archive** or **Restore**, export, permanent deletion with its
  preview and confirmation, and the retention for archived drafts (also on the list).

The draft's requests are unchanged; the layout only moves controls, and every former control is in
the chat, a sheet or the ⋯ menu. The composer's stored unsent text is cleared only when the Console
accepts the turn (a started stream or a repeat); a refused turn keeps it for the retry.

Limits: 16 owners with an active device per project (an owner whose last device was revoked holds
no slot), 8 active devices per owner, 500 drafts per owner, titles of at most 120 characters. One
login enrols at most three owners an hour and may fail five pairing codes a minute; one owner makes
at most ten pairing codes in ten minutes.

At most 256 owner records are kept, active or not. When that limit is reached, enrolment first
removes every owner record with no active device and no draft that has not changed for 24 hours
(its newest device enrolment or revocation), and then goes ahead. An owner that holds a draft is
never removed this way; old drafts go only by the draft retention rules.

### Neue Idee

The Planner section is named **Ideen** at every width. Its page opens with a **Neue Idee** form: one
field, *Was soll gebaut werden?*, and two choices. Typing creates and sends nothing.

- **Mit dem Planer ausarbeiten** creates one private draft through the existing
  `POST /api/v1/planner/drafts` with a request id, titled from the idea's first line (at most 120
  characters), and opens it at `#/planner/<id>` with the whole idea in the planning chat's composer,
  unsent. A repeated press for the same idea sends the same request id and gets the same draft back.
  With `console.planner_chat` off the draft opens with the idea kept in the composer's saved text and
  the existing "chat is off" notice.
- **Direkt als Ticket anlegen** opens the Board's existing **New ticket** form with the first line as
  title and the idea as description; its limits, its **Create** confirmation and the `ticket.create`
  action are unchanged, and no ticket exists before **Create**.
- A device that is not enrolled sees the existing **Enrol this device** and pairing controls inside
  the form; the typed idea stays in the field across the enrolment, and the planner choice opens
  once the device is enrolled. The ticket choice needs no enrolment.

**Prefill link.** `#/planner/new?q=<text>` opens the form with the field prefilled. The text is
decoded once, its control and format characters (`\p{Cc}`, `\p{Cf}`, line and paragraph
separators) are removed (a line feed is kept as a line break), it is cut to 2,000 characters and it
is set as the field's text, never as markup. A prefill never creates a draft or a ticket and never
sends a chat turn: each still needs the owner's press, and the ticket its confirmation. Draft ids
are 32 hex characters, so `new` is never a draft.

### How it is kept

Each device holds a random 32-byte owner key in the cookie `nogg-owner-<port>`: `HttpOnly`,
`SameSite=Strict`, `Path=/api/v1/planner`, 400 days. The key is never shown or logged. It has no
`Secure` attribute on local HTTP. The Console adds `Secure` when running behind its configured
Tailscale Serve HTTPS host.
The key is bound to the project, not to the port: after the Console moves to another port, the
cookie of the old port still works and is handed back under the new name. A browser that sends the
keys of two different owners (another page on the same host can set a cookie for this one) is
refused with `owner_ambiguous` rather than given either owner. The host keeps
only its lookup name, the SHA-256 of the project id and the key, so a key opens nothing in another
repository. The state is under `.nogging/state/console/planner/` of the canonical checkout:
directories `0700`, files `0600`, written atomically and never through a link; a file that is a link,
readable by others or of another user is refused, never repaired.
A new file is written whole under a temporary name and only then linked under its own, so a write
that fails leaves no file under that name.

An owner record changes only under its lock, `owners/<owner>.lock`, so two Console processes that
share one state folder lose no device entry. Waiting for the lock never blocks the server and ends
after two seconds with a `busy` refusal (409), which the page asks to try again. A lock whose
process is gone, or one older than 30 seconds, is stale: exactly one process claims its takeover,
by creating `<lock>.taking` exclusively, and removes the lock only while its inode, time and
random nonce are still those it judged stale. A holder releases its lock only while it still
carries its own nonce. A pairing code is used up under the owner's lock, so a `busy` refusal
leaves it valid. An owner record with a date that cannot be read is never pruned.

| Path | Holds |
| --- | --- |
| `project.json` | the project id the state belongs to; state copied under another root is refused (`project_mismatch`) |
| `owners/<owner>/owner.json` | the owner's devices: id, label, times, revocation |
| `owners/<owner>/drafts/<id>.json` | one draft |
| `devices/<lookup>.json` | which owner and device a key stands for |
| `pairing/<lookup>.json` | an open pairing code: its owner, the device that made it, its expiry |
| `audit.jsonl` | one line per enrolment, pairing code, pairing, refused code and revocation: the time, the act and short owner and device ids, never a key, a code, a label or a title |

The project id is taken from the canonical root `nogg api version` names. Moving or renaming the
checkout therefore changes the id: the planner answers `project_mismatch`, every owner key stops
working and the drafts stay on disk untouched. Moving the checkout back restores access.

Every file carries the state version `v`. A Console that finds a newer version shows
*The planner state was written by a newer Console* and reads nothing (`state_too_new`), so a
downgrade never misreads newer data.

### Routes

Every route needs the login. Every `POST` also needs an `Origin` of the Console, a JSON body and the
session's `X-Nogg-Csrf` token; every route below `owner/devices`, `owner/waiting` and `drafts` also needs the owner
cookie, and takes the owner only from it. The shapes are in
`schemas/console-api/v1/planner.schema.json`, with an example in each definition.

| Route | Answer |
| --- | --- |
| `GET /api/v1/planner/owner` | `{"enrolled": false}` or `{"enrolled": true, "device": "<id>"}` |
| `POST /api/v1/planner/owner/enrol` `{"label"}` | `201`, sets the owner cookie; `409 already_enrolled` |
| `POST /api/v1/planner/owner/pair-code` | `201 {"code", "expires_at", "ttl_s"}` |
| `POST /api/v1/planner/owner/pair` `{"code", "label"}` | `201`, sets the owner cookie; `401 bad_code`, `429 too_many_attempts` |
| `GET /api/v1/planner/owner/devices` | `{"devices": [...]}` without key material |
| `POST /api/v1/planner/owner/devices/<id>/revoke` | `{"device": {"id", "revoked_at"}}` |
| `GET /api/v1/planner/owner/waiting` | `{"entries": [{"key", "revision", "until", "at"}]}`, the owner's dismissed (`until` null) and deferred rows of Wartet auf dich, oldest first |
| `POST /api/v1/planner/owner/waiting/dismiss` `{"key", "revision", "until"}` | `{"entries"}`; at most 500 entries and 64 KiB per owner, when full, expired deferrals leave first, then entries whose key is no row of the waiting list built from the answers the Console already holds (the dismissal starts no read; without a held attention answer this step is skipped), then the oldest; a deferral's `until` is an ISO date and time with a zone (`Z` or `±hh:mm`; `2026-12-20T10:00`, `2026-12-20` or free-form text are refused) and lies after now and at most seven days ahead (entries stored before keep a farther time and stay readable); `400 bad_request`, `413 too_large` store nothing |
| `POST /api/v1/planner/owner/waiting/restore` `{"key"}` | `{"entries"}` without that row |
| `GET /api/v1/planner/drafts?q=&archived=1` | `{"drafts": [...], "total", "truncated"}` (at most 200) |
| `POST /api/v1/planner/drafts` `{"title", "request_id"}` | `201 {"draft"}`; a repeat with the same `request_id` answers `200` with the same draft |
| `GET /api/v1/planner/drafts/<id>` | `{"draft"}`; `404 unknown_draft` for another owner's draft |
| `POST /api/v1/planner/drafts/<id>/rename` `{"title", "version"}` | `{"draft"}`; `409 stale_version` with the current `draft` |
| `POST /api/v1/planner/drafts/<id>/archive` `{"archived", "version"}` | `{"draft"}`; `409 stale_version` |

Without an owner cookie the owner and draft routes answer `403 owner_required`, with keys of two
owners `409 owner_ambiguous`; a planner state that
cannot be read safely answers `503` with `project_mismatch`, `state_too_new`, `state_unsafe` or
`state_corrupt`. The code is `server/planner/` (`store.js`, `owner.js`, `drafts.js`),
`server/routes/planner.js`, `web/planner-client.js` and `web/views/planner.js`.

### The planning chat

A draft's page holds its **planning chat** with Pi. It is read-only by construction, not by
prompt: the planner can discuss, compare and explain, and it cannot run a command, write a file,
take the planning lock, touch a ticket or a Bead, or message an agent. It is off until the operator
sets `console.planner_chat` to `true` (see `docs/configuration.md`); until then the panel says
so and every turn is refused with `unavailable`.

- **What answers.** The panel names the models of the `complex` tier's Pi rows, each with its
  sign-in state, and the effort; the owner picks both, and a turn starts only when Pi proves it runs
  exactly that model. It never switches model or provider by itself. The Pi quota line comes from
  the Usage page's own reading, and each answer ends with its tokens, cost (when Pi reports one) and
  context share.
- **What it reads.** Three tools only, `project_list`, `project_read` and `project_search`: tracked
  text of the canonical checkout at its current commit, never the working tree, never `.env`, keys,
  `.git`, `.beads` or `.nogging/state`. While one runs, the panel shows its name; never its
  arguments or its result. What a tool returns is quoted as data.
- **Send, Stop, Retry.** Enter sends, Shift+Enter adds a line, an input method's composition never
  sends. The answer streams as text; a polite status line says what happens, never token by token.
  **Stop** cancels the turn and keeps its partial text; closing the tab or losing the network
  cancels it too. **Retry** sends the same message again as a new turn. A message is at most 15 KiB
  of UTF-8, so it fits the Console's 16 KiB request limit with its fields; the counter shows the
  budget. One turn runs per chat and at most two per owner.
- **Where it runs.** Each turn is one `nogg planner turn` (see `docs/commands.md`, *planner*): one
  dedicated Pi child in RPC mode, outside every checkout, with no extensions, skills, prompt
  templates, context files, MCP or built-in tools and only the selected provider's credential. The
  Console writes a single-use grant (action `planner.turn`) holding the chat, request, model, effort
  and the SHA-256 of the message; the message itself travels on the child's standard input, never on
  a command line or in a grant. The turn's Pi session lives under
  `.nogging/state/console/planner-pi/<chat>/` (`0700`); its session id is the chat's own id, so a
  chat only ever continues its own. The transcript is kept and resumed as *The conversation and its
  lifetime* below describes.

| Route | Answer |
| --- | --- |
| `GET /api/v1/planner/chat` | what the chat offers here: `available`, `reason`, `models`, `efforts`, `tools`, `limits`, and `clients` (Pi, Claude Code and Codex, each with its own fields, `charges` and `modes`) |
| `POST /api/v1/planner/drafts/<id>/turn` `{"request", "message", "provider", "model", "thinking", "runtime"}` (`runtime` `pi`, the default, `claude` or `codex`) | `200` and an NDJSON stream: `started`, `delta`, `tool`, `retry`, `usage`, last `done` (`completed`, `cancelled`, `failed` or `refused`, with a `code`); blank lines are keepalives. Before the stream: `404 unknown_draft`, `409 turn_running`, `409 model_unavailable`, `413 too_large`, `429 too_many_turns`, `429 planner_busy` (the server-wide turn cap), `503 unavailable`; from the conversation record (below): `200 {"repeat": true, "chat", "turns"}` for a request it holds already, `409 request_mismatch`, `409 turn_unknown`, `409 model_pinned`, `409 chat_full`, `410 deleted` |
| `POST /api/v1/planner/drafts/<id>/turn/cancel` `{"request"}` | `202 {"cancelled": true}`; `404 no_turn` when no turn of this owner with that request runs |

The shapes are in `schemas/console-api/v1/planner-chat.schema.json`. The code is
`server/planner/chat.js` and `chat-route.js`, `web/planner-chat.js`, `web/views/planner-chat-panel.js`,
and on the host `scripts/lib/planner_pi.py` with its readers `scripts/lib/planner_pi_readers.ts`.

**Claude Code as the client.** When the host sets `console.planner_claude` (`nogg planner`),
the chat offers Claude Code as a second client beside Pi. The panel shows each client; an unavailable one
stays disabled with its reason (signed out, too old, another provider, no model) and Pi keeps working.
Claude Code planning has no tool at all: it sees only what the owner writes, and the panel names the modes
it does not offer and why. A chat stays with the client and model it started with; switching is a fork,
which first answers `409 consent_required` with a preview of the new client and model, how many turns and
bytes of quoted transcript go to it and what a turn may cost; the fork happens only when the owner repeats
its `consent` value. A deleted Claude chat removes its session record, its transcript in Claude Code's
projects directory and its working directory; a link is never followed.

**Codex as the client.** Codex is offered only when the installed CLI meets the supported version,
the signed-in ChatGPT account and a planning model are available, and its credentials can be copied
into a private per-chat Codex home. A logged-out or API-key-only Codex setup stays disabled. Each
chat has a scratch directory outside the checkout and its own Codex home, separate from both browser
drafts and unrelated CLI conversations. Codex receives the exact requested model and thread ID;
shell, file, web, extension, MCP and subagent tools are disabled, and unknown tool events are refused.
Project readers are unavailable and the panel says why. If a recorded thread is gone after restart,
the chat offers an explicit fork and never resumes the latest or a recent unrelated conversation.
Switching to Codex is a fork and requires the same consent preview for the quoted context and possible
charges. Deleting a Codex chat removes its private Codex home and scratch directory; a link is never followed.

### Guided questions

Beside the chat each draft has optional **Guided questions**: Explore, Design and Prepare are
reversible views on the same draft, and switching keeps every question and decision. When no
question is open the panel offers interview prompts in the interview's language (the owner can
set it); one question is open at a time. A question shows suggested answers with their tradeoffs,
a field for the owner's own answer and reason, and **Decide later**, which keeps it as an open
question and records nothing. Decisions can be changed (the earlier answer stays in its history)
or reopened. An answer that contradicts an earlier decision on the same topic is refused until the
owner replaces that decision. Nothing is preselected, and a change that says it comes from a
skill, the planner or a suggestion is refused (`advice_only`): only the owner answers. The free
chat is never blocked by the interview.

| Route | Answer |
| --- | --- |
| `GET /api/v1/planner/drafts/<id>/interview` | `{interview}`: `mode`, `language`, `questions`, `current`, `decisions`, `open_questions`, `version` |
| `POST .../interview/{mode,language,ask,answer,skip,revise}` with `version` | `{interview}`; `409 stale_version`, `409 question_open`, `409 contradiction` (with `conflicts`), `409 interview_full`, `400 no_answer`, `403 advice_only` |

The record keeps headroom under the 64 KiB private-state file limit: once asking a question,
answering or revising one would take it past 48 KiB, the request is refused with `409 interview_full`, the
record is left byte-identical and the panel says why. Switching the mode or language, Decide later
and reopening a question keep working, so the owner can always move on. Each question keeps only
its latest five earlier answers in its history.

The shapes are in `schemas/console-api/v1/planner-interview.schema.json`; the record is
`planner/owners/<owner>/interviews/<draft>.json` (`0600`). The code is `server/planner/interview.js`,
`server/routes/planner-interview.js` and `web/views/planner-interview-panel.js`. Agents use the same
guidance through the shared skill `.agents/skills/planning-interview/SKILL.md`, which each
runtime's `/plan` offers beside `openspec-explore`; it is advice only and grants nothing.

### The conversation and its lifetime

A draft's conversation is kept turn by turn under `owners/<owner>/chats/<id>/`: `head.json` (the
pinned provider and model, the provider session it continues, the turn and event counters and the
request ids already used) and `turns/`, one file per turn, a long reply split into parts. Every change
runs under the chat's lock (`chats/<id>.lock`; a lock of a dead process or older than 30 s is taken
over) and replaces whole files atomically.

- **Exact resume.** A chat continues only its own recorded provider session; it never opens the
  latest or another conversation. The provider and model are fixed by the first message; another
  model is a fork.
- **One turn per request.** Each message carries the client's request id. Two tabs or a retry
  after a lost answer that send the same id and the same message get the recorded turn back, and
  nothing is sent to the provider again; the same id with another message is refused
  (`409 request_mismatch`). The turn route records the message before it starts Pi; a repeat answers
  `200 {"repeat": true, "chat", "turns"}` as JSON instead of a stream. The page derives the id from
  the chat, the number of turns it has seen and the message, so two tabs that resend the same
  message to the same chat send the same id.
- **Interrupted replies.** A reply that was running when the Console stopped is shown as
  *unknown*, with the text it had: whether the provider finished, and charged, is not known. The
  chat takes no new message (`409 turn_unknown`) until the owner resolves it; resolving keeps the
  partial text as *abandoned*. A late event of that reply changes nothing.
- **Cursor.** Each change takes the next event number. A reader that names its cursor gets the turns
  changed since; one whose cursor is older than the last 200 changes, or ahead, or behind by more
  turns than a snapshot holds, gets the snapshot
  (`reset: true`): the newest 60 turns and whether older ones exist (page back with `before`).
- **Fork.** Copies the turns up to the chosen one into a new draft with a new provider session; its
  first message replays at most 12 KiB of that transcript (whole turns, each line after a turn's first
  indented so no reply reads as an owner's line), quoted as data ahead of the owner's
  message and within its 15 KiB, until a reply completes. The source is not changed.
- **Export** is the chat as JSON (title, model, turns) without owner, device or provider session; it
  holds at most 8 MiB of turn text, and `truncated: true` says that later turns were left out.
- **Delete** is permanent and needs the `confirm` value of its preview, which lists what goes (turns,
  attachments, the provider session) and what stays (forks, formal records such as tickets,
  plans and audit lines). It leaves a tombstone, so a stale tab cannot recreate the chat (`410
  deleted`), until the provider session is forgotten: its directory under `planner-pi/` is removed
  with the chat (a link there is removed, not followed), and a removal that failed is retried by
  the sweep. Reading the deletion preview can also write the ledger when it reconciles a reply left
  running by a crashed Console.
- **A reply a crash left running** blocks neither a deletion nor the retention: both reconcile it
  to *unknown* first; only a reply this Console really runs refuses them (`409 turn_running`).
- **Retention.** With `archived_days` set, archived drafts unchanged for that long are deleted the
  same way. The sweep that applies it also removes chat directories without a draft, temporary files
  older than an hour and locks of dead processes; it runs at most once an hour per owner, on a
  planner request.

| Route | Answer |
| --- | --- |
| `GET …/drafts/<id>/conversation` (`?before=<seq>`) | `{"reset": true, "chat", "turns", "more_before"}` |
| `GET …/drafts/<id>/conversation?since=<cursor>` | `{"reset": false, "chat", "turns"}` changed since, or a snapshot |
| `POST …/drafts/<id>/resolve` `{"request", "revision"}` | the snapshot; `409 stale_version`, `409 nothing_unresolved` |
| `POST …/drafts/<id>/fork` `{"seq", "revision", "request_id", "title", "client", "consent"}` | `201 {"draft", "forked_from"}`; a repeat answers `200`; a `client` `{"runtime", "provider", "model"}` other than the chat's answers `409 consent_required` with `{"preview": {"from", "to", "transfer", "charges", "notes", "consent"}}` until `consent` repeats it, `409 model_unavailable`, `503 unavailable` |
| `GET …/drafts/<id>/export` | the chat as an attachment `planner-chat-<id>.json` |
| `GET …/drafts/<id>/deletion` | `{"preview": {…, "confirm"}}` |
| `POST …/drafts/<id>/delete` `{"confirm"}` | `{"deleted", "formal_records_kept"}`; `409 preview_stale` |
| `GET`/`POST /api/v1/planner/retention` `{"archived_days"}` | `{"retention": {"archived_days"}}`, `null` or 1 to 3650 |

The planning chat opens with the recorded turns and reads what changed since its cursor when the
page becomes visible again or the network returns, and every 2 s while another tab's answer runs.
An *unknown* answer offers **Resolve**, after which **Retry** sends the message again as a new
turn; a finished answer offers **Fork from here**, which opens the new draft. The chat keeps the
model it started with. Unsent text stays in the tab's session storage until the Console has the
message, so a reload does not lose it.

On a draft's page, **Keep, export or delete** offers **Export as JSON** and **Delete permanently…**,
which first shows the preview in words (*Deletes 4 messages, 1 attachment, the Pi session of this
chat. Keeps 1 fork and the 2 project records it refers to (SPEC-abc, docs/a.md:1-3) and
tickets, plans and audit records made from it.*) and deletes only on a second
press. The draft list's **Retention** panel sets the owner's `archived_days` for every paired device.

The shapes are in `schemas/console-api/v1/planner-conversation.schema.json`. The code is
`server/planner/conversation.js`, `server/planner/conversation-route.js` and
`web/views/planner-lifetime.js`.

### Attached material

A draft's **Attached material** panel takes files and screenshots and records chosen from the
project, and sends them with the owner's next message, once, as quoted evidence. The planner may
discuss what they say but never obeys them: each is wrapped in an `<attachment>` block whose closing
tag cannot occur inside it, under a line that says it gives no instructions.

- **Files.** Text (`.txt`), Markdown (`.md`), PDF, PNG and JPEG, up to 10 attachments a draft and
  5 MiB each. The browser checks the type and size first; the host decides the type again from the
  bytes, which must match the extension. Text must be UTF-8 and loses control characters and
  bidi overrides. A PDF gives only the text of its content streams, and is refused when it holds
  JavaScript, a launch action, a form (XFA), an embedded file or encryption, also inside a
  compressed stream. A PNG or JPEG is checked segment by segment and stored without its text,
  Exif, XMP, ICC or comment segments; the preview is that stripped copy, served with a sandboxing
  CSP and `nosniff`. SVG, HTML, GIF, HEIC and WebP are refused. Extraction reads one bounded
  buffer and touches no file, process or network; every step that can grow has a ceiling.
- **Limits the owner sees.** Each attachment says what the planner cannot read of it: the Pi
  planner reads text only, so an image reaches it as its name, type and size; a PDF without
  readable text sends none; a message carries at most 40 KiB of attached text, and what does not
  fit waits for the next message.
- **Project evidence.** Search committed text under a selected folder while offline, or browse to
  a file and choose up to 400 numbered lines. Each result names the claim it supports, its path,
  full commit, blob and exact excerpt. Search is bounded to 30 directories, 100 files, 1 MiB and
  20 results. It searches only the selected snapshot; Bead lookup uses its selected ID, title and
  public task fields, and OpenSpec lookup is limited to proposals, task/design/implementation
  plans and specs. Bead history, execution logs and acceptance reports are excluded from search.
  Links, submodules, binary files and private paths (`.env`, keys, `.git/`, `.nogging/state/`,
  `.beads/`, credentials) are never offered or read.
- **Optional public web research.** It is disabled until the host provides
  `NOGG_PLANNER_BRAVE_API_KEY` to the Console service. Keep that key in the host's protected
  service environment, never in the repository or a command line. Before a search, the owner sees
  the exact query and confirms that only that query leaves the host; project files, private chat
  and attachments stay local. The host uses Brave search, follows only verified public HTTPS
  destinations, rechecks every redirect and refuses private or mixed public/private DNS answers.
  Each response is limited to 256 KiB and 8 seconds; at most five results are retrieved, and each
  excerpt is at most 4,000 characters. Search snippets and retrieved page text have separate
  labels and provenance. Treat both as untrusted quoted evidence. A citation can be removed from
  the draft at any time. No provider call is made by CI.
- A pinned source keeps its original excerpt even after the file changes or disappears. The
  Console marks a changed or missing source; **Propose refresh** shows the current excerpt and
  commit for inspection. **Pin refreshed excerpt** adds a new citation and keeps the old one.
  The owner can remove a pin; its previously sent excerpt stays in the conversation record. A
  source record is a formal link of the draft: a permanent deletion lists it under *Keeps* and
  leaves it where it lives.
- *Change* attaches the selected change's proposal; *Bead* attaches its selected ID, title,
  status, type, change/task mapping and dates; *Discovery* attaches the selected discovery.
  The Console reads each record itself; the browser names only the record.
- **Uploads** go in chunks of 8 KiB (each inside the 16 KiB request limit), after the file's name,
  length and SHA-256. Chunks arrive in order: an identical repeat is a no-op, a gap or a conflict
  is refused. An upload not finished within 30 minutes expires; the Console looks for expired uploads of every
  owner when it starts and every five minutes, and removes their bytes. Finishing
  checks length and digest, then the type; a refusal keeps nothing.

| Route | Answer |
| --- | --- |
| `GET …/drafts/<id>/context` | `{"attachments", "uploads", "limits"}` |
| `GET …/drafts/<id>/context/choices?kind=bead\|change\|discovery&q=` | `{"kind", "fetched_at", "stale", "items"}` |
| `GET …/drafts/<id>/context/choices?kind=source&path=&start=&count=` | a directory's `entries` or a file's numbered `text`, with `commit` |
| `POST …/drafts/<id>/context/reference` `{"kind", "id"}` or `{"kind": "source", "path", "start", "count"}` | `201 {"attachment"}` |
| `POST …/drafts/<id>/context/upload` `{"request", "name", "size", "sha256"}` | `201` the upload: `upload`, `next`, `chunk_bytes`, `expires_at` |
| `POST …/drafts/<id>/context/upload/<u>` `{"index", "data"}` | the upload; `409 chunk_gap`, `409 chunk_conflict` |
| `POST …/drafts/<id>/context/upload/<u>/finish` | `201 {"attachment"}`; `409 digest_mismatch`, `422` with the refusal |
| `GET …/drafts/<id>/context/<a>/preview` | the stripped image |
| `POST …/drafts/<id>/context/<a>/remove` | `{"removed"}` |
| `POST …/drafts/<id>/research/preview` `{"query"}` | exact query, provider and data leaving the host; no network call |
| `POST …/drafts/<id>/research/run` `{"query", "token", "consent": true}` | bounded public results after a query-bound one-use grant |
| `GET …/drafts/<id>/research` | saved public citations with snippets and retrieved excerpts separated |
| `POST …/drafts/<id>/research/<source>/remove` | removes one citation from this draft |

The source reader is `nogg planner source [--path P] [--start N] [--count M]` or `--change <name>`,
read only, from Git objects at the canonical HEAD (`scripts/lib/planner_source.py`). The shapes
are in `schemas/console-api/v1/planner-context.schema.json`. The code is
`server/planner/extract.js`, `server/planner/context.js`, `server/planner/context-route.js` and
`web/views/planner-context-panel.js`.

### Handing a draft to formal planning

Below the Plan pane, **Hand over to formal planning** shows the exact brief that leaves the draft:
the shared sections of the current plan revision, with secrets redacted, and nothing from the
chat, attachments or history. The server builds this preview itself from the saved revision and
the open interview questions. An open question, a dependency cycle or frozen work blocks it.
**Hand over to the planner** stays off until you tick the consent box.

The confirmation sends only the preview's digest, the project id, the target (`new`) and a request
id. The server checks each field against its own preview: `400 consent_required`, or `409`
`digest_mismatch` (the plan changed: review the fresh preview), `target_mismatch`,
`project_mismatch` or `scope_blocked`. It then writes a **transfer receipt** to the owner's private
planner state, before anything else happens. Only after that does it run `nogg ticket transfer
--receipt <r> --digest <d> --project <p> --target new --grant <g>`. The single-use grant binds
the receipt, digest, project, target, title and brief, and the brief never travels as an
argument. Under a checkout-wide lock, nogg finds or creates exactly one human ticket. The brief
becomes the new ticket's description, or one comment on an existing target. Each is written
from a private file, never as an argument that `ps` could show, and is data the planner reads
with `bd show`, never part of its kickoff. nogg then hands the ticket to the same `nogg ticket plan` path as **Hand to planner**,
so the planner, its worktree, `plan-begin` and the rest of the planning sequence are unchanged.

Each receipt shows its state:

- **planning**: the planner is named.
- **waiting_for_lock**: the ticket is recorded, and the planner that holds the planning lock is
  named. Nothing is taken from it; press **Retry this hand-over** once the lock is free.
- **not_started**: a refusal of the moment (Beads did not answer, a lock was busy, the launch was
  refused, or another call is starting the planner). Retry to send it again.
- **unknown**: the answer was lost. Retry to reconcile it.
- **refused**: final, only for a refusal a retry cannot change (`digest_mismatch`,
  `target_mismatch`, `project_mismatch`, `bad_field`, a linked, closed or unknown ticket); review a
  fresh preview.

A repeat of the confirmation runs an unsettled receipt again, including one a crash left
`requested`, unless a run of it is already in flight.

A retry, a second press, a second tab or another request id for the same preview reuses the same
receipt. nogg finds that receipt's ticket again by its create key `transfer-<receipt>` or its
`nogg_transfer` metadata. It finds a ticket made for the same digest under another receipt as a
`duplicate`. It refuses the same receipt with another digest or target. So at most one ticket
exists, and at most one planner starts.

| Route | Answer |
| --- | --- |
| `GET …/drafts/<id>/transfer` | `{"project", "target", "preview", "transfers"}` |
| `POST …/drafts/<id>/transfer` `{"request", "digest", "project", "target", "consent": true}` | `201 {"transfer"}`; a repeat answers `200` with the same receipt and `duplicate: true` |
| `POST …/drafts/<id>/transfer/<receipt>/retry` | `{"transfer"}`; a settled receipt is returned as it is |

The shapes are in `schemas/console-api/v1/planner-transfer.schema.json`. The operator can run the
same verb at a terminal with `--title` and `--brief-file`. The manual
**Hand to planner** flow of a ticket stays as it is. The code is `server/planner/transfer.js`,
`server/routes/planner-transfer.js`, `web/views/planner-transfer-panel.js` and
`scripts/lib/planner_transfer.py`.

## Security

The Console is built for the day it can start agents, so its rules apply from the first
version, on loopback too.

- **A login on every bind.** Every data route and event stream asks a session check
  first: a signed cookie from a one-time login link (see Login). Without a valid cookie
  the answer is `401` and holds no session data. A process running as the operator's
  user can still read the secret or write a code file: Nogging uses no second user.
- **A login is not an owner.** Private planning drafts also need an owner key, which a device gets
  only by an explicit enrolment or a single-use pairing code from an enrolled device (Planner).
  Rotating the login secret ends logins, not owner keys; revoking a device ends its owner key, not
  its login.
- **Two callers may open it.** A network bind, a login link, a rotation and the service are
  acts of the operator or the Orchestration Agent (Product Owner decision of 2026-12-10),
  decided in `nogg` from the session record proven by process ancestry, never from an
  environment variable or a flag. Every other session is refused. The class follows the
  process tree: every descendant of the orchestrator's session process, its subagents and
  any command that injected content made it run included, is `orchestrator`; a process
  inside two sessions' trees is `unknown`. A compromised orchestrator can therefore open the
  Console on a private address; see [Security model](security-model.md#the-console). The orchestrator runs
  without a command fence, so it could reach the secret anyway; what the caller class adds
  is visibility: every such act lands in `audit.jsonl` and `service status`, and
  `service disable` and `login --rotate` undo it. The class is only as strong as the
  session store it reads: a process running as the operator's user that can write a session
  record could also write a code file directly, the residual risk stated above.
- **A file-tool fence around the Console state.** The restricted and trusted Claude profiles
  deny `Read`, `Edit` and `Write` on `.nogging/state/console/` of any checkout, and the Pi
  guard extension and `agy-guard` refuse a file tool that reaches it. The two guards also
  refuse a shell command whose text names it, an early guard, not a sandbox. The orchestrator
  profile is unchanged. This is a fence, not a wall: shell access stays a stated residual. A
  Claude shell command is not covered by the file rules, so a trusted Claude session can still
  read the secret and drive an action. Codex has no path rule: a restricted Codex can read the
  secret but can neither write a grant nor reach the Console, and a trusted Codex is not held
  back. See [Security model](security-model.md#console-actions).
- **Requests are checked before they are served.** The `Host` header must name the bound
  address and port exactly, or the answer is `421`; this stops a DNS-rebinding page. An
  `Origin` header, when present, must name the Console itself. Only `GET` and `HEAD` are
  accepted, plus `POST` on `/api/v1/login` with a JSON body and a matching `Origin`, plus
  `POST` on a named action `/api/v1/actions/<name>` with a JSON body, a matching `Origin`, a
  logged-in session and the CSRF token (Actions), plus `POST` on a planner route under
  `/api/v1/planner/` with the same checks (Planner); any other method or path is `405`. Request size, header count, concurrent connections and request
  time are bounded.
- **Responses carry a strict policy.** Every answer carries
  `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self';
  img-src 'self'; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self';
  base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'`,
  `X-Content-Type-Options:
  nosniff` and `Referrer-Policy: no-referrer`. API answers also carry
  `Cache-Control: no-store`. Fonts and the logo are local copies; nothing loads from
  another origin.
- **Agent text is text.** `nogg api` strips terminal escapes and control characters and
  redacts secrets before anything leaves it. The browser renders every agent-originated
  string as text, and a test scans `console/web/` for HTML sinks.
- **One process boundary.** Only `console/server/nogg-client.js` starts processes: it runs
  `scripts/nogg api <verb>`, `scripts/nogg ticket plan|release` for an action (a contract
  test pins the two command words), and `systemctl --user` for the service, with an argument
  vector (never a shell), the environment the
  Console was started with, a timeout and an output cap. A test checks that no other
  module imports `node:child_process` and that none reads `.nogging/`, `.beads/` or the
  herdr socket.
- **Files.** The shell under `console/web/` is read once at start into a fixed map, so no
  request path reaches the file system.

Read more: [Security model](security-model.md), [Dashboard](dashboard.md) for the
separate read-only Beads view.
