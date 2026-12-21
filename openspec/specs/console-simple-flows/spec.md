# console-simple-flows Specification

## Purpose
TBD - created by archiving change console-simplify-stage-2. Update Purpose after archive.

## Requirements

### Requirement: Rejecting a ticket on its page asks no native confirmation

The ticket page's reject SHALL hold the required note and one button and post `ticket.reject` at once,
with no browser dialog. "Zurück an den Planer" and "Zurück an die Leads" SHALL keep their own
confirmation because they start agents, and acceptance SHALL keep its one confirmation.

#### Scenario: A reject with a note

- **WHEN** the owner writes a note on a ticket in review and taps the reject button once
- **THEN** one `ticket.reject` is posted with the note and one idempotency key, and no confirm call is made

#### Scenario: A send-back still asks

- **WHEN** the owner taps "Zurück an die Leads" after a reject
- **THEN** the confirmation naming the cost is asked and nothing starts before it is accepted

### Requirement: The release section offers one action

The release section of the ticket page SHALL offer the release and no control that only sets a status
line. It SHALL keep the plan-commit pin, the scope and the cost lines.

#### Scenario: No fake choice

- **WHEN** a ticket is ready for release
- **THEN** the section has the release button and no "Im Rückstand behalten" button

### Requirement: A result's changes and a plan are one tap from where they are seen

A ticket in review SHALL show "Änderungen lesen" on its next-step card, and a Roadmap row SHALL show
"Plan lesen" among its facts without opening Details. The Roadmap SHALL show one control that reveals a
change in the Graph, not two.

#### Scenario: From the card to the diff

- **WHEN** a ticket in review has a Bead with a pull request and its card is open
- **THEN** one tap on "Änderungen lesen" opens that Bead's changes

#### Scenario: From the Roadmap to the plan

- **WHEN** the owner opens the Roadmap
- **THEN** each row with a plan shows "Plan lesen" without a disclosure

### Requirement: The ticket page keeps itself current without repainting typed input

The ticket page SHALL poll its read like the Board and SHALL show no Aktualisieren button. While a note or
scope field has a value or the focus, or an action runs, it SHALL NOT repaint, so typed input and ticked
scope survive. A failed read SHALL offer "Erneut versuchen".

#### Scenario: A note survives a poll

- **WHEN** the owner has typed a reject note and the poll returns new facts
- **THEN** the note and the ticked scope are unchanged

#### Scenario: The ticket changes by itself

- **WHEN** the ticket moves to review while the page is open and nothing is typed
- **THEN** the page shows the review card without a tap

### Requirement: Outcomes and dialogs are in plain German

After accept, reject, send-back, release, plan, move and create, the Console SHALL show its own German
sentence chosen by the action and its state and SHALL NOT show the server's English sentence. A
confirmation SHALL name the facts it lists in plain German, without raw reason codes or command flags.

#### Scenario: After accepting

- **WHEN** an accept ends done
- **THEN** the status line is German and contains no English word from the server's message

#### Scenario: A dialog without jargon

- **WHEN** the accept or the release confirmation is shown
- **THEN** it contains no raw reason code such as "accepted" and no flag such as `--full-access`

### Requirement: A Wartet row has one way into its ticket and the note inline

A Wartet row SHALL link its ticket once, from its title, and "Zurückgeben" SHALL show its required note
with one button without a reveal step. Accept SHALL keep its confirmation.

#### Scenario: One link

- **WHEN** a review row is expanded
- **THEN** exactly one link leads to the ticket

#### Scenario: Return with a note

- **WHEN** the owner types a note on a review row and taps the button once
- **THEN** one `ticket.reject` is posted; an empty note disables the button

### Requirement: The Board shows the usual moves on the card and names types in German

A Board card SHALL show its two usual moves, Nach oben and Zurückstellen or Wieder öffnen, as buttons and
keep the rarer moves behind ⋯. A Board stage SHALL list all its rows. The new-ticket form SHALL name types
in German while posting the same type values.

#### Scenario: A usual move

- **WHEN** the owner opens the Board
- **THEN** a card's two usual moves are visible and one tap makes one `ticket.move`

#### Scenario: The type names

- **WHEN** the owner opens the new-ticket form
- **THEN** the type options are German and the posted value is unchanged

### Requirement: The chat landing and a failed first read give a way out

An empty chat landing SHALL offer "Neuer Chat", a failed list read SHALL offer "Erneut versuchen", and a
failed first read of a conversation SHALL show one notice. The landing SHALL replace its address so that
Back leaves the chat instead of returning to it.

#### Scenario: Nothing to open

- **WHEN** the landing has no conversation
- **THEN** it offers "Neuer Chat"

#### Scenario: Back from a conversation

- **WHEN** the owner opens Chat and then presses Back
- **THEN** the page before Chat is shown

### Requirement: A wide chat has no duplicate controls and reads and sends like a phone

At 768 px and wider the chat header SHALL NOT repeat the shell's "+" and back control. The newest message
SHALL be marked read when it has been seen at every width. Ctrl or Cmd plus Enter SHALL send where the
device has a hover pointer, and Enter SHALL stay a new line. "Ältere Nachrichten laden" SHALL show only
after a failed automatic load.

#### Scenario: A desktop reply

- **WHEN** the owner types a reply on a desktop and presses Ctrl+Enter
- **THEN** one send is made with the same body and key as the Senden button

#### Scenario: A phone Enter

- **WHEN** the owner presses Enter on a phone
- **THEN** a new line is added and nothing is sent

### Requirement: A recording is never silently lost

Tapping Senden while a recording runs SHALL stop it, recognise it and put the words in the field without
sending, and a recording SHALL stop itself at its limit. The cloud consent SHALL stay as it is.

#### Scenario: Senden during a recording

- **WHEN** the owner taps Senden while recording
- **THEN** the words appear in the field and nothing is posted

### Requirement: The planner draft page has one creator and no manual reload

The Ideen page SHALL offer one way to create a draft, its plan SHALL load when its sheet opens, the
interview language SHALL follow the Console's language, and model, effort and size words SHALL be German.
Retention SHALL keep its explicit Save.

#### Scenario: One creator

- **WHEN** the owner opens the Ideen page
- **THEN** one control creates a draft

### Requirement: The Sitzung page points to the chat instead of a second steer path

For a session with a conversation, the Sitzung page SHALL offer "Im Chat antworten" in place of its steer
field and its confirmation. A session without a conversation SHALL keep the steer field with its
confirmation. Stop SHALL keep its confirmation, and "Planer-Entwurf anlegen" SHALL ask no English dialog.

#### Scenario: A Lead with a conversation

- **WHEN** the owner opens the Sitzung page of a Lead that has a chat
- **THEN** the page offers "Im Chat antworten" and no steer field

#### Scenario: A session without a conversation

- **WHEN** the session has no conversation
- **THEN** the steer field and its confirmation are unchanged

### Requirement: A settings request asks confirmation only when a Lead starts

A settings request SHALL post without a native dialog unless "Lead jetzt starten" is ticked, in which case
the confirmation naming the cost SHALL be asked. The label SHALL be German.

#### Scenario: A request without a Lead

- **WHEN** the owner submits a request with the Lead box unticked
- **THEN** one `ticket.settings` is posted and no confirm call is made

#### Scenario: A request that starts a Lead

- **WHEN** the owner submits with the Lead box ticked
- **THEN** the confirmation is asked and nothing is posted before it is accepted

### Requirement: An error state always offers the way out

A read refused for a missing or expired login SHALL show "Zur Anmeldung" with the host command in a
collapsed detail, and SHALL NOT say the Console retries when it does not. A German error SHALL NOT print a
`nogg` command outside that detail. A failed read SHALL offer "Erneut versuchen".

#### Scenario: The login expired on Wartet

- **WHEN** the Wartet read returns 401
- **THEN** the page shows "Zur Anmeldung" and no retry promise

### Requirement: A polled feed has no manual refresh

The Verbrauch tab SHALL show no manual refresh beside its polled feed and SHALL keep "Erneut versuchen"
after a failed read.

#### Scenario: Verbrauch

- **WHEN** the owner opens Verbrauch
- **THEN** no "Jetzt aktualisieren" control is shown

### Requirement: Enrolment has a way back, one wording and one-tap notifications

After an enrolment or a pairing, Geräte SHALL offer "Zurück" to the page the owner came from. Enrolling
SHALL be called "registrieren" and "Anmelden" SHALL mean only the login. With notifications off, one button
"Benachrichtigungen einschalten" SHALL subscribe to the owner's needs, and the choice of topics SHALL show
only once on. "Dieses Gerät" on Mehr SHALL be shown, not collapsed. The enrolment and pairing routes, their
codes and rate limits SHALL NOT change.

#### Scenario: Enrolled from a notice

- **WHEN** the owner opens Geräte from a chat's "nicht angemeldet" notice and enrols
- **THEN** a "Zurück" link leads to that chat

#### Scenario: Notifications on

- **WHEN** the owner taps "Benachrichtigungen einschalten" on an enrolled device
- **THEN** one subscribe request is made with the owner's needs topic

### Requirement: A new build loads itself when nothing can be lost

When a newer Console build is known, the tab is hidden and no draft, send or action is open, the page
SHALL reload itself. Otherwise the banner and its hold rule SHALL stay.

#### Scenario: Hidden and clean

- **WHEN** a new build is known and the tab goes to the background with nothing typed
- **THEN** the page reloads

#### Scenario: A draft is open

- **WHEN** a draft is open
- **THEN** the page does not reload by itself
