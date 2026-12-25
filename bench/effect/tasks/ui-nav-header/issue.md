# Navigation between the pages

There is no way to get from one page to another, and keyboard users have to tab through the whole
page to reach the content. Please add a header with navigation to the three pages
(`index.html`, `settings.html`, `help.html`).

On each page:

- the very first thing in `body` is a skip link: `<a class="skip-link" href="#main">Skip to content</a>`,
  and the content area is `<main id="main" class="container">` (exactly one element with that id);
- next comes a `header` with the class `site-header` that holds one `nav` with `aria-label="Main"`
  and a `ul` class `nav` of three `li`, each with one link, in this order: "Dashboard"
  (`index.html`), "Settings" (`settings.html`), "Help" (`help.html`);
- the link to the page being shown has `aria-current="page"`; the other two links have no
  `aria-current` attribute at all.

In `site/base.css`:

- the skip link is off screen until it gets keyboard focus: give `.skip-link` a position that hides
  it and a `.skip-link:focus` rule that moves it into view by changing `top`;
- all focusable elements get a visible outline from a `:focus-visible` rule whose `outline` uses
  the `--color-focus` token; no rule anywhere may remove an outline (`outline: none` or `0`);
- style the header and the list so the three links sit in a row.

Use only the custom properties that `site/tokens.css` already defines and write no colour value (hex,
`rgb()`, `hsl()` or a colour name) in the pages or in `site/base.css`; do not add custom properties.
