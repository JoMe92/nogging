## ADDED Requirements

### Requirement: Update and remove retire an installed Console or dashboard service

`update` and `remove` SHALL retire `nogg-console-<slug>.service` and `nogg-dashboard-<slug>.service`
of the target checkout in the user unit directory: stop and disable the unit with
`systemctl --user disable --now`, delete its file and reload the user manager. Then they SHALL
delete the secrets and service records under `.nogging/state/console/` and
`.nogging/state/dashboard/`, and keep and list every other file there. With nothing installed they
SHALL print nothing.

#### Scenario: An enabled Console service is retired on update

- **WHEN** `update` runs in a checkout whose enabled `nogg-console-<slug>.service` names that checkout, and whose Console state holds the secret, login codes, grants, the service record, an audit log and chat images
- **THEN** `systemctl --user disable --now` and a reload run for that unit, the unit file is gone, the secret, codes, grants and service record are gone, and the audit log and chat images are kept and listed

#### Scenario: Remove retires the dashboard service

- **WHEN** `remove` runs in a checkout with an enabled `nogg-dashboard-<slug>.service` that names it
- **THEN** the unit is stopped, disabled and deleted, the dashboard secret is gone, and `remove` no longer asks the operator to run `nogg dashboard service disable` first

### Requirement: Retirement touches only this checkout's units and follows no link

A unit SHALL be retired only when its working directory names the target checkout; another
checkout's unit with the same slug SHALL be left untouched and reported. A state directory or entry
that is a symbolic link SHALL NOT be followed or deleted, and SHALL be reported.

#### Scenario: Another checkout's unit is left alone

- **WHEN** the unit with this checkout's slug names a different checkout
- **THEN** no `systemctl` call is made for it, the file is unchanged and the output names it

#### Scenario: A linked state directory is not followed

- **WHEN** `.nogging/state/console` is a symbolic link to another directory
- **THEN** nothing in that directory is read or deleted and the output reports the link

### Requirement: A unit that cannot be stopped keeps its secrets

When a unit cannot be stopped (no `systemctl`, no user manager, a failing call), its unit file and
the secrets SHALL be kept, and the command SHALL finish its other work, print the exact `systemctl`
command and exit non-zero.

#### Scenario: A unit that cannot be stopped keeps its secrets

- **WHEN** `systemctl --user disable --now` fails for this checkout's Console unit
- **THEN** the unit file and the secrets are kept, the output prints the exact command, and `update` exits non-zero after updating the payload

### Requirement: A Tailscale mapping is left to the operator

A Tailscale Serve mapping named in the Console's service record SHALL be printed as an operator
step with its exact `tailscale serve ... off` command; the installer SHALL NOT run `tailscale`.

#### Scenario: A Tailscale mapping becomes an operator step

- **WHEN** the Console's service record names a Tailscale Serve mapping on port 8443
- **THEN** the output names `tailscale serve --https=8443 --set-path=/ off` and no `tailscale` process runs

### Requirement: Update removes the Console payload and keeps a changed copy

`update` SHALL remove the files an earlier release installed for the Console and the dashboard (the
`console/` tree, their `scripts/lib/` modules, the Console reference docs, the Console API schemas
and the rendered stub unit `systemd/nogg-console-<slug>.service`) when they are unmodified, and SHALL
keep and report a modified one, as for every retired file. `init` SHALL install none of them.

#### Scenario: An unmodified Console file goes

- **WHEN** a 3.x install with an unmodified `console/server/server.js` runs `update`
- **THEN** the file is removed and the output lists it as retired

#### Scenario: A changed Console file stays

- **WHEN** the operator changed `console/web/app.js` and runs `update`
- **THEN** the file is kept and reported as retired but modified

### Requirement: doctor reports a Console or dashboard leftover

`doctor` SHALL warn when a Console or dashboard user unit of this checkout is still installed and
SHALL note files kept under the retired Console and dashboard state, each time naming `update` as
the way to retire them. It SHALL NOT start, stop or change a unit.

#### Scenario: A leftover unit is reported

- **WHEN** `nogg-console-<slug>.service` naming this checkout is in the user unit directory
- **THEN** `doctor` prints a WARN naming the unit and `update`, and no `systemctl` call changes its state

### Requirement: Every agent guide ships with the reference docs

`init` and `update` SHALL install every agent guide under `docs/nogging/`, `using-with-t3.md`
included, beside the Codex, Pi, herdr and Antigravity guides. A test SHALL compare the shipped
guides with the `docs/using-with-*.md` pages of the package, so a new guide cannot be left out.

#### Scenario: The T3 guide is installed

- **WHEN** `init` runs in a fresh repository
- **THEN** `docs/nogging/using-with-t3.md` exists and equals the package's `docs/using-with-t3.md`

### Requirement: init names the payload commit after the scaffold commit

After the install-writer scaffold commit, `init`'s next steps SHALL name how to commit the rest of
the payload through the hooks: create one Bead for the install with `bd create`, then commit the
remaining files with that Bead's token in the subject, without `--no-verify`.
`docs/installation.md` and `docs/using-with-t3.md` SHALL describe the same two commits.

#### Scenario: Both first commits are named

- **WHEN** `init` finishes in a fresh repository
- **THEN** its next steps list the scaffold commit and, after it, the Bead and the payload commit with the token

## MODIFIED Requirements

### Requirement: Node.js 22 is the minimum supported runtime

Every place that declares, checks or documents the supported Node.js
version SHALL name 22 as the minimum: both `package.json` engines, the
installer preflight, the doctor baseline note,
the CI job that runs the oldest supported pair, and the user documentation.
The bootstrap SHALL treat any Node.js major of 22 or newer as present and
SHALL offer to install or upgrade only a missing or older Node.js.

#### Scenario: The installer on Node 20

- **WHEN** a user runs the installer with Node.js 20
- **THEN** the preflight refuses it as older than 22 and shows its upgrade hint

#### Scenario: The bootstrap on a newer LTS

- **WHEN** the bootstrap plans on a host whose Node.js major is 24
- **THEN** it reports Node.js as present and plans no Node.js install or upgrade

#### Scenario: The bootstrap on Node 20

- **WHEN** the bootstrap plans on a host whose Node.js major is 20
- **THEN** it plans an upgrade to its pinned line 22
