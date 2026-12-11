# Console design system

The Console builds every page from one set of tokens and shared components, so the same control
looks and behaves the same on the Overview, the Board, a ticket and Settings. There is no CSS
framework and no component library: the tokens are CSS custom properties, the components are small
builders on the Console's one DOM helper, and a contract test keeps view stylesheets to layout.

## Tokens

`console/web/css/tokens.css` is the only file that holds a raw colour. Light and dark use identical
token names; dark applies to the system preference unless the user chose Light, and to an explicit
Dark choice.

| Group | Tokens |
| --- | --- |
| Colour roles | surface, text, border, link, accent, focus, control border; status and agent colours; `info`, `success`, `warning` and `danger`, each with `-bg`, `-border` and `-text` |
| Spacing | `--space-1` to `--space-7` |
| Type | `--type-1` to `--type-6`, `--leading-tight`, `--leading-body`, `--weight-regular`, `--weight-medium`, `--weight-bold` |
| Radii | `--radius-1`, `--radius`, `--radius-pill` |
| Elevation | `--elevation-1`, `--elevation-2` |
| Focus | `--focus-ring`, `--focus-offset` |
| Motion | `--motion-fast`, `--motion-base`; both are `0ms` under `prefers-reduced-motion` |
| Targets | `--target` (44 px), `--disabled-opacity` |

Text reaches a contrast of 4.5:1 and control borders and the focus ring 3:1, in both themes. A test
computes this from `tokens.css`, so a changed colour that stops reading well fails it.

## Components

`console/web/components.js` builds them and `console/web/css/components.css` styles them. Every
value enters as a text node or an attribute value, and none sets `style`. Classes carry a `ds-`
prefix, so a page that has not moved keeps its own look.

| Component | Builder | States and notes |
| --- | --- | --- |
| Button | `button`, `setBusy` | primary, secondary, quiet, danger; hover, focus-visible, active, disabled, busy. Busy sets `aria-busy="true"`, disables the button and shows a label that says what runs |
| Form field | `field`, `input`, `select`, `textarea`, `counterText` | label, hint, problem (danger role, `role="alert"`) and counter, linked to the control with `aria-describedby`; a problem sets `aria-invalid` |
| Chip and badge | `chip`, `badge` | kinds status, agent, CI, live and neutral; always carries its text; an unsafe value falls back to the neutral look |
| Card and panel | `card`, `panel` | a panel has its own heading and is labelled by it |
| Table | `table` | a labelled, focusable scroll region around the table, so a phone scrolls the table and not the page |
| Tabs and submenu | `tab`, `tabs`, `submenu` | a row from 768 CSS pixels, a stacked list below; `bar` keeps a wrapping row for the shell navigation |
| Notice | `notice` | info, success, warning, danger; warning and danger are announced at once |
| Page heading | `pageHeading` | with optional actions beside it |
| Time | `time` | a `<time>` with `datetime` and `title`, text from the time helpers of the session page |
| States | `emptyState`, `loadingState`, `errorState` | a heading, a line of text and an optional command; `dom.js` re-exports `emptyState` |

## Using them in a page

Build the page from the builders and keep the view stylesheet to layout: grid, flex, order, widths
and the spacing, size and radius tokens by name. A hover, focus or active state a reader cannot
reach on the reference page also has an `is-hover`, `is-focus` or `is-active` class.

## The stylesheet scan

`console/test/contract.test.js` ("The stylesheet scan passes") checks that only `tokens.css` holds a
raw colour, and that a view stylesheet holds no raw font size, spacing, radius, shadow or letter
spacing. While pages move, a short not-yet-moved list names the stylesheets still exempt from the
layout-only rule: the Board, Roadmap and ticket stylesheets. The task that removes the last entry
also removes the list. The app shell, the login, the Overview, the session page and the three
Settings sub-pages have moved.

## The reference page

`#/design` shows every component in every state with invented text, in the theme the browser uses.
It reads nothing from `nogg api`, opens no stream and is not in the navigation. Use it to check a
component in both themes and at 360 CSS pixels.
