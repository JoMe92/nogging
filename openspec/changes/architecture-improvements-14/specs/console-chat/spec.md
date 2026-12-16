## ADDED Requirements

### Requirement: An unchanged chat read leaves the transcript in place

A chat read that brings no new message and changes no boundary, gap or
read state SHALL leave the shown transcript as it is, so a text selection,
the focused message and a control's feedback survive the poll. A retry of
a failed first read SHALL remove that read's error before it reads again,
and a read refused only because the Console is busy SHALL NOT be shown as
an unavailable conversation.

#### Scenario: A quiet poll while the owner selects text

- **WHEN** the owner has selected text in a message and the next poll answers with no new message
- **THEN** the message elements are the same, the selection is kept and the focused message keeps the focus

#### Scenario: A new message still arrives

- **WHEN** a poll answers with a new message
- **THEN** the transcript shows it and follows the existing scroll and unread rules

#### Scenario: Retry after a failed first read

- **WHEN** the first read of a conversation fails and the owner taps Retry and the read succeeds
- **THEN** the page shows the transcript and no error card

#### Scenario: A busy Console during a poll

- **WHEN** a poll is answered 429 with the code `busy`
- **THEN** no unavailable notice appears and the next poll reads again

### Requirement: A send that never left the phone says so

The Reply flow SHALL report a message as possibly delivered only after
its send request was made. When the step before it, the form token, fails
or is refused, the flow SHALL say that nothing was sent and SHALL keep the
draft in the composer; a refused login SHALL show the login notice. The
composer SHALL appear without waiting for the dictation status.

#### Scenario: The phone is offline when Send now is tapped

- **WHEN** the token request fails before any send request was made
- **THEN** the result says that nothing was sent
- **AND** the composer still holds the draft and no unverified result is shown

#### Scenario: The login ended

- **WHEN** the token request is answered 401
- **THEN** the flow shows the login notice and keeps the draft

#### Scenario: A slow dictation status

- **WHEN** the owner taps Reply and the dictation status has not been answered
- **THEN** the composer with its text field is shown at once and the dictation control appears when the status arrives

### Requirement: The Chat landing names the conversations it can open

When the root Chat route finds no readable Orchestration Agent
conversation, it SHALL say that no Orchestration Agent conversation is
recorded and SHALL list the other recorded conversations of the session
list as links to their named chat routes. Building the list SHALL read no
transcript, start no session and change no route by itself.

#### Scenario: Only a Lead conversation is recorded

- **WHEN** the root route opens, no orchestrator conversation can be read and the session list names one Lead session
- **THEN** the page says that no Orchestration Agent conversation is recorded
- **AND** it shows one link to that Lead's chat route and stays on the root route
- **AND** no transcript of the Lead was read

#### Scenario: Nothing is recorded

- **WHEN** the root route opens and the session list names no conversation
- **THEN** the page shows today's empty state and starts no session
