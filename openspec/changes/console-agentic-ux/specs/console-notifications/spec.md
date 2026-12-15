## ADDED Requirements

### Requirement: The Console can be installed as an app

The Console SHALL serve a web app manifest with a German name, the start address `/#/`, standalone
display and the brand's icons, and a service worker from its fixed static map. The content
security policy SHALL add only `manifest-src 'self'` and `worker-src 'self'`. Mehr SHALL explain
how to add the Console to the home screen.

#### Scenario: An owner installs the Console on a phone

- **WHEN** an owner adds the Console to the home screen and opens it
- **THEN** it opens standalone on Chat with the German name

#### Scenario: The policy is read

- **WHEN** any Console answer is read
- **THEN** its content security policy differs from today's only by the two added sources

### Requirement: The offline cache holds only the shell

The service worker SHALL cache only the static shell files of the current build, keyed by the
build id, and SHALL NOT cache any `/api/` answer or the login. Offline, the shell SHALL say that
the Console cannot be reached instead of showing stale data. A new build SHALL replace the cache.

#### Scenario: The phone is offline

- **WHEN** the installed Console opens without a connection to the host
- **THEN** the shell shows that the Console cannot be reached
- **AND** no earlier API answer is shown

#### Scenario: A new build is deployed

- **WHEN** the Console serves a new build id
- **THEN** the service worker drops the old shell cache and caches the new files

### Requirement: An enrolled device can opt in to notifications

When the operator sets `console.notifications` to true, an enrolled device SHALL be able to opt in
from Mehr to "Braucht dich" only, or to "Braucht dich" and "Info". The Console SHALL push to that
device when a waiting-list row appears that was not there at its previous read, or, for "Info",
when an informational attention item appears. Opting out or revoking the device SHALL delete its
subscription. While the setting is off, every notification route SHALL answer `unavailable`.

#### Scenario: Notifications are off

- **WHEN** `console.notifications` is not true
- **THEN** Mehr shows that notifications are off and every notification route answers
  `unavailable`
- **AND** the Console makes no outbound request

#### Scenario: A device is revoked

- **WHEN** an owner revokes a device that opted in
- **THEN** its subscription is deleted and it receives no further push

### Requirement: A notification carries no content and never acts

Security note: a push SHALL have an empty payload. On a push the service worker SHALL ask the
Console for counts only and show a fixed German text with the count, or a generic text when the
Console cannot be reached. A notification SHALL have no action buttons, a tap SHALL open the
waiting list, and it SHALL never approve, answer, release, send or act.

#### Scenario: Something new waits

- **WHEN** a worker question appears in the waiting list and a device opted in
- **THEN** that device receives one push with an empty payload
- **AND** the shown notification says "Wartet auf dich: 1" with no project text and no action
  button
- **AND** a tap opens the waiting list

#### Scenario: The phone is off the tailnet

- **WHEN** a push arrives and the service worker cannot reach the Console
- **THEN** the notification shows the generic German text

### Requirement: The push sender reaches only push services and stays quiet

Security note: the push sender SHALL be the only Console module that opens an outbound connection,
and only to an `https` endpoint on a known browser push service host (FCM, Mozilla, Apple, Windows).
Its VAPID private key SHALL stay on the host with mode `0600`. The notifier SHALL read attention
at most once a minute while a subscription exists, push at most once per device per five minutes,
and SHALL NOT write Beads, signal sessions or take part in dispatch, loops or session wake.

#### Scenario: A subscription names a foreign endpoint

- **WHEN** an opt-in names an endpoint that is not `https` on a known push service host
- **THEN** the subscription is refused and no request is ever sent to that endpoint

#### Scenario: Many rows appear at once

- **WHEN** five rows appear within two minutes
- **THEN** a device receives at most one push in five minutes

#### Scenario: The push service forgets a subscription

- **WHEN** the push service answers 404 or 410
- **THEN** the subscription is deleted
