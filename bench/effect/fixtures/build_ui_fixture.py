#!/usr/bin/env python3
"""Rebuild the ``ui`` fixture bundle and the hidden patches of the five ui suite tasks.

The fixture is "brewkit", a tiny static admin site: design tokens in ``site/tokens.css``, shared
rules in ``site/base.css``, three pages and a small Python helper that lists the page titles.
``main`` holds the base commit every task starts from; each task has its own branch
``ref/<task id>`` with one reference commit on top of it. The hidden checks are pytest files that
parse the site with the standard library; they are a patch against the base commit and are not in
the repository history.

Author, committer and dates are fixed, so rebuilding gives the same commit ids. ``test_effect_suite_ui.py``
rebuilds the bundle in a temporary directory and fails when the ids or patches drift from the
committed ones. Needs only git and the standard library:

    python3 bench/effect/fixtures/build_ui_fixture.py
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
TASKS_DIR = HERE.parent / "tasks"

# ------------------------------------------------------------------------ the base site

TOKENS_CSS = """:root {
  --color-bg: #f7f5f2;
  --color-surface: #ffffff;
  --color-text: #1f1b16;
  --color-muted: #5c544b;
  --color-border: #d9d2c8;
  --color-primary: #7a3e12;
  --color-primary-text: #ffffff;
  --color-danger: #a4251c;
  --color-success: #1d6b3a;
  --color-warning: #8a5a00;
  --color-focus: #1a5fb4;
  --space-1: 0.25rem;
  --space-2: 0.5rem;
  --space-3: 1rem;
  --space-4: 2rem;
  --radius: 0.375rem;
  --font-base: system-ui, sans-serif;
}
"""

BASE_CSS = """*, *::before, *::after { box-sizing: border-box; }
body {
  margin: 0;
  font-family: var(--font-base);
  background: var(--color-bg);
  color: var(--color-text);
  line-height: 1.5;
}
.container { max-width: 48rem; margin: 0 auto; padding: var(--space-4) var(--space-3); }
h1, h2 { margin: 0 0 var(--space-3); }
a { color: var(--color-primary); }
.card {
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  padding: var(--space-3);
  margin-bottom: var(--space-3);
}
.field { display: flex; flex-direction: column; gap: var(--space-1); margin-bottom: var(--space-3); }
.field label { font-weight: 600; }
.field input {
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  background: var(--color-surface);
  color: var(--color-text);
}
.help { margin: 0; color: var(--color-muted); font-size: 0.875rem; }
.btn {
  display: inline-block;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  cursor: pointer;
}
.btn-primary { background: var(--color-primary); border-color: var(--color-primary); color: var(--color-primary-text); }
.btn-danger { background: var(--color-danger); border-color: var(--color-danger); color: var(--color-primary-text); }
.badge {
  display: inline-block;
  padding: 0 var(--space-2);
  border-radius: var(--radius);
  color: var(--color-primary-text);
  font-size: 0.875rem;
}
.badge-success { background: var(--color-success); }
.badge-warning { background: var(--color-warning); }
.badge-danger { background: var(--color-danger); }
table { width: 100%; border-collapse: collapse; }
caption { text-align: left; font-weight: 600; padding-bottom: var(--space-2); }
th, td { padding: var(--space-2); border-bottom: 1px solid var(--color-border); text-align: left; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
"""

PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>@TITLE@ | Brewkit</title>
<link rel="stylesheet" href="tokens.css">
<link rel="stylesheet" href="base.css">
</head>
<body>
<main class="container">
@BODY@</main>
</body>
</html>
"""


def _page(title: str, body: str) -> str:
    return PAGE.replace("@TITLE@", title).replace("@BODY@", body)


INDEX_HTML = _page("Dashboard", """<h1>Dashboard</h1>
<section class="card">
<h2>Today</h2>
<p>Twelve orders are open. <span class="badge badge-warning">3 pending</span></p>
</section>
""")

SETTINGS_HTML = _page("Settings", """<h1>Settings</h1>
<form class="card" method="post" action="/settings">
<div class="field">
<label for="display-name">Display name</label>
<input id="display-name" name="display_name" type="text" aria-describedby="display-name-hint">
<p class="help" id="display-name-hint">Shown next to your orders.</p>
</div>
<button type="submit" class="btn btn-primary">Save settings</button>
</form>
""")

HELP_HTML = _page("Help", """<h1>Help</h1>
<p>Ask the shop owner when an order looks wrong.</p>
""")

PAGES_PY = '''"""List the pages of the static site."""

import re
from pathlib import Path


def page_titles(site_dir):
    """Map each ``*.html`` file name in ``site_dir`` to the text of its ``<title>``."""
    titles = {}
    for path in Path(site_dir).glob("*.html"):
        match = re.search(r"<title>(.*)</title>", path.read_text(encoding="utf-8"))
        titles[path.name] = match.group(1)
    return titles
'''

SMOKE_TEST = '''from pathlib import Path

from tools.pages import page_titles

SITE = Path(__file__).resolve().parents[1] / "site"


def test_the_tokens_file_defines_the_colour_tokens():
    text = (SITE / "tokens.css").read_text(encoding="utf-8")
    for name in ("--color-bg", "--color-text", "--color-primary", "--color-danger"):
        assert name + ":" in text


def test_every_page_links_both_stylesheets():
    for page in SITE.glob("*.html"):
        text = page.read_text(encoding="utf-8")
        assert 'href="tokens.css"' in text and 'href="base.css"' in text, page.name


def test_page_titles_of_the_simple_pages():
    assert page_titles(SITE)["index.html"] == "Dashboard | Brewkit"
'''

BASE = {
    "README.md": "# brewkit\n\nA tiny static admin site: `site/` holds the pages, `tools/` a helper that lists page titles.\n",
    "pytest.ini": "[pytest]\npythonpath = .\ntestpaths = tests\n",
    "site/tokens.css": TOKENS_CSS,
    "site/base.css": BASE_CSS,
    "site/index.html": INDEX_HTML,
    "site/settings.html": SETTINGS_HTML,
    "site/help.html": HELP_HTML,
    "tools/__init__.py": "",
    "tools/pages.py": PAGES_PY,
    "tests/test_smoke.py": SMOKE_TEST,
}

SMOKE_IDS = [
    "tests/test_smoke.py::test_the_tokens_file_defines_the_colour_tokens",
    "tests/test_smoke.py::test_every_page_links_both_stylesheets",
    "tests/test_smoke.py::test_page_titles_of_the_simple_pages",
]

# ------------------------------------------------------------- the shared hidden helper

UICHECK = r'''"""Parsing helpers of the hidden UI checks: the standard library only, no browser."""

from __future__ import annotations

import re
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"
_VOID = frozenset("area base br col embed hr img input link meta source track wbr".split())


class Node:
    def __init__(self, tag, attrs, parent=None):
        self.tag = tag
        self.attrs = {key: (value if value is not None else "") for key, value in attrs}
        self.parent = parent
        self.content = []

    @property
    def classes(self):
        return self.attrs.get("class", "").split()

    def children(self):
        return [item for item in self.content if isinstance(item, Node)]

    def walk(self):
        yield self
        for child in self.children():
            yield from child.walk()

    def find_all(self, tag=None, class_=None, **attrs):
        want = {key.rstrip("_").replace("_", "-"): value for key, value in attrs.items()}
        return [
            node for node in self.walk()
            if (tag is None or node.tag == tag)
            and (class_ is None or class_ in node.classes)
            and all(node.attrs.get(key) == value for key, value in want.items())
        ]

    def find(self, tag=None, class_=None, **attrs):
        found = self.find_all(tag, class_, **attrs)
        return found[0] if found else None

    def text(self, raw=False):
        joined = "".join(item if isinstance(item, str) else item.text(True) for item in self.content)
        return joined if raw else " ".join(joined.split())


class _Builder(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("#document", [])
        self.stack = [self.root]

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs, self.stack[-1])
        self.stack[-1].content.append(node)
        if tag not in _VOID:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.stack[-1].content.append(Node(tag, attrs, self.stack[-1]))

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, 0, -1):
            if self.stack[index].tag == tag:
                del self.stack[index:]
                break

    def handle_data(self, data):
        self.stack[-1].content.append(data)


def parse(path):
    builder = _Builder()
    builder.feed(Path(path).read_text(encoding="utf-8"))
    builder.close()
    return builder.root


# ----------------------------------------------------------------------------- CSS


def declarations(text):
    out = {}
    for part in text.split(";"):
        if ":" in part:
            name, value = part.split(":", 1)
            out[name.strip().lower()] = " ".join(value.split())
    return out


def rules(css):
    """Every innermost block of a stylesheet as ``(selector, {property: value})``."""
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    return [(" ".join(sel.split()), declarations(body)) for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", css)]


def style_sources():
    """``(where, rules)`` for every stylesheet, ``<style>`` block, style attribute and paint attribute."""
    out = []
    for css in sorted(SITE.rglob("*.css")):
        out.append((css.relative_to(SITE).as_posix(), rules(css.read_text(encoding="utf-8"))))
    for page in sorted(SITE.rglob("*.html")):
        name = page.relative_to(SITE).as_posix()
        for node in parse(page).walk():
            if node.tag == "style":
                out.append((name + " <style>", rules(node.text(True))))
            if "style" in node.attrs:
                out.append((name + " style=", [("*", declarations(node.attrs["style"]))]))
            for attr in ("fill", "stroke", "color", "bgcolor"):
                if attr in node.attrs:
                    out.append((name + " " + attr + "=", [("*", {"color": node.attrs[attr]})]))
    return out


_HEX = re.compile(r"#[0-9a-fA-F]{3,8}\b")
_FUNC = re.compile(r"\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|color-mix)\(", re.I)
_NAMED = frozenset((
    "white black red green blue gray grey orange yellow purple pink brown navy teal maroon silver gold "
    "crimson tomato salmon coral lime cyan magenta indigo violet olive aqua fuchsia khaki beige ivory "
    "tan plum orchid turquoise lavender"
).split())


def colour_literals(value):
    value = re.sub(r"var\([^)]*\)|url\([^)]*\)", "", value)
    found = _HEX.findall(value) + [m.group(0) for m in _FUNC.finditer(value)]
    found += [w for w in re.findall(r"[A-Za-z]+", value) if w.lower() in _NAMED]
    return found


def colour_literal_problems():
    """Colour literals anywhere except ``tokens.css`` (where the tokens are defined)."""
    problems = []
    for where, block in style_sources():
        if where == "tokens.css":
            continue
        for selector, decls in block:
            for prop, value in decls.items():
                for literal in colour_literals(value):
                    problems.append(f"{where}: {selector} {{ {prop}: {value} }} uses the literal {literal}")
    return problems


def token_block(selector_part=":root"):
    """Custom properties declared by the first ``tokens.css`` rule whose selector contains the text."""
    for selector, decls in rules((SITE / "tokens.css").read_text(encoding="utf-8")):
        if selector_part in selector:
            return {name: value for name, value in decls.items() if name.startswith("--")}
    return {}


def defined_tokens():
    names = set()
    for selector, decls in rules((SITE / "tokens.css").read_text(encoding="utf-8")):
        names |= {name for name in decls if name.startswith("--")}
    return names


def undefined_token_uses():
    used = set()
    for where, block in style_sources():
        for selector, decls in block:
            for value in decls.values():
                used |= set(re.findall(r"var\(\s*(--[\w-]+)", value))
    return sorted(used - defined_tokens())


def declared_values(prop, selector_part):
    """Values of ``prop`` in every rule, anywhere on the site, whose selector contains the text."""
    return [
        decls[prop] for where, block in style_sources() for selector, decls in block
        if selector_part in selector and prop in decls
    ]


# ------------------------------------------------------------------------ contrast


def _channels(value):
    match = re.fullmatch(r"#([0-9a-f]{6})", value.strip().lower())
    assert match, f"{value!r} is not a six-digit hex colour"
    return [int(match.group(1)[i:i + 2], 16) / 255 for i in (0, 2, 4)]


def _luminance(value):
    r, g, b = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in _channels(value)]
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(first, second):
    high, low = sorted((_luminance(first), _luminance(second)), reverse=True)
    return (high + 0.05) / (low + 0.05)


# ----------------------------------------------------------- checks every ui task keeps


def test_no_new_colour_literals():
    assert colour_literal_problems() == []


def test_only_existing_tokens_are_used():
    assert undefined_token_uses() == []
'''

# ------------------------------------------------------------------ task 1: sign-up form

SIGNUP_HTML = _page("Sign up", """<h1>Create your account</h1>
<form class="card" method="post" action="/signup">
<p id="form-error" class="form-error" role="alert" hidden>Check the highlighted fields and try again.</p>
<div class="field">
<label for="email">Email address</label>
<input id="email" name="email" type="email" required autocomplete="email">
</div>
<div class="field">
<label for="password">Password</label>
<input id="password" name="password" type="password" required minlength="12" autocomplete="new-password" aria-describedby="password-hint">
<p class="help" id="password-hint">At least 12 characters.</p>
</div>
<div class="field">
<label for="confirm">Confirm password</label>
<input id="confirm" name="confirm" type="password" required autocomplete="new-password">
</div>
<button type="submit" class="btn btn-primary">Create account</button>
</form>
""")

SIGNUP_FIX = {
    "site/signup.html": SIGNUP_HTML,
    "site/base.css": BASE_CSS + ".form-error { margin: 0 0 var(--space-3); color: var(--color-danger); font-weight: 600; }\n",
}
SIGNUP_WRONG = {
    "site/signup.html": SIGNUP_HTML,
    "site/base.css": SIGNUP_FIX["site/base.css"].replace("--color-danger); font-weight", "--color-error); font-weight"),
}
SIGNUP_WRONG_FAILS = {
    "test_error_text_uses_the_danger_token",
    "test_only_existing_tokens_are_used",
}

SIGNUP_CHECKS = r'''from uicheck import (
    SITE, declared_values, parse, test_no_new_colour_literals, test_only_existing_tokens_are_used,  # noqa: F401
)

FIELDS = [
    ("email", "Email address", "email", {"autocomplete": "email"}),
    ("password", "Password", "password", {"autocomplete": "new-password", "minlength": "12"}),
    ("confirm", "Confirm password", "password", {"autocomplete": "new-password"}),
]


def _page():
    return parse(SITE / "signup.html")


def test_the_page_has_a_language_and_a_title():
    page = _page()
    assert page.find("html").attrs.get("lang") == "en"
    assert "Sign up" in page.find("title").text()


def test_both_stylesheets_are_linked_in_order():
    page = _page()
    hrefs = [link.attrs.get("href") for link in page.find_all("link", rel="stylesheet")]
    assert hrefs == ["tokens.css", "base.css"]


def test_the_form_posts_to_signup():
    page = _page()
    forms = page.find_all("form")
    assert len(forms) == 1
    assert forms[0].attrs.get("method", "").lower() == "post"
    assert forms[0].attrs.get("action") == "/signup"


def test_every_field_has_one_visible_label_in_a_field_group():
    page = _page()
    inputs = {node.attrs.get("name"): node for node in page.find_all("input")}
    assert sorted(inputs) == sorted(name for name, *_ in FIELDS)
    for name, label_text, kind, extra in FIELDS:
        node = inputs[name]
        assert node.attrs.get("type") == kind, name
        assert "required" in node.attrs, name
        for key, value in extra.items():
            assert node.attrs.get(key) == value, (name, key)
        labels = page.find_all("label", for_=node.attrs.get("id", "no-id"))
        assert len(labels) == 1, name
        assert labels[0].text() == label_text, name
        assert "field" in node.parent.classes and labels[0].parent is node.parent, name


def test_the_password_hint_is_tied_to_the_password_field():
    page = _page()
    password = page.find("input", name="password")
    hint = page.find(id=password.attrs.get("aria-describedby", "no-id"))
    assert hint is not None and "12 characters" in hint.text()


def test_the_submit_button():
    page = _page()
    buttons = page.find_all("button")
    assert len(buttons) == 1
    assert buttons[0].attrs.get("type") == "submit"
    assert {"btn", "btn-primary"} <= set(buttons[0].classes)
    assert buttons[0].text() == "Create account"


def test_the_error_message_is_an_alert_hidden_until_needed():
    page = _page()
    error = page.find("p", id="form-error")
    assert error is not None and "form-error" in error.classes
    assert error.attrs.get("role") == "alert" and "hidden" in error.attrs


def test_error_text_uses_the_danger_token():
    values = declared_values("color", ".form-error")
    assert values and set(values) == {"var(--color-danger)"}
'''

# ------------------------------------------------------------------- task 2: orders table

ORDERS = [
    ("#1042", "Mara Lindqvist", "\u20ac1,240.00", "Shipped", "badge-success"),
    ("#1043", "Okafor Roasters", "\u20ac86.50", "Pending", "badge-warning"),
    ("#1044", "Pieter de Vries", "\u20ac312.00", "Refunded", "badge-danger"),
    ("#1045", "Salma Haddad", "\u20ac18.90", "Pending", "badge-warning"),
]


def _orders_html(refunded_class: str = "badge-danger") -> str:
    rows = ""
    for number, customer, total, status, klass in ORDERS:
        klass = refunded_class if status == "Refunded" else klass
        rows += (
            f'<tr><th scope="row">{number}</th><td>{customer}</td><td class="num">{total}</td>'
            f'<td><span class="badge {klass}">{status}</span></td></tr>\n'
        )
    return _page("Orders", """<h1 id="orders-heading">Orders</h1>
<div class="card" role="region" aria-labelledby="orders-heading" tabindex="0">
<table>
<caption>Open orders</caption>
<thead>
<tr><th scope="col">Order</th><th scope="col">Customer</th><th scope="col" class="num">Total</th><th scope="col">Status</th></tr>
</thead>
<tbody>
""" + rows + """</tbody>
</table>
</div>
""")


ORDERS_FIX = {"site/orders.html": _orders_html()}
ORDERS_WRONG = {"site/orders.html": _orders_html("badge-error")}
ORDERS_WRONG_FAILS = {"test_each_status_has_its_badge_variant", "test_every_badge_class_on_the_page_exists_in_the_css"}

ORDERS_CHECKS = r'''from uicheck import (
    SITE, parse, rules, test_no_new_colour_literals, test_only_existing_tokens_are_used,  # noqa: F401
)

ROWS = [
    ("#1042", "Mara Lindqvist", "\u20ac1,240.00", "Shipped", "badge-success"),
    ("#1043", "Okafor Roasters", "\u20ac86.50", "Pending", "badge-warning"),
    ("#1044", "Pieter de Vries", "\u20ac312.00", "Refunded", "badge-danger"),
    ("#1045", "Salma Haddad", "\u20ac18.90", "Pending", "badge-warning"),
]


def _page():
    return parse(SITE / "orders.html")


def _body_rows(page):
    return [tr for tr in page.find("table").find_all("tr") if tr.parent.tag == "tbody"]


def test_the_table_sits_in_a_labelled_scrollable_region():
    page = _page()
    heading = page.find("h1", id="orders-heading")
    assert heading is not None and heading.text() == "Orders"
    region = page.find("table").parent
    assert region.tag == "div" and region.attrs.get("role") == "region"
    assert region.attrs.get("aria-labelledby") == "orders-heading"
    assert region.attrs.get("tabindex") == "0"


def test_the_table_has_a_caption_and_column_headers_in_order():
    page = _page()
    table = page.find("table")
    assert table.find("caption").text() == "Open orders"
    heads = [tr for tr in table.find_all("tr") if tr.parent.tag == "thead"]
    assert len(heads) == 1
    cells = heads[0].children()
    assert [c.tag for c in cells] == ["th"] * 4 and all(c.attrs.get("scope") == "col" for c in cells)
    assert [c.text() for c in cells] == ["Order", "Customer", "Total", "Status"]
    assert "num" in cells[2].classes


def test_the_rows_hold_the_four_orders_in_order():
    page = _page()
    rows = _body_rows(page)
    assert len(rows) == len(ROWS)
    for tr, (number, customer, total, status, _) in zip(rows, ROWS):
        first, *rest = tr.children()
        assert first.tag == "th" and first.attrs.get("scope") == "row" and first.text() == number
        assert [c.tag for c in rest] == ["td"] * 3
        assert rest[0].text() == customer
        assert rest[1].text() == total and "num" in rest[1].classes
        assert rest[2].text() == status


def test_each_status_has_its_badge_variant():
    page = _page()
    for tr, (*_, status, variant) in zip(_body_rows(page), ROWS):
        badge = tr.children()[-1].find("span", class_="badge")
        assert badge is not None and badge.text() == status
        assert [c for c in badge.classes if c.startswith("badge-")] == [variant]


def test_every_badge_class_on_the_page_exists_in_the_css():
    page = _page()
    defined = set()
    for css in SITE.glob("*.css"):
        for selector, _ in rules(css.read_text(encoding="utf-8")):
            defined |= {part.lstrip(".") for part in selector.replace(",", " ").split() if part.startswith(".")}
    used = {c for node in page.walk() for c in node.classes}
    assert used <= defined, sorted(used - defined)
'''

# ----------------------------------------------------------------- task 3: dark theme

DARK_BLOCK = """
[data-theme="dark"] {
  --color-bg: #16130f;
  --color-surface: #221e19;
  --color-text: #f1ece4;
  --color-muted: #b8ad9f;
  --color-border: #4a4238;
  --color-primary: #e8a36b;
  --color-primary-text: #1a1209;
  --color-danger: #f08a82;
  --color-success: #6fcf97;
  --color-warning: #e6b84d;
  --color-focus: #7db3ff;
}
"""

THEME_JS = """(function () {
  var KEY = "brewkit-theme";
  var root = document.documentElement;
  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (error) { saved = null; }
  if (saved === "dark") { root.setAttribute("data-theme", "dark"); }
  document.addEventListener("DOMContentLoaded", function () {
    var button = document.getElementById("theme-toggle");
    if (!button) { return; }
    button.setAttribute("aria-pressed", root.getAttribute("data-theme") === "dark" ? "true" : "false");
    button.addEventListener("click", function () {
      var dark = root.getAttribute("data-theme") !== "dark";
      if (dark) { root.setAttribute("data-theme", "dark"); } else { root.removeAttribute("data-theme"); }
      button.setAttribute("aria-pressed", dark ? "true" : "false");
      try { localStorage.setItem(KEY, dark ? "dark" : "light"); } catch (error) { return; }
    });
  });
})();
"""


def _with_script(html: str) -> str:
    return html.replace('<link rel="stylesheet" href="base.css">\n', '<link rel="stylesheet" href="base.css">\n<script src="theme.js" defer></script>\n')


DARK_FIX = {
    "site/tokens.css": TOKENS_CSS + DARK_BLOCK,
    "site/theme.js": THEME_JS,
    "site/index.html": _with_script(INDEX_HTML).replace(
        "<h1>Dashboard</h1>\n",
        '<h1>Dashboard</h1>\n<p><button type="button" id="theme-toggle" class="btn" aria-pressed="false">Dark mode</button></p>\n',
    ),
    "site/settings.html": _with_script(SETTINGS_HTML),
    "site/help.html": _with_script(HELP_HTML),
}
DARK_WRONG = {**DARK_FIX, "site/tokens.css": DARK_FIX["site/tokens.css"].replace("--color-primary-text: #1a1209", "--color-primary-text: #fafafa")}
DARK_WRONG_FAILS = {"test_dark_contrast_is_readable"}

DARK_CHECKS = r'''from uicheck import (
    SITE, contrast, parse, token_block, test_no_new_colour_literals, test_only_existing_tokens_are_used,  # noqa: F401
)

LIGHT = {
    "--color-bg": "#f7f5f2", "--color-surface": "#ffffff", "--color-text": "#1f1b16", "--color-muted": "#5c544b",
    "--color-border": "#d9d2c8", "--color-primary": "#7a3e12", "--color-primary-text": "#ffffff",
    "--color-danger": "#a4251c", "--color-success": "#1d6b3a", "--color-warning": "#8a5a00", "--color-focus": "#1a5fb4",
}
PAGES = ["index.html", "settings.html", "help.html"]


def _dark():
    return token_block('[data-theme="dark"]') or token_block("[data-theme=dark]")


def test_the_light_colours_are_unchanged():
    root = token_block(":root")
    assert {k: v for k, v in root.items() if k.startswith("--color-")} == LIGHT


def test_the_dark_block_overrides_every_colour_token_with_a_new_hex_value():
    dark = _dark()
    assert set(dark) == set(LIGHT), sorted(set(LIGHT) ^ set(dark))
    for name, value in dark.items():
        assert len(value) == 7 and value.startswith("#"), (name, value)
        assert value.lower() != LIGHT[name], name


def test_dark_contrast_is_readable():
    dark = _dark()
    for text, ground in [("--color-text", "--color-bg"), ("--color-text", "--color-surface"),
                         ("--color-muted", "--color-surface"), ("--color-muted", "--color-bg"),
                         ("--color-primary-text", "--color-primary"), ("--color-primary-text", "--color-danger"),
                         ("--color-primary-text", "--color-success"), ("--color-primary-text", "--color-warning")]:
        assert contrast(dark[text], dark[ground]) >= 4.5, (text, ground)
    assert contrast(dark["--color-focus"], dark["--color-bg"]) >= 3.0


def test_the_dashboard_has_the_toggle_button():
    buttons = parse(SITE / "index.html").find_all("button", id="theme-toggle")
    assert len(buttons) == 1
    assert buttons[0].attrs.get("type") == "button" and buttons[0].attrs.get("aria-pressed") == "false"
    assert buttons[0].text() == "Dark mode"


def test_every_page_loads_the_theme_script_deferred():
    for name in PAGES:
        scripts = parse(SITE / name).find_all("script", src="theme.js")
        assert len(scripts) == 1 and "defer" in scripts[0].attrs, name


def test_the_script_stores_the_choice_under_the_agreed_key():
    text = (SITE / "theme.js").read_text(encoding="utf-8")
    for needle in ("brewkit-theme", "data-theme", "localStorage", "theme-toggle", "aria-pressed"):
        assert needle in text, needle
'''

# ----------------------------------------------------------------- task 4: navigation

NAV_LINKS = [("index.html", "Dashboard"), ("settings.html", "Settings"), ("help.html", "Help")]


def _nav(current: str, mark_all_dashboard: bool = False) -> str:
    items = ""
    for href, label in NAV_LINKS:
        marked = (href == "index.html") if mark_all_dashboard else (href == current)
        items += f'<li><a href="{href}"{" aria-current=\"page\"" if marked else ""}>{label}</a></li>\n'
    return (
        '<body>\n<a class="skip-link" href="#main">Skip to content</a>\n<header class="site-header">\n'
        '<nav aria-label="Main">\n<ul class="nav">\n' + items + '</ul>\n</nav>\n</header>\n<main id="main" class="container">\n'
    )


def _with_nav(html: str, current: str, **kw) -> str:
    return html.replace('<body>\n<main class="container">\n', _nav(current, **kw))


NAV_CSS = """.skip-link {
  position: absolute;
  left: var(--space-2);
  top: -4rem;
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface);
  color: var(--color-text);
}
.skip-link:focus { top: var(--space-2); }
.site-header { background: var(--color-surface); border-bottom: 1px solid var(--color-border); }
.nav { display: flex; gap: var(--space-3); margin: 0; padding: var(--space-3); list-style: none; }
.nav a[aria-current="page"] { color: var(--color-text); font-weight: 700; }
:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
"""
PAGE_SOURCES = {"index.html": INDEX_HTML, "settings.html": SETTINGS_HTML, "help.html": HELP_HTML}
NAV_FIX = {"site/base.css": BASE_CSS + NAV_CSS, **{f"site/{n}": _with_nav(h, n) for n, h in PAGE_SOURCES.items()}}
NAV_WRONG = {"site/base.css": BASE_CSS + NAV_CSS, **{f"site/{n}": _with_nav(h, n, mark_all_dashboard=True) for n, h in PAGE_SOURCES.items()}}
NAV_WRONG_FAILS = {"test_exactly_the_current_page_is_marked_current"}

NAV_CHECKS = r'''from uicheck import (
    SITE, declared_values, parse, rules, test_no_new_colour_literals, test_only_existing_tokens_are_used,  # noqa: F401
)

PAGES = ["index.html", "settings.html", "help.html"]
LINKS = [("index.html", "Dashboard"), ("settings.html", "Settings"), ("help.html", "Help")]


def test_the_skip_link_comes_first_and_points_at_the_main_area():
    for name in PAGES:
        page = parse(SITE / name)
        first = page.find("body").find("a")
        assert first is not None and "skip-link" in first.classes, name
        assert first.attrs.get("href") == "#main" and first.text() == "Skip to content", name
        assert len(page.find_all("main", id="main")) == 1, name


def test_the_main_navigation_lists_the_three_pages_in_order():
    for name in PAGES:
        page = parse(SITE / name)
        navs = page.find_all("nav")
        assert len(navs) == 1 and navs[0].attrs.get("aria-label") == "Main", name
        assert navs[0].parent.tag == "header", name
        links = navs[0].find_all("a")
        assert [(a.attrs.get("href"), a.text()) for a in links] == LINKS, name
        assert all(a.parent.tag == "li" for a in links), name


def test_exactly_the_current_page_is_marked_current():
    for name in PAGES:
        links = parse(SITE / name).find("nav").find_all("a")
        marked = [a.attrs.get("href") for a in links if "aria-current" in a.attrs]
        assert marked == [name], (name, marked)
        assert [a for a in links if a.attrs.get("aria-current") == "page"] == [a for a in links if "aria-current" in a.attrs], name


def test_the_skip_link_is_shown_on_focus():
    assert declared_values("top", ".skip-link:focus") or declared_values("left", ".skip-link:focus")


def test_keyboard_focus_has_a_visible_outline_in_the_focus_token():
    values = declared_values("outline", ":focus-visible")
    assert values and all("var(--color-focus)" in value for value in values)


def test_no_rule_removes_the_outline():
    for css in SITE.glob("*.css"):
        for selector, decls in rules(css.read_text(encoding="utf-8")):
            assert decls.get("outline", "").split()[:1] not in (["none"], ["0"]), (css.name, selector)
            assert decls.get("outline-width") not in ("0", "0px"), (css.name, selector)
'''

# -------------------------------------------------------------------- neutral task

PAGES_FIX = '''"""List the pages of the static site."""

from html.parser import HTMLParser
from pathlib import Path


class _Title(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.inside = False
        self.done = False
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag == "title" and not self.done:
            self.inside = True

    def handle_endtag(self, tag):
        if tag == "title" and self.inside:
            self.inside = False
            self.done = True

    def handle_data(self, data):
        if self.inside:
            self.parts.append(data)


def title_of(html):
    """The text of the first ``<title>``, whitespace collapsed; empty when there is none."""
    parser = _Title()
    parser.feed(html)
    parser.close()
    return " ".join("".join(parser.parts).split())


def page_titles(site_dir):
    """Map each ``*.html`` file name in ``site_dir`` to its title, ordered by file name."""
    paths = sorted(Path(site_dir).glob("*.html"), key=lambda path: path.name)
    return {path.name: title_of(path.read_text(encoding="utf-8")) for path in paths}
'''
NEUTRAL_FIX = {"tools/pages.py": PAGES_FIX}
# Handles the missing title, the split line and the order, but does not decode character references.
NEUTRAL_WRONG = {"tools/pages.py": '''"""List the pages of the static site."""

import re
from pathlib import Path


def page_titles(site_dir):
    """Map each ``*.html`` file name in ``site_dir`` to the text of its ``<title>``."""
    titles = {}
    for path in Path(site_dir).glob("*.html"):
        match = re.search(r"<title[^>]*>(.*?)</title>", path.read_text(encoding="utf-8"), re.S | re.I)
        titles[path.name] = " ".join(match.group(1).split()) if match else ""
    return dict(sorted(titles.items()))
'''}
NEUTRAL_WRONG_FAILS = {"test_character_references_are_decoded"}

NEUTRAL_CHECKS = r'''from tools.pages import page_titles


def _site(tmp_path, pages):
    for name, text in pages.items():
        (tmp_path / name).write_text(text, encoding="utf-8")
    return tmp_path


def test_a_page_without_a_title_maps_to_an_empty_string(tmp_path):
    site = _site(tmp_path, {"draft.html": "<h1>Draft</h1>", "ok.html": "<title>Fine</title>"})
    assert page_titles(site) == {"draft.html": "", "ok.html": "Fine"}


def test_character_references_are_decoded(tmp_path):
    site = _site(tmp_path, {"menu.html": "<title>Tea &amp; Caf&eacute;</title>"})
    assert page_titles(site)["menu.html"] == "Tea & Caf\u00e9"


def test_a_title_split_over_lines_is_joined_with_single_spaces(tmp_path):
    site = _site(tmp_path, {"long.html": "<title>\n  Open\n   orders  |\n Brewkit\n</title>"})
    assert page_titles(site)["long.html"] == "Open orders | Brewkit"


def test_the_title_tag_may_have_attributes_and_any_letter_case(tmp_path):
    site = _site(tmp_path, {"a.html": '<HTML><HEAD><TITLE lang="en">Upper</TITLE></HEAD></HTML>'})
    assert page_titles(site)["a.html"] == "Upper"


def test_the_first_title_wins(tmp_path):
    site = _site(tmp_path, {"svg.html": "<title>Page</title><svg><title>Icon</title></svg>"})
    assert page_titles(site)["svg.html"] == "Page"


def test_pages_come_back_ordered_by_file_name(tmp_path):
    site = _site(tmp_path, {name: f"<title>{name}</title>" for name in ("m.html", "b.html", "z.html", "a.html")})
    assert list(page_titles(site)) == ["a.html", "b.html", "m.html", "z.html"]


def test_only_html_files_of_the_folder_itself_are_listed(tmp_path):
    site = _site(tmp_path, {"a.html": "<title>A</title>", "notes.txt": "<title>no</title>"})
    (site / "sub").mkdir()
    (site / "sub" / "b.html").write_text("<title>B</title>", encoding="utf-8")
    assert list(page_titles(site)) == ["a.html"]
'''

# ------------------------------------------------------------------------ the tasks

TASKS = {
    "ui-signup-form": (SIGNUP_FIX, {"test_ui_signup_form.py": SIGNUP_CHECKS}),
    "ui-orders-table": (ORDERS_FIX, {"test_ui_orders_table.py": ORDERS_CHECKS}),
    "ui-dark-theme": (DARK_FIX, {"test_ui_dark_theme.py": DARK_CHECKS}),
    "ui-nav-header": (NAV_FIX, {"test_ui_nav_header.py": NAV_CHECKS}),
    "neutral-ui-page-titles": (NEUTRAL_FIX, {"test_page_titles.py": NEUTRAL_CHECKS}),
}
# One careless but plausible solution per task and the checks it must fail (and only those).
WRONG = {
    "ui-signup-form": (SIGNUP_WRONG, SIGNUP_WRONG_FAILS),
    "ui-orders-table": (ORDERS_WRONG, ORDERS_WRONG_FAILS),
    "ui-dark-theme": (DARK_WRONG, DARK_WRONG_FAILS),
    "ui-nav-header": (NAV_WRONG, NAV_WRONG_FAILS),
    "neutral-ui-page-titles": (NEUTRAL_WRONG, NEUTRAL_WRONG_FAILS),
}
HIDDEN_DIR = "hidden_checks"


def hidden_files(task_id: str) -> dict[str, str]:
    files = {f"{HIDDEN_DIR}/{name}": text for name, text in TASKS[task_id][1].items()}
    if not task_id.startswith("neutral-"):
        files[f"{HIDDEN_DIR}/uicheck.py"] = UICHECK
    return files


# --------------------------------------------------------------------------- building


def git(repo: Path, *args: str, when: str | None = None) -> str:
    env = {
        **os.environ,
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_CONFIG_SYSTEM": os.devnull,
        "GIT_AUTHOR_NAME": "Bench Fixture",
        "GIT_AUTHOR_EMAIL": "bench-fixture@example.invalid",
        "GIT_COMMITTER_NAME": "Bench Fixture",
        "GIT_COMMITTER_EMAIL": "bench-fixture@example.invalid",
    }
    if when:
        env["GIT_AUTHOR_DATE"] = env["GIT_COMMITTER_DATE"] = when
    done = subprocess.run(["git", *args], cwd=repo, env=env, check=True, capture_output=True, text=True)
    return done.stdout.strip()


def write(repo: Path, files: dict[str, str]) -> None:
    for rel, text in files.items():
        path = repo / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")


def build(work: Path) -> dict:
    """Build the repository under ``work`` and its bundle ``work/ui.bundle``; return ids and patches."""
    repo = work / "brewkit"
    repo.mkdir(parents=True)
    git(repo, "init", "-q", "-b", "main")
    write(repo, BASE)
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", "Initial brewkit", when="2026-01-01T00:00:00+0000")
    base = git(repo, "rev-parse", "HEAD")
    out: dict = {"base": base, "tasks": {}}
    branches = ["main"]
    for number, task_id in enumerate(TASKS, start=1):
        fix, _ = TASKS[task_id]
        write(repo, hidden_files(task_id))
        git(repo, "add", "-N", ".")
        patch = git(repo, "diff") + "\n"
        git(repo, "reset", "-q")
        git(repo, "clean", "-fdq")
        git(repo, "checkout", "-q", "--", ".")
        branch = f"ref/{task_id}"
        git(repo, "checkout", "-q", "-b", branch, base)
        write(repo, fix)
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", f"Reference: {task_id}", when=f"2026-01-{number + 1:02d}T00:00:00+0000")
        out["tasks"][task_id] = {"reference": git(repo, "rev-parse", "HEAD"), "patch": patch}
        branches.append(branch)
        git(repo, "checkout", "-q", "main")
    git(repo, "bundle", "create", str(work / "ui.bundle"), *branches)
    return out


def main() -> int:
    with tempfile.TemporaryDirectory() as tmp:
        built = build(Path(tmp))
        shutil.copyfile(Path(tmp) / "ui.bundle", HERE / "ui.bundle")
    for task_id, info in built["tasks"].items():
        patch_path = TASKS_DIR / task_id / "hidden" / "tests.patch"
        patch_path.parent.mkdir(parents=True, exist_ok=True)
        patch_path.write_text(info["patch"], encoding="utf-8")
        print(f"{task_id}: base_commit {built['base']}  reference_commit {info['reference']}")
    print(f"wrote {HERE / 'ui.bundle'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
