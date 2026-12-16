## ADDED Requirements

### Requirement: The offline shell holds only what the running build's page loads

When the Console's static files carry a build id, the service worker's
install list SHALL name `/`, the static files that are not scripts or
styles, and each script and style only under that build's prefix; it SHALL
NOT name a script or style under its plain path. Without a build id the list
SHALL stay as before. The list SHALL still name no path under `/api/`, no
login path and not the worker itself.

#### Scenario: A stamped build

- **WHEN** the Console starts with its files stamped with a build id
- **THEN** the worker's list names every script and style the stamped page references, under the build prefix
- **AND** names no script or style under its plain path

#### Scenario: Offline after an update

- **WHEN** the phone has installed the new worker and then loses the connection
- **THEN** the app opens its stamped shell from the cache and shows that the Console cannot be reached, as before
