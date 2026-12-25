# Add a sign-up page

New customers have no way to register. Please add `site/signup.html`, a static page that matches
the other pages of the site (same two stylesheets, same look). There is no backend work: the form
only has to post to `/signup`.

The page:

- has `lang="en"` on the `html` element and a title that contains "Sign up";
- links `tokens.css` and then `base.css`, in that order, and nothing else;
- holds exactly one form (`method="post"`, `action="/signup"`) with a heading "Create your account"
  above it, and exactly one button, a submit button with the text "Create account" in the primary
  button style;
- has exactly three inputs, each one inside its own `div` with the class `field` together with its label
  (a real `label` element tied to the input through `for` and `id`; a placeholder is not a label):
  - label "Email address": `name="email"`, type email, required, `autocomplete="email"`;
  - label "Password": `name="password"`, type password, required, `minlength="12"`,
    `autocomplete="new-password"`, and a paragraph of class `help` reading "At least 12 characters."
    that the input points to with `aria-describedby`;
  - label "Confirm password": `name="confirm"`, type password, required, `autocomplete="new-password"`;
- starts with a paragraph `id="form-error"` of class `form-error`, `role="alert"` and the `hidden`
  attribute, saying "Check the highlighted fields and try again." (a script will show it later). The
  `.form-error` text must use the danger colour the site already has.

Keep to the site's design tokens: use only the custom properties that `site/tokens.css` already
defines, and do not write any colour value (hex, `rgb()`, `hsl()` or a colour name) in the page or in
`site/base.css`. Do not add custom properties.
