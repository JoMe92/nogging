# Console design system

The Console builds every page from one set of tokens and shared components, so the same control
looks and behaves the same on the Cockpit, the Board, a ticket and Settings. There is no CSS
framework and no component library: the tokens are CSS custom properties, the components are small
builders on the Console's one DOM helper, and a contract test keeps view stylesheets to layout.

## Tokens

`console/web/css/tokens.css` is the only file that holds a raw colour. Light and dark use identical
token names; dark applies to the system preference unless the user chose Light, and to an explicit
Dark choice.

| Group | Tokens |
| --- | --- |
| Colour roles | surface, text, border, link, accent, focus, control border; status and agent colours; `info`, `success`, `warning` and `danger`, each with `-bg`, `-border` and `-text` |
| Colour roles v2 | `--canvas` (the page), `--raised` (a card or the login card), `--selected-bg` and `--selected-border` (the chosen row), `--emphasis-bg`, `--emphasis-border` and `--emphasis-text` (the one next action), `--priority-high`, `--priority-medium`, `--priority-low`, and `--fresh`, `--stale`, `--old` |
| Density and layout | `--row-pad` and `--row-gap` (comfortable by default; `data-density="compact"` on any element trims both), `--gutter` (16 px, 24 px from 768 CSS pixels), `--measure` (the width of a one-task screen) |
| Spacing | `--space-1` to `--space-7` |
| Type | `--type-1` to `--type-6`, `--leading-tight`, `--leading-body`, `--weight-regular`, `--weight-medium`, `--weight-bold` |
| Radii | `--radius-1`, `--radius`, `--radius-pill` |
| Elevation | `--elevation-1`, `--elevation-2` |
| Focus | `--focus-ring`, `--focus-offset` |
| Motion | `--motion-fast`, `--motion-base`, `--motion-spin`; all are `0ms` under `prefers-reduced-motion`, so the busy ring stays as a still shape and the label still says what runs |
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
| Form field | `field`, `setField`, `input`, `select`, `textarea`, `counterText` | label, hint, problem (danger role, `role="alert"`) and counter, linked to the control with `aria-describedby`; a problem sets `aria-invalid`. A `live` field keeps empty problem and counter slots that a form fills as the user types with `setField`, without building the field again |
| Chip and badge | `chip`, `badge` | kinds status, agent, CI, live and neutral; always carries its text; an unsafe value falls back to the neutral look |
| Card and panel | `card`, `panel` | a card may be any element (`tag`, for example `article`, `li` or `form`); a panel has its own heading and is labelled by it |
| Table | `table` | a labelled, focusable scroll region around the table, so a phone scrolls the table and not the page |
| Tabs and submenu | `tab`, `tabs`, `submenu` | a row from 768 CSS pixels, a stacked list below; `bar` keeps a wrapping row for the shell navigation |
| Notice | `notice` | info, success, warning, danger; warning and danger are announced at once |
| Page heading | `pageHeading` | with optional actions beside it |
| Time | `time` | a `<time>` with `datetime` and `title`, text from the time helpers of the session page |
| Chart | `chartPanel` | accessible SVG bars with a text summary and a Table view; includes loading, absent, unavailable, stale and source-floor gap states |
| Freshness and priority | `freshness`, `freshnessState`, `priority` | a mark and words, never colour alone: "Updated 2 min ago", "Stale, updated …", "Out of date, updated …"; High, Medium or Low priority with a shape. Fresh within 5 minutes, stale within an hour |
| Row | `row` | a list item with the shared density and a 44 px minimum; `selected` adds the selection role and `aria-current` |
| Toolbar and status row | `toolbar`, `statusRow` | a labelled row of the controls of one page (`role="toolbar"`) and one row of short facts under it (how fresh, how often it reads, what it covers; `role="status"`, a stale row in the warning colour). The Agents, Session, Usage and Settings pages use them. The words of the activity views (current activity against a historical signal, "Pause live updates" as display-only, Refresh as secondary, what a request limits) come from `console/web/activity-model.js` |
| Next action | `nextAction` | one framed region per page: a title, a line that says what the action changes and the primary button |
| Actionable message | `actionable` | a notice that says what happened, why, and what to do next, with an optional command and buttons; warning and danger are announced at once |
| States | `emptyState`, `loadingState`, `errorState` | a heading, a line of text and an optional command; `dom.js` re-exports `emptyState` |

## Pages that have moved

| Page | What the shared components replaced |
| --- | --- |
| Login | the one-task screen (`ds-auth`): a raised card with steps and "Copy command", a busy state with a spinner and words, and a refusal as an actionable message (danger, or warning for "Too many attempts") |
| App shell, Overview | the header, navigation, theme toggle and banner, the login form, the session cards and groups |
| Dashboard | status links, project age, history range controls, chart panels and their Table views; the SVG chart and its state labels are shared |
| Board | the tabs (the strip that picks a column on a phone), the filters (shared fields and a secondary "Clear filters"), the "New ticket" form (shared fields with a counter and a problem per field, a primary "Create" that says "Creating…" while it runs), the card controls (quiet buttons; "Drop" is the danger variant, the running control says what runs and the others wait), the status, priority, type, stage, change and label chips, the cards, and the badge on a column |
| Roadmap | the change and archived blocks (cards), the task rows, the change state and Bead status chips, the page heading |
| Ticket page | the heading and "Refresh" (busy while it reads), "Hand to planner", the release control, "Accept", "Reject" and the two send-backs (busy while their action runs), the note field with its problem, the status, CI and live chips, the progress line (a notice), the task and result rows |
| Session page | the heading, the state chip, the "Latest signal" notice, Pause, Refresh (busy while it reads) and "Show all", every time (the shared time with its age), and the failed state |
| Settings | the submenu (the shared tabs, a stacked list on a phone), the models, routing and defaults tables, the source wording (a chip), the request form's fields and "Request change" (busy while it runs), and the empty and failed states |

A page keeps the classes a view test reads (`field-count`, `result-pr`, `task progress-bead`); the
shared component draws the box inside them.

## Using them in a page

Build the page from the builders and keep the view stylesheet to layout: grid, flex, order, widths
and the spacing, size and radius tokens by name. A hover, focus or active state a reader cannot
reach on the reference page also has an `is-hover`, `is-focus` or `is-active` class.

## The stylesheet scan

`console/test/contract.test.js` ("The stylesheet scan passes") checks that only `tokens.css` holds a
raw colour, and that a view stylesheet holds no raw font size, spacing, radius, shadow or letter
spacing. While pages move, a short not-yet-moved list names the stylesheets still exempt from the
layout-only rule: none now; every stylesheet has moved and the list is empty. The app shell, the login, the
Cockpit, the Agents page, the Graph, the Board, the Roadmap, the ticket page, the session page and the three Settings sub-pages
have moved.

## The reference page

`#/design` shows every component in every state with invented text, in the theme the browser uses.
It reads nothing from `nogg api`, opens no stream and is not in the navigation. Use it to check a
component in both themes and at 360 CSS pixels. Besides the components it shows the v2 colour roles,
density (comfortable and compact side by side), the next action and the button hierarchy, freshness and
priority, the keyboard focus ring and two actionable messages.

## UI review skill

Use this checklist when you write or review a Console page. Each line has a pass and a fail example.

1. **One next action.** The page has one primary button and a line that says what it changes.
   Pass: "Approve for development: starts the work in this plan." Fail: three primary buttons, or a
   primary "Refresh". Refresh and "Pause live updates" stay secondary and never imply they control a worker.
2. **Words and shape, not colour.** State reads without colour. Pass: "◐ Stale, updated 40 min ago".
   Fail: a red dot. Use `freshness`, `priority` and the chips.
3. **44 px and visible focus.** Every control is at least `--target` high, and Tab shows the 3 px
   ring. Pass: `button`, `input`, `tab`. Fail: a bare `<a>` styled as a button or `outline: none`.
4. **Tokens only.** A view stylesheet holds layout; a colour, size or radius is a token name. The
   contract test fails a raw value. Density and the gutter are tokens too, never a page's own padding.
5. **Busy, disabled and error are different.** Busy says what runs ("Saving…") and disables the
   button; disabled says why nearby; an error is an `actionable` message. Pass: "The save did not go
   through. The server answered with an error. Check the connection, then run …" with a retry button.
   Fail: "Error", or an alert that names no next step.
6. **No layout jump, no motion under reduced motion.** The busy ring sits in the button's padding,
   a message replaces a card of the same width, and every duration is a `--motion-*` token.
7. **Both themes.** Check the page on `#/design` and at 360 CSS pixels in System, Light and Dark.
   A new colour needs a token in both themes and a contrast pair (4.5:1 text, 3:1 controls) in
   `console/test/tokens.test.js`.
