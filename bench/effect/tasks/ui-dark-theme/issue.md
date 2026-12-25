# Dark mode

People use the dashboard in the evening and the white page is harsh. Please add a dark theme that
the visitor can switch on, and keep the light theme exactly as it is today.

- In `site/tokens.css` add a rule for `[data-theme="dark"]` that gives every `--color-*` token a
  new value (not just some of them; no value equal to its light one). Write each as a six-digit hex
  value such as `#16130f`. Leave the existing `:root` colours untouched.
- The dark colours have to be readable: a contrast ratio of at least 4.5 : 1 (the WCAG formula)
  for `--color-text` on `--color-bg` and on `--color-surface`, for `--color-muted` on `--color-surface`
  and on `--color-bg`, and for `--color-primary-text` on each of `--color-primary`, `--color-danger`,
  `--color-success` and `--color-warning` (they carry white-on-colour buttons and badges today); and
  at least 3 : 1 for `--color-focus` on `--color-bg`.
- Add `site/theme.js` and load it with `<script src="theme.js" defer></script>` on every page. It
  sets the `data-theme="dark"` attribute on the `html` element when the visitor's saved choice
  is dark, and saves the choice in `localStorage` under the key `brewkit-theme` (`"dark"` or
  `"light"`), guarding against storage being unavailable.
- On `site/index.html` add one button with `id="theme-toggle"`, `type="button"`, the class `btn`,
  `aria-pressed="false"` and the text "Dark mode". The script toggles the theme when it is
  clicked, and keeps `aria-pressed` in line with it (also on load, when the saved choice is dark).

The site's stylesheets already use the tokens everywhere, so no page should need colour changes. Do
not write colour values anywhere but `site/tokens.css`, and do not add custom properties that the
light theme lacks.
