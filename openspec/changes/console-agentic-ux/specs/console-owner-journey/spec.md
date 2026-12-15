## ADDED Requirements

### Requirement: One entry takes an idea to a draft or a ticket

Ideen SHALL open with a "Neue Idee" form: one text field and the choices "Mit dem Planer
ausarbeiten" and "Direkt als Ticket anlegen". The first SHALL create a private Planner draft
through the existing draft route and open it with the idea unsent in the composer. The second
SHALL open the existing New ticket form with the idea filled in, under its unchanged limits,
confirmation and action. A device that is not enrolled SHALL enrol or pair inside the form and
keep the typed idea.

#### Scenario: An owner turns an idea into a draft

- **WHEN** an enrolled owner types an idea and chooses "Mit dem Planer ausarbeiten"
- **THEN** one private draft is created with a title from the idea's first line
- **AND** the draft opens with the idea in the composer and no chat turn sent

#### Scenario: An owner turns an idea into a ticket

- **WHEN** an owner types an idea and chooses "Direkt als Ticket anlegen"
- **THEN** the New ticket form opens with the idea filled in
- **AND** no ticket exists until the owner confirms the existing create action

#### Scenario: A device that is not enrolled has an idea

- **WHEN** an owner on a device that is not enrolled types an idea and enrols inside the form
- **THEN** the idea is still in the field after enrolment
- **AND** the owner can continue with either choice

### Requirement: A prefill link never acts by itself

The address `#/planner/new?q=<text>` SHALL open the new-idea form with the field prefilled. The
prefill SHALL be limited to 2,000 characters, stripped of control and format characters and
inserted as text.

Security note: a prefill SHALL only fill the field. It SHALL NOT create a draft, create a ticket
or send a chat turn; each needs the owner's press, and the ticket path its confirmation.

#### Scenario: A prefill link is opened

- **WHEN** an owner opens `#/planner/new?q=` with a text that holds control characters, format
  characters or more than 2,000 characters
- **THEN** the field shows the cleaned, cut text
- **AND** no draft, ticket or chat turn is created or sent

### Requirement: A ticket shows its next step first

A ticket page SHALL open on a "Nächster Schritt" card below its title that names the stage and
what happens next. When the owner can act, the card SHALL offer the primary control of the section
that holds it. When the next step belongs to the agents, the card SHALL name who works on it and
link to the progress, with no control. The other sections SHALL stay available as collapsed
disclosures, except the one holding the next step's details.

#### Scenario: A plan waits for release

- **WHEN** an owner opens a ticket at stage plan review
- **THEN** the card offers the existing release control and a link to read the plan
- **AND** pressing it shows the same confirmation as the release section's control

#### Scenario: The agents are working

- **WHEN** an owner opens a ticket whose released work is in progress
- **THEN** the card names the running work and links to its progress
- **AND** it offers no control

### Requirement: The next-step card adds no authority

Security note: the card's control SHALL be built from the same action and handler as the
section's control and SHALL send the same request with the same confirmation, single-use grant,
idempotency and refusal behavior. The card SHALL add no action, route, body rule or grant.

#### Scenario: The card and the section are compared

- **WHEN** the card's control and the section's control are pressed against the same stubbed
  action runner
- **THEN** both send equal requests with equal confirmation text

#### Scenario: No owner action exists

- **WHEN** the ticket's stage offers the owner no action
- **THEN** the card renders no control

### Requirement: Progress is visible at a glance

A Board card of a human ticket SHALL show, when the reads answer, the tasks done of total of its
linked change, whether a Lead of that change is running, and the CI state of its open pull
requests; a badge whose read is missing SHALL be left out. Chat SHALL show a "Läuft gerade" strip
with the count and short purpose labels of running Leads and planners, each linking to its session
or ticket, collapsed when nothing runs. Neither SHALL offer a control.

#### Scenario: A released ticket is worked on

- **WHEN** the Board shows a ticket whose change has 3 of 7 tasks done, a running Lead and a
  failing pull request check
- **THEN** its card shows 3/7, a running mark and a failing CI mark

#### Scenario: A read is unavailable

- **WHEN** the delivery read fails
- **THEN** the cards show no CI badge and the other badges stay correct

#### Scenario: Nothing runs

- **WHEN** no Lead or planner session is running
- **THEN** the Chat strip is collapsed and shows no control

### Requirement: The plan read is bounded and shows only develop

`nogg api plan <change>` SHALL return a change's proposal, design, tasks and spec deltas as plain
text from the Git objects of local `develop`, never a working tree, and name the commit it read.
It SHALL return at most 50 spec files, 256 KiB per document and 1 MiB in total, mark a cut
document as truncated, pass all text through the redactor and secret scrubber, and answer an
unknown or malformed change with `unknown_change`.

#### Scenario: A planner is still editing

- **WHEN** a planning worktree holds uncommitted edits to the change
- **THEN** the answer holds only what local `develop` holds and names its commit

#### Scenario: A plan holds a secret-shaped string or markup

- **WHEN** a document contains a token-shaped string and `<img src=x onerror=…>`
- **THEN** the token is replaced by the scrubber and the markup is returned as text

#### Scenario: A change name is malformed

- **WHEN** the verb is asked for `../x` or an unknown change
- **THEN** it answers `unknown_change` and reads nothing outside the changes

### Requirement: The owner can read and comment on a plan in the Console

The Console SHALL show a plan at `#/plan/<change>` in the tabs Vorschlag, Design, Aufgaben and
Anforderungen through its text-only Markdown renderer, linked from the ticket's plan section, the
next-step card and the Roadmap. Each heading SHALL offer "Kommentar an Planner", which opens the
new-idea form prefilled with the quoted passage, the change and the document, and sends nothing.

#### Scenario: An owner reads a plan on the phone

- **WHEN** an owner opens the plan of a change from its ticket at 360 × 800 CSS pixels
- **THEN** the four documents are readable as tabs without horizontal page scroll
- **AND** the page names the `develop` commit it shows

#### Scenario: An owner comments on a passage

- **WHEN** an owner chooses "Kommentar an Planner" on a heading of the design
- **THEN** the new-idea form opens with that passage quoted and the change named
- **AND** nothing is sent until the owner chooses how to continue

### Requirement: The diff read covers only the named Bead's work, bounded

`nogg api diff <bead>` SHALL return each changed file's path, status, line counts and unified diff
from the Bead's branch head against its merge base with local `develop`, or, after a merge removed
the branch, from the commits carrying the Bead's token, naming its source and head commit.

Security note: it SHALL take no path or revision from the request, run Git read-only with a
timeout, list binary files and sensitive paths without content and scrub every line.

#### Scenario: A result touches a sensitive or binary file

- **WHEN** the result changes `.env.example`, a `*.pem` file and a PNG image
- **THEN** each is listed with its counts and no content

#### Scenario: A result is very large

- **WHEN** the result exceeds 300 files, 512 KiB of diff text or 4,000 lines in one file
- **THEN** the answer is cut at the bound and marks what was left out

#### Scenario: The branch is gone after a merge

- **WHEN** a Bead's branch was deleted after its pull request merged
- **THEN** the diff is built from the commits that carry the Bead's token and names that source

#### Scenario: The Bead id is malformed or has no work

- **WHEN** the verb is asked for a malformed id or a Bead without work
- **THEN** it answers with an error document and runs no diff

### Requirement: The owner can review a result's changed code on a phone

The Console SHALL show a Bead's changes at `#/ticket/<id>/changes/<bead>` as a file list with +N
−M and a plain-text unified diff per file in its own scrolling box, inserted as text only, linked
from the ticket's results and from a review row of the waiting list.

#### Scenario: An owner reads a result on the phone

- **WHEN** an owner opens the changes of a Bead with four changed files at 360 × 800 CSS pixels
- **THEN** the page lists four files with their added and removed counts
- **AND** opening a file shows its unified diff scrolling inside its box

### Requirement: Line comments travel with a rejection

An owner SHALL be able to comment on a diff line. Comments SHALL be kept in this browser per ticket
and plan commit until sent, listed as `path:line`, and editable. "Ergebnis zurückweisen" SHALL
prefill the reject note with them as quoted lines under the owner's text. The existing reject
action, confirmation, 4 KiB note limit and send-back choices SHALL apply unchanged. Commenting SHALL
send nothing; a reject that ends done SHALL clear the comments.

#### Scenario: An owner rejects with line comments

- **WHEN** an owner comments on two lines and opens "Ergebnis zurückweisen"
- **THEN** the note holds both comments with their `path:line`
- **AND** nothing is sent until the owner confirms the existing reject dialog

#### Scenario: The comments are too long

- **WHEN** the prefilled note exceeds 4 KiB
- **THEN** the page refuses to send and says how many bytes to remove

### Requirement: New owners find their first step in the Console

While a project has no human ticket and the owner no draft, Chat and Ideen SHALL show a five-step
guide, Idee → Plan → Freigabe → Umsetzung → Abnahme, with a sentence and a link per step, hideable
in this browser. An empty state SHALL offer the Console action that fills it and keep any terminal
command in a collapsed "Im Terminal" detail. Ideen SHALL offer starter ideas, each with an
acceptance check; choosing one SHALL fill the idea field and send nothing.

#### Scenario: A new owner opens the Console

- **WHEN** an owner opens Chat in a project without tickets or drafts
- **THEN** the five-step guide is shown with a link to Ideen

#### Scenario: No agent is running

- **WHEN** the Agents page has no session
- **THEN** its empty state offers "Neue Idee" and shows `nogg session launch` only inside the
  collapsed terminal detail

#### Scenario: An owner picks a starter idea

- **WHEN** an owner chooses a starter idea
- **THEN** the idea field holds its text with its acceptance check
- **AND** no draft, ticket or chat turn is created
