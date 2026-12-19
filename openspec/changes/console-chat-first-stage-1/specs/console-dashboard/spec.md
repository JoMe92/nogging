## MODIFIED Requirements

### Requirement: The Dashboard is a section of the Console navigation

The Dashboard's history SHALL live in Mehr › Lieferung & Verbrauch and not as a navigation section
of its own:

- the Work history sits under "Verlauf" on the Lieferung tab (`#/more/delivery`);
- the Usage history sits under "Verlauf" on the Verbrauch tab (`#/more/usage`).

`#/dashboard` SHALL redirect to `#/more/delivery`, and `#/dashboard/usage` to `#/more/usage`. Each
redirect keeps its `range` and `group` and leaves the old address out of the browser history. The
pages SHALL follow the existing `aria-current` rules, with Mehr current. An unknown address under
`#/dashboard/` SHALL read "Nothing here".

#### Scenario: The Product Owner opens an old Dashboard address

- **WHEN** a logged-in browser opens `#/dashboard`
- **THEN** the address becomes `#/more/delivery`, Mehr is current in the navigation, and the work
  history is shown under "Verlauf"

#### Scenario: An unknown sub-page

- **WHEN** a browser opens `#/dashboard/unknown`
- **THEN** the page reads "Nothing here"

### Requirement: The present and the history link to each other

The present and the history SHALL sit on the same tab, with no link between them:

- **Verbrauch:** the quota windows and the last 7 days above the usage history;
- **Lieferung:** the current pull requests, CI and test runs above the work and test history.

No tab SHALL link to a former Cockpit or Dashboard address.

#### Scenario: The present is on the same tab

- **WHEN** the Product Owner opens the Verbrauch tab
- **THEN** the quota windows and the usage history are both on that tab, and no link leads to a
  former Cockpit or Dashboard address
