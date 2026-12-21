# console-mobile-experience Specification

## Purpose
TBD - created by archiving change console-mobile-chat-first. Update Purpose after archive.

## Requirements

### Requirement: Phone navigation puts owner work first

On phone widths, the Console SHALL show Chat, Wartet auf dich, Arbeit, and Mehr
in that order. Chat is the root route; each route SHALL mark its parent
destination current. Arbeit opens Features and owns session and work detail
routes. Mehr contains Planner, Design, Settings, Devices and secondary views.
Device management is not shown on the Planner draft page. Existing server
routes and authentication SHALL remain unchanged.

#### Scenario: A phone owner follows the primary destinations

- **WHEN** an owner selects Chat, Wartet auf dich, Arbeit, or Mehr
- **THEN** the matching Console destination opens
- **AND** the selected destination is marked current for the route
- **AND** the page keeps all interactive targets at least 44 px high

#### Scenario: An owner opens a detail route

- **WHEN** an owner opens a chat, session, ticket, Planner draft or device page
- **THEN** Chat, Arbeit, or Mehr is marked current according to the route's parent destination
- **AND** existing deep links continue to open the same content

#### Scenario: Device management is opened from More

- **WHEN** an enrolled owner opens Devices from More
- **THEN** the existing device list, pairing and revocation behavior is shown
- **AND** its existing authentication and owner checks remain unchanged
- **AND** the Planner draft page contains no device-management panel

#### Scenario: A phone owner opens Chat or the waiting list

- **WHEN** an owner opens Chat or Wartet auf dich at 360 × 800 CSS pixels
- **THEN** the compact header leaves conversation content or the first waiting
  row visible above the fold
- **AND** helper explanations stay collapsed until requested
- **AND** the theme control is reachable from Mehr

### Requirement: Phone pages prioritize useful content

At 360 × 800 CSS pixels, primary phone pages SHALL use a compact header and
keep useful content above the fold. Secondary helper copy SHALL be collapsible
and the theme control SHALL be reachable from Mehr. Interactive targets SHALL
remain at least 44 px high.

#### Scenario: An owner opens the phone shell

- **WHEN** an owner opens Chat, Wartet auf dich, or session details at 360 ×
  800 CSS pixels
- **THEN** conversation content, the first waiting row, or session status is
  visible without first scrolling past a tall header or helper block
- **AND** collapsing helper copy does not hide a required action or status
- **AND** each control remains at least 44 px high

### Requirement: The waiting list shows only current Product Owner actions

Wartet auf dich SHALL show only current owner decisions, pull requests needing
review, and unresolved failures. It SHALL omit internal launch steps, resolved
work, and stale or superseded stopped-session signals. It SHALL collapse
repeated records to one row per Bead, use short role or purpose labels, and
keep dismissed rows hidden locally until the source record changes. Its count
SHALL equal visible rows; dismissal SHALL not write to a server or source.

#### Scenario: Repeated, stale and internal records are read

- **WHEN** the existing attention read contains repeated Beads, old stopped
  session signals, resolved items and internal restart steps
- **THEN** the waiting list shows one concise row per Bead only for current
  decisions, reviewable pull requests, or unresolved failures
- **AND** it shows no “restart needed in worktree” item or full session ID
- **AND** the count matches the rows shown
- **AND** the source records and signal production remain unchanged

#### Scenario: An owner dismisses a waiting row

- **WHEN** an owner dismisses a row and the page refreshes
- **THEN** that source record remains hidden in this browser until its source
  revision changes
- **AND** the waiting count updates without sending a write request

### Requirement: Session details omit an unavailable intervention panel

The session page SHALL omit its intervention panel when no supported action is
available. When an existing authorized action is available, the Console SHALL
retain the same owner verification, authentication, grant, audit, confirmation
and refusal behavior. It SHALL use a short session label on phone widths,
compact the header, and keep secondary explanatory copy collapsible so the
primary status and content fit above the fold at 360 × 800 CSS pixels.

#### Scenario: No session action is available

- **WHEN** the Console cannot offer an authorized session action
- **THEN** the intervention panel is absent
- **AND** no new route or control can send, steer, wake, stop or launch a
  session

#### Scenario: An existing authorized session action is available

- **WHEN** the Console can offer an existing action under its current grant
- **THEN** its current confirmation, audit and refusal behavior is unchanged
- **AND** it does not gain any new action or authority

#### Scenario: A phone owner opens session details

- **WHEN** session details open at 360 × 800 CSS pixels
- **THEN** the heading uses a short purpose label instead of the full session
  identifier
- **AND** status and useful content are reachable without scrolling past a
  tall header or uncollapsed explanation

### Requirement: Console interface text comes from one German-first message table

Every Console-owned label, heading, status, helper, empty state, error and
accessible name SHALL use one shared message table. German SHALL be the default
catalog and missing German entries SHALL fall back to their English value.
Runtime, Bead, transcript and other source-provided content SHALL remain data
and SHALL NOT be translated as interface copy.

#### Scenario: A German-speaking owner opens a primary Console route

- **WHEN** Chat, Wartet auf dich, Arbeit, or a detail route is rendered
- **THEN** its Console-owned labels and status wording come from the German
  message table
- **AND** source-provided conversation and work text remain unchanged

#### Scenario: A message is not yet translated

- **WHEN** the German table has no entry for a message key
- **THEN** the Console displays that key's English fallback
- **AND** it does not display a raw key or an empty label

#### Scenario: The owner reads session status wording

- **WHEN** a session is blocked or display updates are paused
- **THEN** the Console uses short plain German wording
- **AND** it uses “Blockiert” instead of a technical signal phrase
- **AND** pausing explains that only this page stops reading

### Requirement: One "+" sheet captures new work

A "+" control SHALL sit in the shell header and in the chat header. Both SHALL open one sheet with a
text field and the outcomes Idee merken, Ticket anlegen, Mit Planer ausarbeiten, Nur fragen
(Orchestrator or private Planer) and Neue Sitzung starten. Only the sheet's Weiter SHALL act. Neue
Sitzung starten SHALL be the sheet's only start control. The sheet SHALL add no wake, loop or
dispatch control.

#### Scenario: The "+" in a full-screen conversation

- **WHEN** a phone shows a conversation full screen
- **THEN** the chat header offers the "+" and it opens the same sheet

#### Scenario: Nothing acts before Weiter

- **WHEN** the owner types a text and picks an outcome without tapping Weiter
- **THEN** no request is made

### Requirement: The "+" sheet uses only existing writes

Idee merken SHALL create a private planner draft. Ticket anlegen SHALL post `ticket.create` inline,
with optional type and priority. Mit Planer ausarbeiten SHALL create a draft and open it with the
text unsent in its composer. Nur fragen SHALL only prefill the orchestrator's composer, or a new
private Pi planner draft's composer, with a research request, and SHALL send nothing. Neue Sitzung
starten SHALL, after one explicit confirmation that names agent and tier, post one audited
`session.start` action. That action SHALL start one Planner session through `nogg session launch
--role planning` with the chosen agent and `--tier`, on the planning role's normal profile and never
with `--full-access`, and SHALL send the text as its first message. It SHALL be refused while
`console.max_chat_sessions` Console-started sessions are live, and a repeated idempotency key SHALL
launch nothing more. The sheet SHALL offer an agent only when its capabilities read has no error and
the host's routing file lists it for the planning role at the chosen tier, and the route SHALL refuse
any other agent before it issues a grant.

#### Scenario: Nur fragen never sends

- **WHEN** the owner types a question, chooses Nur fragen › Orchestrator and taps Weiter
- **THEN** the orchestrator conversation opens with the composer's value set to the research
  request
- **AND** no chat-send request is made

#### Scenario: Mit Planer ausarbeiten

- **WHEN** the owner chooses Mit Planer ausarbeiten and taps Weiter
- **THEN** one draft is created and opened with the text unsent in its composer, and no turn is sent

#### Scenario: A Codex session next to the orchestrator

- **WHEN** the routing file lists Codex for the planning role, and the owner types a topic, chooses
  Neue Sitzung starten with Codex and standard, taps Weiter and confirms
- **THEN** one Planner session starts on Codex with `--tier standard` and no `--full-access`
- **AND** its conversation opens with the topic as the first message, and the switcher lists it
  under Planer

#### Scenario: A runtime the host does not list for planning

- **WHEN** the routing file lists only Claude for the planning role and the capabilities read shows
  Codex and Pi ready
- **THEN** the sheet offers Claude only
- **AND** a hand-posted `session.start` for Codex is refused with `agent_not_listed` and no grant is
  issued

#### Scenario: No planning routing at all

- **WHEN** the routing file is absent, invalid or lists no planning entry
- **THEN** the sheet offers no agent and says that no runtime is released for planning on the host

#### Scenario: The cap is reached

- **WHEN** two Console-started sessions are live and `console.max_chat_sessions` is 2
- **THEN** the start is refused with a reason and nothing is launched

### Requirement: The "+" sheet creates one ticket per unchanged form

`ticket.create` from the sheet SHALL keep one idempotency key while its fields are unchanged, so that
a repeated tap creates one ticket. The planner outcomes and Neue Sitzung starten SHALL be disabled on
a device that is not enrolled, with a link to Geräte.

#### Scenario: A double tap creates one ticket

- **WHEN** the owner chooses Ticket anlegen and taps Weiter twice quickly
- **THEN** both posts of `ticket.create` carry the same idempotency key and one ticket is created
- **AND** a notice links the new ticket and the page does not change

#### Scenario: A device that is not enrolled

- **WHEN** the sheet is opened on a device that is not enrolled
- **THEN** Idee merken, Mit Planer ausarbeiten, Nur fragen › Planer and Neue Sitzung starten are
  disabled with a link to Geräte, and Ticket anlegen stays available

### Requirement: A chosen option in a sheet or toggle looks chosen

Every Console sheet, picker and toggle that marks one option as the current or chosen one SHALL show
it with a fill and a border, not only a bold weight or a tint close to its surface, so a phone reader
can tell which option is chosen.

#### Scenario: The conversation switcher

- **WHEN** the switcher sheet opens on a phone
- **THEN** the current conversation's entry is visibly filled and bordered

#### Scenario: The map and list toggle

- **WHEN** the phone graph view shows the map
- **THEN** the map button is visibly filled and the list button is not

### Requirement: The "+" sheet reports a start in the owner's words

While Neue Sitzung starten runs, the sheet SHALL say that the start can take a minute. It SHALL show
every refusal as a German sentence chosen by the refusal's code, never the server's own text, with a
generic sentence for an unknown code. A start whose first message was not delivered SHALL keep the
sheet open, say so, link the new conversation and keep the text. The sheet SHALL open the new
conversation only if it is still open when the start ends. A disabled Weiter SHALL name what is
missing.

#### Scenario: A refusal

- **WHEN** the start is refused with the code `agent_not_ready` or `cap_reached`
- **THEN** the sheet shows the German sentence for that code and no server text

#### Scenario: The first message was not delivered

- **WHEN** the session started and the result says its first message failed
- **THEN** the sheet stays open with a line that the session runs and the text was not delivered
- **AND** it links the conversation and keeps the text, and nothing is sent again

#### Scenario: The sheet was closed meanwhile

- **WHEN** the owner closes the sheet while a start runs and the start then ends
- **THEN** the page does not change, and the session is listed in the conversation switcher
