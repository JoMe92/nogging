# console-live-build-refresh Specification

## Purpose
TBD - created by archiving change console-chat-error-states. Update Purpose after archive.

## Requirements

### Requirement: A running page safely updates to the current Console build
The Console SHALL detect a running page whose build differs from the reachable service and offer an accessible one-tap reload without losing an unsent draft or interrupting an in-flight action. Online shell responses SHALL not serve shell assets from an older build after the server restarts.

#### Scenario: An open page detects a new build
- **WHEN** an uncached build read reports a different service build
- **THEN** a compact reload notice is visible even in full-screen chat, and one tap reloads once the composer is empty and no send or dictation is in flight

#### Scenario: A draft or action is present
- **WHEN** the user has unsent text or an action in flight
- **THEN** the page and its draft remain intact, and the update remains available after the unsafe condition ends

#### Scenario: An old worker controls the page during restart
- **WHEN** the server restarts on a new build while an older service worker controls the browser
- **THEN** the upgrade reaches a consistent current shell without serving old cached shell files as current or requiring repeated manual reloads

#### Scenario: Console unreachable
- **WHEN** the build cannot be read or the network is unavailable
- **THEN** the page does not claim an update is confirmed, offline fallback stays build-consistent, and private API, login and transcript data are not cached
