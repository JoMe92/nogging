## ADDED Requirements

### Requirement: Local dictation creates an editable draft

The chat composer SHALL capture speech only after explicit owner action and use
a German-capable local streaming recognizer. Recognition SHALL produce an
editable draft only; it SHALL never send a message or bypass the ordinary send
flow. A model SHALL NOT download on first microphone use.

#### Scenario: A German utterance becomes a draft

- **WHEN** the owner records a supported German utterance and local recognition completes
- **THEN** recognized text appears as an editable draft and no message is sent

### Requirement: Voice capture is temporary and fails safely

Captured audio SHALL be discarded after completion, cancellation or failure.
Permission refusals and recognition failures SHALL preserve the current draft
and offer typed input or retry.

#### Scenario: Capture is cancelled or local recognition fails

- **WHEN** the owner cancels, permission is denied, the browser is unsupported or local recognition fails
- **THEN** captured audio is discarded, the previous draft is unchanged and the owner can type or retry

#### Scenario: No audio remains after capture

- **WHEN** capture completes or is cancelled
- **THEN** no audio file, cache or payload remains in Console state, logs or agent session events

#### Scenario: A local recognizer does not meet its quality or latency gate

- **WHEN** a candidate fails the documented German accuracy or interactive latency criteria
- **THEN** it is not shipped as the default recognizer and voice reports unavailable until an accepted local candidate is configured

### Requirement: Cloud speech fallback requires Product Owner enablement and per-use consent

Cloud speech recognition SHALL remain unavailable unless the Product Owner explicitly enables a provider. If enabled and local recognition is unavailable or fails, the Console SHALL name the provider and request consent for the current utterance before sending audio. It SHALL send no stored audio or prior utterance. Declining consent SHALL send no audio and leave the existing draft unchanged.

#### Scenario: Cloud fallback is off

- **WHEN** local recognition is unavailable and cloud fallback has not been explicitly enabled
- **THEN** no audio is sent over the network and the Console reports local recognition as unavailable

#### Scenario: The owner declines enabled cloud fallback

- **WHEN** enabled local recognition fails and the owner declines the named cloud provider's per-use consent
- **THEN** no audio is sent and the existing draft remains unchanged

#### Scenario: The owner consents to enabled cloud fallback

- **WHEN** the Product Owner has enabled a provider and the owner consents for the current utterance
- **THEN** only that utterance is sent to the named provider and any returned text remains an editable draft
- **AND** no message is sent until the ordinary confirmed send flow
