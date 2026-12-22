# console-chat-voice-direct Specification

## Purpose
TBD - created by archiving change console-chat-voice-direct. Update Purpose after archive.

## Requirements

### Requirement: Enrolled owners dictate directly into a chat draft

A logged-in owner on an enrolled, non-revoked device SHALL dictate locally into the chat draft without a terminal code. The Console SHALL use chat send's unambiguous owner-cookie and enrolled-device identity check, session authentication, CSRF and same-origin checks. Existing recognition acceptance, bounds, single-flight, cleanup and privacy protections SHALL remain. Dictation SHALL NOT send a message or bypass send confirmation.

#### Scenario: Local dictation on an enrolled phone
- **WHEN** a logged-in enrolled owner taps the microphone and completes an utterance with an accepted local recognizer available
- **THEN** the recognized text is added to the draft without requesting a terminal code or link
- **AND** no message is sent without the existing in-app send confirmation

#### Scenario: Identity or request protection fails
- **WHEN** the session is missing or expired, the owner identity is absent, ambiguous or revoked, or CSRF or origin verification fails
- **THEN** dictation is refused before recognition and no audio is sent to any recognizer

#### Scenario: Recognition is unavailable or fails
- **WHEN** local recognition is unavailable or fails
- **THEN** the owner sees an actionable error, the existing draft is preserved, and no cloud fallback occurs automatically

### Requirement: Cloud speech recognition is explicit and off by default

Cloud speech recognition SHALL remain disabled by default and SHALL require the same session and enrolled-owner protections as local dictation plus explicit in-app consent for each utterance. Consent SHALL be bound to the session, device, origin and configured provider and consumed once before audio leaves the host. A terminal step-up SHALL NOT be required.

#### Scenario: Owner explicitly chooses the enabled cloud provider
- **WHEN** an enrolled logged-in owner explicitly consents in-app to an enabled provider for one utterance
- **THEN** that utterance may be sent once to that provider without a terminal code

#### Scenario: No valid consent or cloud disabled
- **WHEN** cloud is disabled, consent is declined, missing, replayed, expired or bound to another provider, session, device or origin
- **THEN** no audio is sent to a cloud provider
