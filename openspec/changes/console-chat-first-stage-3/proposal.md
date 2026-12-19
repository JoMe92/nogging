# Console chat first, stage 3: "Arbeit im Blick, Gespräche überall"

## Why

Stages 1 and 2 (`console-chat-first-stage-1`, `console-chat-first-stage-2`) cut the Console to four
destinations and made questions, reviews and new work answerable where they appear. Following work
and talking to agents still takes hunting:

- Work is spread over the Board's status columns, the separate Ideen list, and the In development,
  Next and Results sections on Wartet. Nothing says which stage a piece of work is in.
- The Agents page mixes sessions with the capabilities matrix and has no simple state words.
- In a conversation, what runs now and the conversation selector both hide behind ⋯. The selector is
  a plain list without roles.
- The composer does not say who receives a message. A message to an ended Lead is refused only after
  the send.
- The ticket page stacks about twelve sections. Talking to the agent that works a ticket has no
  link.
- A planner draft shows Chat, Plan and Quellen as three equal tabs, with about forty controls.
- On a wide screen the Console keeps its phone layout.

The approved concept "Chat first, work at a glance" (Product Owner, 2026-12-18) plans Stage 3,
slices 12 to 20, for this.

## What changes

- **Work stages** (slice 12). One pure client module maps tickets, execution tasks and private
  drafts to Idee, Geplant, Läuft, Prüfen and Fertig, and sessions to four state words: arbeitet,
  braucht dich, Fehler and fertig.
- **Arbeit › Aufgaben** (slice 13). `#/board` becomes one stage list.
  - Rows that wait on the owner are pinned under "Braucht dich".
  - The filters sit behind one Filter chip, and `#/board?status=` sets it.
  - Status columns appear only from 1024 px.
  - Reorder and the other card controls move under the row's ⋯ and send byte-identical requests.
  - Drafts show as Idee. The segment row becomes Aufgaben · Agenten, and `#/planner` keeps its
    address.
  - Wartet's In development, Next and Results sections move here.
- **Arbeit › Agenten** (slice 14). One row per session with state word, last event and age, and no
  control. The capabilities matrix moves to Mehr › Einstellungen › Fähigkeiten.
- **The agent strip** (slice 15). It sits above every composer and opens the agent sheet.
- **The title switcher** (slice 16, [security]). The title opens a sheet grouped by role. The
  composer names its target beside ➤. A not-running target sends nothing and offers an explicit
  "Stattdessen den Orchestrator fragen", which only prefills.
- **The segmented ticket page** (slices 17 and 18, [security]).
  - The page gets the segments Überblick, Plan, Änderungen, Nachweise and Details ▸.
  - Every action keeps its request bytes and its confirmation, which names what it starts.
  - "Mit dem Agenten sprechen ›" appears for a running session with a matching Bead. The session read
    already carries `bead_id`, so no server change is needed.
- **Chat-first planner draft** (slice 19). Chat by default, Plan and Quellen as sheets, interview
  chips in the chat, lifetime under ⋯. No control is lost.
- **Desktop widening** (slice 20).
  - From 1024 px the conversation gets a right panel of Wartet and agent rows (links only), and the
    changes reader puts its file list beside the diff.
  - From 1440 px the ticket shows Plan beside Überblick.
  - Motion is reduced where asked.

Every old `#/…` address keeps resolving, and `#/` and `#/chat` keep opening the orchestrator
conversation with its composer after every task. The change adds no server route, no start, wake,
loop or dispatch control and no merge action.

## Impact

- Specs:
  - `console-mobile-experience`: the navigation requirement is MODIFIED for the two-entry segment
    row. ADDED requirements for work stages, Aufgaben, Agenten and desktop widening.
  - `console-observability`: the Wartet requirement is MODIFIED, because its three work sections
    move.
  - `console-chat`: ADDED requirements for the agent strip, the switcher, the named target and the
    not-running fallback.
  - `console-tickets`: ADDED requirements for the segmented page, unchanged actions and the agent
    link.
  - `planner-dialogue`: an ADDED requirement for the chat-first draft.
- Code, all client side under `console/web/`:
  - a new module `work-stage.js` and a new `agent-sheet.js`;
  - changed modules `views/board.js`, `views/cockpit.js`, `views/agents.js`, `views/settings.js`,
    `views/chat.js`, `chat-switcher.js`, `chat-reply.js`, `running-strip.js`, `views/ticket.js`,
    `views/planner.js` and its pane modules, `router.js`, `shell.js`, `messages.js` and the view CSS.
- Docs: `docs/console.md`, and `docs/security-model.md` (the not-running fallback).
- Archive order: after `console-chat-first-stage-1` and `console-chat-first-stage-2` (design.md,
  *Archive order*).
