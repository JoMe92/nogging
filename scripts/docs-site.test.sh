#!/usr/bin/env bash
# The published docs keep two contracts (test-slimming Decision 7): the privacy
# block (no private addresses, no owner surname, no real tracking IDs outside
# the maintainer pages) and the consumer-copied link check (a page copied into a
# consumer repository links only inside docs/, and every local link resolves).
# Site cosmetics (theme, colours, descriptions, landing copy) are not tested.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
python3 - "$root" <<'PY'
import hashlib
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

if errors:
    for error in errors:
        print(f"FAIL: {error}", file=sys.stderr)
    raise SystemExit(1)
print(f"PASS: {len(published)} published Markdown pages keep the privacy block and the consumer-copied links")
PY
