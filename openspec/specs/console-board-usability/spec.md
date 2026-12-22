# console-board-usability Specification

## Purpose
TBD - created by archiving change architecture-improvements. Update Purpose after archive.

## Requirements

### Requirement: The Console Board remains usable on a phone

At widths of 360 CSS px and above, the Board SHALL keep its filters, column
picker, card actions and new-ticket form usable. Every interactive control
SHALL have a touch target at least 44 CSS
px high in normal and compact density. Keyboard users SHALL be able to open
and close the new-ticket form with focus moved to the title on open and
returned to the toggle on close.

#### Scenario: Board controls meet phone touch size

- **WHEN** the Board is rendered at 360 CSS px in normal or compact density
- **THEN** every filter, picker, card action, form control and button is at
  least 44 CSS px high

#### Scenario: Phone column picker changes the visible column

- **WHEN** the user selects a Board column at 360 CSS px
- **THEN** the selected column becomes visible
- **AND** the other columns remain hidden

#### Scenario: New-ticket form keeps keyboard focus reachable

- **WHEN** the user opens the new-ticket form
- **THEN** focus moves to its title field
- **AND** when the user closes the form, focus returns to its toggle
