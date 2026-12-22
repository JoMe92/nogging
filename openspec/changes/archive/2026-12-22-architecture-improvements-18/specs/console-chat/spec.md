## ADDED Requirements

### Requirement: Dictation and consent requests are limited per login session

The Console SHALL count each dictation and each cloud consent request that
passed the login, CSRF, Origin and device checks, whatever its outcome, and
SHALL refuse one with `429 too_many_dictations` and a `Retry-After` header
once the same login session made 10 of that kind, or the Console 30, in the
last 60 seconds. A refused request SHALL run no recognizer and issue no
consent. The status read SHALL stay unlimited.

#### Scenario: A session dictates faster than the limit

- **WHEN** one login session posts an eleventh dictation within 60 seconds
- **THEN** the Console answers `429 too_many_dictations` with a `Retry-After` header
- **AND** no recognizer runs for it

#### Scenario: The window passes

- **WHEN** 60 seconds have passed since the session's oldest counted dictation
- **THEN** its next dictation is recognized as before

#### Scenario: Another session is not affected

- **WHEN** one session has reached its limit and another session of an enrolled device dictates
- **THEN** the other session's dictation is recognized as long as the Console total stays below 30

#### Scenario: Consents are limited too

- **WHEN** one session asks for an eleventh cloud consent within 60 seconds
- **THEN** the Console answers `429 too_many_dictations` and issues no consent

#### Scenario: A request refused earlier does not count

- **WHEN** a dictation request lacks the CSRF token or comes from a foreign origin
- **THEN** it is refused as before and the session's count does not change

### Requirement: The composer names a dictation limit

The chat composer SHALL show a `too_many_dictations` refusal as one short
line that says to wait and SHALL leave the draft unchanged.

#### Scenario: The owner hits the limit

- **WHEN** a dictation is refused with `too_many_dictations`
- **THEN** the composer shows the wait line in place of the generic recognition failure
- **AND** the draft is unchanged

### Requirement: The Console has no step-up endpoint

The Console SHALL NOT offer a step-up grant: no route SHALL redeem a
terminal login code except the login itself, and no route SHALL answer
`step_up_required`. A POST to `/api/v1/planner/chat-send/step-up` SHALL be
treated as a send to a target of that name and refused before anything
reaches `nogg`, leaving any login code it carried unredeemed. The chat view
SHALL have no step-up state or text, and the documentation SHALL say that
no Console act asks for a step-up.

#### Scenario: A code posted to the old step-up path

- **WHEN** an enrolled, logged-in browser posts `{"code": "<a fresh login code>"}` to `/api/v1/planner/chat-send/step-up`
- **THEN** the request is refused with a 4xx answer and `nogg` is not called
- **AND** the same code still logs a browser in afterwards

#### Scenario: Send and dictation are unchanged

- **WHEN** an enrolled, logged-in owner sends a message or dictates
- **THEN** it works as before with no step-up asked for

### Requirement: A busy first chat read waits on the view's timer

When the first read of a conversation is answered `busy`, the chat view
SHALL wait for the answer's `Retry-After` (at most 10 seconds) on the same
timer its other automatic retries use, SHALL read once more afterwards, and
SHALL cancel the wait when the reader leaves the conversation, reading
nothing more.

#### Scenario: The reader leaves during the busy wait

- **WHEN** the first read answers `busy` and the reader leaves before the wait ends
- **THEN** no further read of that conversation is made

#### Scenario: The wait ends

- **WHEN** the first read answers `busy` and the wait ends with the reader still there
- **THEN** the view reads the conversation once more and shows it
