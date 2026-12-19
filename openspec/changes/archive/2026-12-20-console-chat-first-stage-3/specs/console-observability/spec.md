## MODIFIED Requirements

### Requirement: Chat is the start page and Wartet auf dich is the attention page

This requirement supersedes the version in the open change `console-chat-first-stage-1`: the In
development, Next eligible and Results sections move to Arbeit › Aufgaben (stages Läuft, Geplant and
Fertig). `#/` and `#/chat` SHALL open the orchestrator conversation with its composer. Wartet auf
dich SHALL open at `#/cockpit` under its own heading, with no sub-page menu and no block of deep
links. The Wartet entries SHALL show the number of visible waiting rows, and none at zero.
`#/overview` SHALL keep opening the Agents page.

#### Scenario: The start page is Chat

- **WHEN** a logged-in browser opens the Console at `#/`
- **THEN** it shows the orchestrator conversation with its composer and the navigation marks Chat
  as current

#### Scenario: The attention page

- **WHEN** a browser opens `#/cockpit`
- **THEN** the page heading reads "Wartet auf dich", and no sub-page menu and no deep-link block is
  shown
- **AND** the page shows the waiting list with its cards, then one health summary row
- **AND** it shows no In development, Next eligible or Results section
- **AND** the navigation marks Wartet as current

#### Scenario: The former sections are in Aufgaben

- **WHEN** work is in development, eligible next or finished in the last seven days
- **THEN** Arbeit › Aufgaben shows it under Läuft, Geplant or Fertig

#### Scenario: The count equals the visible rows

- **WHEN** the waiting list shows three rows
- **THEN** the Wartet entries show the number 3

#### Scenario: An unknown sub-page is not found

- **WHEN** the browser opens `#/cockpit/unknown`
- **THEN** the Console shows its not-found page
