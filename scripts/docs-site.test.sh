#!/usr/bin/env bash
# Guard privacy in published guides and local links in the installed reference.
# Consumer pages must resolve all their local links within the shipped docs.
# Guard rendering regressions, install commands and the editable guide images too.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
python3 - "$root" <<'PY'
import hashlib
import json
from pathlib import Path
import re
import sys

root = Path(sys.argv[1])
docs = root / "docs"
config = (docs / "_config.yml").read_text()
errors = []

def require(ok, message):
    if not ok:
        errors.append(message)

excluded_files = {"README.md", "acceptance-report-template.md", "public-cutover.md"}
published = []
for page in sorted(docs.rglob("*.md")):
    rel = page.relative_to(docs).as_posix()
    if rel in excluded_files or rel.startswith("acceptance/"):
        continue
    published.append((rel, page))

# Pages placed under "Project & maintainers" may carry real tracking IDs.
maintainer_pages = {"project.md"}
for block in re.split(r"(?m)^  - scope:\n", config.split("defaults:\n", 1)[-1]):
    path_match = re.search(r"(?m)^      path: \"?(.*?)\"?$", block)
    if path_match and re.search(r"(?m)^      parent: \"?Project & maintainers\"?\s*$", block):
        maintainer_pages.add(path_match.group(1))

# Real tracking IDs belong only on Project & maintainers pages. Placeholders in
# samples stay; anything else that looks like a Bead or task ID, a weakness code
# or a design decision number is a leak of internal planning.
placeholder_ids = {"SPEC-x", "SPEC-xx", "SPEC-xxx", "SPEC-yyy", "SPEC-abc", "SPEC-abc123", "TASK-ID"}
real_id = re.compile(r"\b(?:SPEC-[0-9a-z]{2,}|TASK-[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)\b")
internal_ref = re.compile(r"\b(?:W[0-9]{1,2}\b|[Dd]esign [Dd]ecision \d+|Decision \d+\b)")
email = re.compile(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", re.I)
# The owner's surname must not exist anywhere in the repository, including in
# this guard: each published word is hashed and compared against this constant
# hex digest of the lowercased surname, so the name is never spelled out.
owner_surname_digest = "d6627d040cd79d6f6843ef39994bd931c9bf0e4d925db3e629b4f53204fbbd96"
link_re = re.compile(r"(?<!!)\[([^\]]+)\]\(([^)\s]+)(?:\s+[^)]*)?\)")
for rel, page in published:
    text = page.read_text()
    # Kramdown treats a placeholder starting a continuation line as a raw HTML block.
    # Headings and links in the rest of the page can then disappear without a build error.
    require(not re.search(r"(?m)^ {0,3}<[a-zA-Z][\w-]*>[^\n]*`", text),
            f"keep inline command placeholders off the start of a line in {rel}")
    require(not re.search(r"\[[^\[\]\n]+\n[^\[\]\n]+\]\([^)]*\.md(?:#|\))", text),
            f"keep relative Markdown link labels on one line in {rel}")
    if rel not in maintainer_pages:
        for found in real_id.findall(text):
            require(found in placeholder_ids, f"real tracking ID {found} in published page {rel}")
        for found in internal_ref.findall(text):
            require(False, f"internal planning reference {found!r} in published page {rel}")
    privacy_text = text.replace("git@github.com:", "git-at-github.com:")
    require(not email.search(privacy_text), f"email address in published page {rel}")
    require(not any(hashlib.sha256(word.lower().encode()).hexdigest() == owner_surname_digest
                    for word in re.findall(r"\w+", text)),
            f"owner surname in published page {rel}")

    # The consumer-copied link check.
    for label, target in link_re.findall(text):
        target = target.split("#", 1)[0].split("?", 1)[0]
        if not target or re.match(r"(?i)^(https?:|mailto:|tel:|javascript:)", target):
            continue
        if target.startswith("/"):
            target_path = docs / target.lstrip("/").removeprefix("nogging/")
        else:
            require(not target.startswith("../"), f"consumer-copied page {rel} links outside docs/: {target}")
            target_path = (page.parent / target).resolve()
        require(target_path.is_relative_to(docs.resolve()), f"published link escapes docs/ from {rel}: {target}")
        if target_path.suffix.lower() == ".md":
            rel_target = target_path.relative_to(docs.resolve()).as_posix() if target_path.is_relative_to(docs.resolve()) else ""
            require(target_path.exists(), f"published link from {rel} points to missing page: {target}")
            require(rel_target not in excluded_files and not rel_target.startswith("acceptance/"),
                    f"published link from {rel} points to excluded file: {target}")
        elif target_path.suffix:
            require(target_path.exists(), f"published link from {rel} points to missing asset: {target}")

# A pin can be correct while flags differ between the three copyable examples.
install = (docs / "_data/install.yml").read_text()
for key in ("bootstrap", "init"):
    command = re.search(rf"^{key}: (.+)$", install, re.M)
    for page in (root / "README.md", docs / "installation.md"):
        require(command and command[1] in page.read_text().splitlines(),
                f"{page.name} must show the exact {key} command from install.yml")

# The guide diagrams (maintainers/diagrams/README.md): the owner-supplied originals stay
# byte for byte, every editable source has its rendered asset at 2x, current surfaces point at the
# corrected assets only and every image and full-size target exists.
original_digests = {
    "nogging-quick-start.png": "b18dca650e92be3274d24897413a26ce2638728ba20c34b53a82381819eeb31f",
    "nogging-daily-workflow.png": "02ccd87d864e0a65851a54e3eddf0ed49cf3170b8e72e075f536cde5ba0804a9",
    "nogging-communication-model.png": "a30fcca240726d8c88df12cdea16664fccaae9fed86e0b5f7ddade56acf38d85",
    "nogging-tool-map.png": "77a62321c523baa53bdc81203ae549413896e8448782b8c64f8b0622e5569fa7",
}
for name, digest in original_digests.items():
    original = docs / "brand" / name
    require(original.exists() and hashlib.sha256(original.read_bytes()).hexdigest() == digest,
            f"original diagram docs/brand/{name} was changed or removed")
diagram_names = ["quick-start", "daily-workflow", "communication-model", "tool-map", "t3-workflow"]
sources = root / "maintainers/diagrams"
manifest = json.loads((sources / "rendered.json").read_text())
expected = {sources / "render.mjs", *(docs / "assets/fonts").glob("poppins-latin-*-normal.woff2"),
            *sources.glob("*.svg"), *(docs / "brand").glob("guide-*.png")}
require(set(diagram_names) == {s.stem for s in sources.glob("*.svg")}, "register all guide diagrams")
require(set(manifest) == {str(p.relative_to(root)) for p in expected}, "render manifest is incomplete")
for path in expected:
    require(hashlib.sha256(path.read_bytes()).hexdigest() == manifest.get(str(path.relative_to(root))),
            f"{path.name} changed: run node maintainers/diagrams/render.mjs")
diagram_size = {}
for name in diagram_names:
    source = root / "maintainers" / "diagrams" / f"{name}.svg"
    rendered = docs / "brand" / f"guide-{name}.png"
    require(source.exists() and rendered.exists(), f"diagram {name} needs both {source.relative_to(root)} and {rendered.relative_to(root)}")
    if not (source.exists() and rendered.exists()):
        continue
    svg = source.read_text()
    size = re.search(r'<svg[^>]* width="(\d+)" height="(\d+)"', svg)
    require(size is not None and "<title" in svg and "<desc" in svg, f"{source.name} needs a size, a title and a description")
    require(not re.search(r"<script|<image|<foreignObject|@import|@font-face|href=|url\(\s*['\"]?https?:", svg),
            f"{source.name} must be self-contained: no script, image, remote reference or embedded font")
    require(not re.search(r"v\d+\.\d+\.\d+|github:JoMe92/nogging#v", svg), f"{source.name} states a release pin; pins belong in the guide text")
    png = rendered.read_bytes()
    require(png[:8] == b"\x89PNG\r\n\x1a\n", f"{rendered.name} is not a PNG")
    if size and png[:8] == b"\x89PNG\r\n\x1a\n":
        width, height = int.from_bytes(png[16:20], "big"), int.from_bytes(png[20:24], "big")
        diagram_size[rendered.name] = (int(size.group(1)), int(size.group(2)))
        require((width, height) == (2 * int(size.group(1)), 2 * int(size.group(2))),
                f"{rendered.name} is {width}x{height}; its source calls for 2x {size.group(1)}x{size.group(2)}")
stale = re.compile("|".join(re.escape(n) for n in original_digests))
current_surfaces = [root / "README.md"] + [p for p in sorted(docs.rglob("*")) if p.is_file()
                    and p.suffix in {".md", ".html", ".yml"} and "acceptance" not in p.relative_to(docs).parts]
image_ref = re.compile(r"""(?:src|href)=["']([^"']*brand/guide-[\w-]+\.png)["']|\]\(([^)\s]*brand/guide-[\w-]+\.png)\)""")
# Fixtures: the checks above reject an outdated reference and find both link spellings.
require(stale.search("![x](docs/brand/nogging-tool-map.png)"), "the outdated-reference check no longer matches an original diagram")
require(not stale.search("![x](docs/brand/guide-tool-map.png)"), "the outdated-reference check rejects a corrected diagram")
require([m.group(1) or m.group(2) for m in image_ref.finditer('<img src="/brand/guide-tool-map.png"> [![a](docs/brand/guide-quick-start.png)](docs/brand/guide-quick-start.png)')]
        == ["/brand/guide-tool-map.png", "docs/brand/guide-quick-start.png", "docs/brand/guide-quick-start.png"],
        "the diagram link check misses an HTML or Markdown image or its full-size link")
for page in current_surfaces:
    text = page.read_text()
    label = page.relative_to(root).as_posix()
    require(not stale.search(text), f"{label} still references an outdated original diagram")
    for match in image_ref.finditer(text):
        target = match.group(1) or match.group(2)
        require((docs / "brand" / target.rsplit("/", 1)[-1]).exists(), f"{label} points at a missing diagram {target}")
guide = (docs / "guide-diagrams.md").read_text()
for name in diagram_names:
    asset = f"brand/guide-{name}.png"
    require(re.search(r"\[!\[[^\]]{40,}\]\(" + re.escape(asset) + r"\)\]\(" + re.escape(asset) + r"\)", guide),
            f"docs/guide-diagrams.md needs described, linked image {asset}")
home = (docs / "_layouts" / "home.html").read_text()
for name in ("communication-model", "daily-workflow"):
    found = re.search(r'<img src="\{\{ \'/brand/guide-' + name + r'\.png\' \| relative_url \}\}" width="(\d+)" height="(\d+)"[^>]* alt="[^"]{40,}"', home)
    require(found is not None and (int(found.group(1)), int(found.group(2))) == diagram_size.get(f"guide-{name}.png"),
            f"home.html shows guide-{name}.png without matching size and alt text")

# t3-remove-console (TASK-T3R-010): no page links to a Console or dashboard page or to a security
# model heading that left with them.
def slug(heading):
    return re.sub(r"[^\w\- ]", "", heading.strip().lower()).replace(" ", "-")
security_anchors = {slug(h) for h in re.findall(r"^#+ (.+)$", (docs / "security-model.md").read_text(), re.M)}
removed_pages = ("console", "console-api", "console-design-system", "dashboard")
for name in removed_pages:
    require(not (docs / f"{name}.md").exists(), f"docs/{name}.md is back")
for page in sorted(docs.rglob("*.md")) + [docs.parent / "README.md"]:
    body = page.read_text()
    for name in removed_pages:
        require(not re.search(r"\]\((?:[\w./-]*/)?" + re.escape(name) + r"\.md[#)]", body),
                f"{page.name} links to the removed page {name}.md")
    for anchor in re.findall(r"\]\((?:[\w./-]*/)?security-model\.md#([\w-]+)\)", body):
        if page.name != "security-model.md" and ("console" in anchor or "dashboard" in anchor):
            require(anchor in security_anchors, f"{page.name} links to removed heading security-model.md#{anchor}")

if errors:
    for error in errors:
        print(f"FAIL: {error}", file=sys.stderr)
    raise SystemExit(1)
print(f"PASS: {len(published)} published Markdown pages keep the privacy block and the consumer-copied links; {len(diagram_names)} guide diagrams verified")
PY
