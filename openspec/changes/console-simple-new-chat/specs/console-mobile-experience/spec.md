## ADDED Requirements

### Requirement: One "+" opens one new-chat sheet with one Senden

A "+" control SHALL sit in the shell header and in the chat header and open one sheet titled "Neuer
Chat": the text field focused, dictation where offered, one chip that names the default target and
expands in place to the agent and tier choices, and one Senden. The sheet SHALL require no choice before
Senden, have no outcome list and no Weiter, and add no wake, loop or dispatch control.

#### Scenario: The "+" in a full-screen conversation

- **WHEN** a phone shows a conversation full screen
- **THEN** the chat header offers the "+" and it opens the same sheet

#### Scenario: Nothing acts before Senden

- **WHEN** the owner types a text, or opens the target chip and changes the agent, without tapping Senden
- **THEN** no request is made

#### Scenario: Typing and one tap

- **WHEN** the owner opens the sheet, types a text and taps Senden once
- **THEN** exactly one start request is made, with no further dialog or choice in between

### Requirement: Senden starts one Planner session and writes nothing else

Senden SHALL post one audited `session.start` whose text is the first message of one Planner session,
never started with `--full-access`. The tap SHALL be the owner's confirmation: the request SHALL carry
`confirmed: true`, the form token and one idempotency key that stays the same while agent, tier and text
are unchanged, with no browser confirmation. The sheet SHALL create no draft, post no `ticket.create`
and prefill no composer.

#### Scenario: A double tap starts one chat

- **WHEN** the owner taps Senden twice quickly
- **THEN** both posts carry the same idempotency key and one session starts

#### Scenario: The cap is reached

- **WHEN** two Console-started sessions are live and `console.max_chat_sessions` is 2
- **THEN** the start is refused with a reason, the text stays and nothing is launched

#### Scenario: A device that is not enrolled

- **WHEN** the sheet is opened on a device that is not enrolled
- **THEN** Senden is disabled and a link to Geräte says why

### Requirement: The default target is the host's first ready planning runtime

The default agent SHALL be the first entry of the host's planning routing whose runtime the capabilities
read shows ready, and the default tier SHALL be standard when that entry allows it, otherwise the
entry's first listed tier. The sheet SHALL offer an agent only when its capabilities read has no error
and the routing lists it for the planning role at the chosen tier, and the route SHALL refuse any other
agent before it issues a grant.

#### Scenario: The default target

- **WHEN** the routing lists Codex then Claude for planning, both are ready, and the owner opens the sheet
- **THEN** the chip names Codex and Standard and the owner can send without opening it

#### Scenario: The tier the first entry does not allow

- **WHEN** the first ready routed entry lists only the complex tier
- **THEN** the default tier is complex

#### Scenario: A runtime the host does not list for planning

- **WHEN** the routing file lists only Claude for the planning role and the capabilities read shows
  Codex and Pi ready
- **THEN** the sheet offers Claude only
- **AND** a hand-posted `session.start` for Codex is refused with `agent_not_listed` and no grant is
  issued

#### Scenario: No planning routing at all

- **WHEN** the routing file is absent, invalid or lists no planning entry, or no listed runtime is ready
- **THEN** the sheet has no default, Senden is disabled, and it says that no runtime is released for
  planning on the host

### Requirement: A new chat's start is reported in the owner's words

The sheet SHALL close when Senden is tapped and the start SHALL continue without it. Every refusal SHALL
be shown, in the starting conversation, as a German sentence chosen by the refusal's code, never the
server's own text, with a generic sentence for an unknown code. A start whose first message was not
delivered SHALL say so, link the new conversation and keep the text, and nothing SHALL be sent again.

#### Scenario: A refusal

- **WHEN** the start is refused with the code `agent_not_ready` or `cap_reached`
- **THEN** the starting conversation shows the German sentence for that code and no server text
- **AND** the text is back in its field with Senden

#### Scenario: The first message was not delivered

- **WHEN** the session started and the result says its first message failed
- **THEN** the conversation says that the session runs and the text was not delivered
- **AND** it keeps the text, and nothing is sent again

### Requirement: A ticket can still be made from the new-chat text

The "+" sheet SHALL offer one quiet link, "Stattdessen als Ticket", that opens the Board's New ticket
form with the text as title and description. The link SHALL post nothing itself.

#### Scenario: Handing the text to a ticket

- **WHEN** the owner types a text and taps "Stattdessen als Ticket"
- **THEN** the Board's New ticket form opens with the title and description filled in and no request
  was made

### Requirement: The Planer page's New chat is not called "Neuer Chat"

The private planner draft list's create button SHALL carry a name that differs from the "+" sheet's
"Neuer Chat", so that the two never share a label.

#### Scenario: Two places that start something

- **WHEN** the owner views the Planer page
- **THEN** its create button does not read "Neuer Chat"

### Requirement: Answering a worker question is one tap or one send

On the Wartet question card, an option SHALL be a button labelled with the exact text it sends, and one
tap SHALL send it. The free-text field SHALL be shown without a reveal step and send with one Senden. No
native confirmation SHALL be asked. The request SHALL still carry the observation and instance that make
a stale answer refuse, and one idempotency key per answer.

#### Scenario: Choosing an option

- **WHEN** the owner taps an option on a current question card
- **THEN** one answer with that exact text is sent and no dialog opens

#### Scenario: A stale answer

- **WHEN** the question was already answered elsewhere
- **THEN** the server refuses and the card says so in the existing words

### Requirement: A Wartet row defers with one control

A Wartet row SHALL offer one "Später" that defers it for one day, and "Erledigt für mich". The row title
SHALL open its details. The row SHALL carry no duration select and no separate Details control.

#### Scenario: Deferring

- **WHEN** the owner taps Später
- **THEN** the row is deferred for one day without a further choice and returns when due or when its
  source revision changes

### Requirement: Giving a review back takes one step after the note

On the review card, "Zurückgeben" SHALL show its note field inline with one button; the note SHALL stay
required and no native confirmation SHALL follow. Accepting SHALL keep its one confirmation, which says
that it signs nothing.

#### Scenario: Returning a result

- **WHEN** the owner writes a note and taps the button
- **THEN** one `ticket.reject` is posted with the note and no dialog opens

#### Scenario: Accepting

- **WHEN** the owner taps Annehmen
- **THEN** the existing confirmation is still asked before `ticket.accept` is posted

### Requirement: Dropping a Board card is one deliberate step

Drop on a Board card SHALL be one inline step: a required reason field and one button. No prompt and no
native confirmation SHALL be asked, and the reason SHALL still be written with the move to closed.

#### Scenario: Dropping with a reason

- **WHEN** the owner writes a reason and taps the button
- **THEN** one `ticket.move` to closed with the reason is posted and no dialog opens

#### Scenario: No reason

- **WHEN** the reason field is empty
- **THEN** the button is disabled and nothing is posted

### Requirement: Rejecting a ticket asks no destination

The ticket's reject form SHALL hold the note and one button and SHALL offer no destination choice. After
the reject, the page SHALL offer "Zurück an den Planer" and "Zurück an die Leads", each with its own
confirmation, because each starts agents.

#### Scenario: A rejected ticket

- **WHEN** the owner rejects a ticket with a note
- **THEN** the reject is posted first and the next-step buttons offer the two send-backs

### Requirement: Mehr is one flat list

The Mehr page SHALL list its destinations in one flat list without a group title for a group of one
link, SHALL show the five-step guide behind a "Hilfe" row rather than always, and SHALL show the theme
switch as a visible row. Every destination Mehr links today SHALL stay linked.

#### Scenario: Opening Mehr

- **WHEN** the owner opens Mehr
- **THEN** every earlier destination is one tap away, the guide is not open, and the theme row is visible

### Requirement: A live page has no manual Refresh

Agenten, Sitzung and Einstellungen SHALL show no Refresh button beside a live or polled read. A failed
read SHALL keep its retry control. Pause on the session page SHALL stay.

#### Scenario: A failed read

- **WHEN** the agents read fails
- **THEN** the page says so and offers "Erneut versuchen"

## REMOVED Requirements

### Requirement: One "+" sheet captures new work

**Reason**: The sheet is no longer a capture inbox with an outcome list and a Weiter; it is one new-chat sheet with one Senden.
**Migration**: "One "+" opens one new-chat sheet with one Senden".

### Requirement: The "+" sheet uses only existing writes

**Reason**: Idee merken, Mit Planer ausarbeiten, Nur fragen and the inline ticket outcome are gone; the start loses its separate confirmation.
**Migration**: "Senden starts one Planner session and writes nothing else".

### Requirement: The "+" sheet creates one ticket per unchanged form

**Reason**: The sheet no longer creates tickets or private drafts.
**Migration**: A quiet "Stattdessen als Ticket" link hands the text to the Board's New ticket form, which keeps the one-idempotency-key rule of `ticket.create`; the not-enrolled rule moves to "Senden starts one Planner session and writes nothing else".

### Requirement: The "+" sheet reports a start in the owner's words

**Reason**: The start no longer runs inside the sheet, which closes on Senden.
**Migration**: "A new chat's start is reported in the owner's words".
