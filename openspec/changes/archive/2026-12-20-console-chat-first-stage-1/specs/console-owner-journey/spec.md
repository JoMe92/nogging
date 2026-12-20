## MODIFIED Requirements

### Requirement: The guide names the pages the phone bar shows

Each link of the first-run guide SHALL name its page as the navigation names it: the rail, the
Arbeit segment row or the Mehr page. Each link SHALL open the address that the matching entry opens.
The acceptance step SHALL lead to "Wartet auf dich".

#### Scenario: A new owner follows the last step

- **WHEN** a new owner presses the guide's acceptance link
- **THEN** the link reads "Wartet auf dich öffnen" and the waiting list opens with its Wartet entry
  marked current

#### Scenario: A new owner follows the Ideen step

- **WHEN** a new owner presses the guide's Ideen link
- **THEN** the link reads "Ideen öffnen" and the Ideen list opens with Arbeit marked current
