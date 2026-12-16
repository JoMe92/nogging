## ADDED Requirements

### Requirement: The composer follows the single-use dictation grant

When a dictation is recognized, or refused because its grant is spent,
the chat composer SHALL drop its grant and SHALL offer the step-up for a
new one instead of the dictation control, keeping the draft. A failed
recognition that did not spend the grant SHALL keep the dictation
control.

#### Scenario: A second utterance in one message

- **WHEN** the owner dictates one utterance and it is recognized
- **THEN** the draft holds the recognized text
- **AND** the composer offers "Dictate with a code…" and no dictation control

#### Scenario: The server refuses a spent grant

- **WHEN** a dictation is answered with `step_up_required`
- **THEN** the draft is unchanged
- **AND** the composer offers "Dictate with a code…"

#### Scenario: Nothing was recognized

- **WHEN** a dictation is answered with `nothing_recognized`
- **THEN** the draft is unchanged and the dictation control is still offered
