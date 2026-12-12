"""`nogg planner source`: the planning chat's project chooser for source excerpts
(console-product-workspace TASK-NCW-010, design §3).

The Console asks for a directory listing or a numbered line range of one tracked file at the
canonical checkout's HEAD, and attaches what comes back as quoted evidence labelled with that
commit. It reads Git objects only (`ls-tree`, `cat-file`), never the working tree, never a path
outside the repository, never a link or a submodule, and never the private paths the planner's own
readers (planner_pi_readers.ts) refuse. Everything returned is bounded and scrubbed of secret
shapes; the module itself runs nothing but the injected `git`.
"""
from __future__ import annotations

import re
from typing import Any, Callable

LIMITS = {"entries": 300, "lines": 400, "read_bytes": 1024 * 1024, "text_chars": 48 * 1024, "path_chars": 300}
# The same private paths planner_pi_readers.ts never reads.
DENIED = [re.compile(p, re.I if i in (0, 1, 2, 6) else 0) for i, p in enumerate((
    r"(^|/)\.env(\.|$)", r"\.(pem|key|p12|pfx|keystore)$", r"(^|/)id_(rsa|dsa|ecdsa|ed25519)",
    r"(^|/)\.git(/|$)", r"(^|/)\.nogging/state(/|$)", r"(^|/)\.beads(/|$)", r"(^|/)(credentials|secrets?)(\.|/|$)"))]
COMMIT = re.compile(r"^[0-9a-f]{40}([0-9a-f]{24})?$")
_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f‪-‮⁦-⁩]")


class Refused(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def check_path(raw: Any, allow_empty: bool) -> str:
    """A repository-relative path the chooser accepts, or Refused."""
    path = raw.strip() if isinstance(raw, str) else ""
    path = re.sub(r"^\./+", "", path).rstrip("/")
    if not path:
        if allow_empty:
            return ""
        raise Refused("bad_path", "name a path in the project")
    if (len(path) > LIMITS["path_chars"] or "\\" in path or re.search(r"[\x00-\x1f]", path) or path.startswith("/")
            or any(part in ("", ".", "..") for part in path.split("/"))):
        raise Refused("bad_path", "only a plain path inside the project can be read")
    if any(rule.search(path) for rule in DENIED):
        raise Refused("private_path", "that path is private and is never read by the planner")
    return path


def read_source(git: Callable[[list[str]], tuple[int, bytes]], commit: str, raw_path: Any,
                start: Any = None, count: Any = None, scrub: Callable[[str], str] = lambda s: s) -> dict[str, Any]:
    """A directory's entries or a file's numbered lines at `commit`. `git(args)` returns
    (status, stdout bytes) of one `git` call in the canonical checkout."""
    if not COMMIT.match(commit or ""):
        raise Refused("unavailable", "the project has no commit to read")
    path = check_path(raw_path, True)
    spec = f"{commit}:{path}" if path else f"{commit}^{{tree}}"
    status, kind = git(["cat-file", "-t", spec])
    kind = kind.decode("ascii", "replace").strip() if status == 0 else ""
    if kind == "tree":
        status, out = git(["ls-tree", "-z", spec])
        if status != 0:
            raise Refused("not_found", "no such directory at this commit")
        entries = []
        for row in out.split(b"\0"):
            if not row:
                continue
            meta, _, name = row.partition(b"\t")
            mode, otype = meta.split(b" ")[:2]
            name = name.decode("utf-8", "replace")
            full = f"{path}/{name}" if path else name
            # Links (120000) and submodules (160000) are never offered.
            if mode in (b"120000", b"160000") or _CONTROL.search(name):
                continue
            try:
                check_path(full, False)
            except Refused:
                continue
            entries.append({"name": name, "path": full, "tree": otype == b"tree"})
        shown = entries[:LIMITS["entries"]]
        return {"commit": commit, "path": path, "kind": "tree", "entries": shown, "more": len(entries) - len(shown)}
    if kind != "blob" or not path:
        raise Refused("not_found", "no such file at this commit")
    parent, _, name = path.rpartition("/")
    status, out = git(["ls-tree", "-z", f"{commit}:{parent}" if parent else commit, "--", name])
    if status != 0 or not out or out.split(b" ")[0] in (b"120000", b"160000"):
        raise Refused("not_text", "that entry is a link or a submodule, not a file")
    status, size = git(["cat-file", "-s", spec])
    if status != 0 or int(size.strip() or b"0") > LIMITS["read_bytes"]:
        raise Refused("too_large", "that file is too large to read")
    status, body = git(["cat-file", "blob", spec])
    if status != 0 or b"\0" in body:
        raise Refused("not_text", "that file is not text")
    try:
        text = body.decode("utf-8")
    except UnicodeDecodeError:
        raise Refused("not_text", "that file is not UTF-8 text") from None
    lines = text.split("\n")
    first = start if isinstance(start, int) and start >= 1 else 1
    many = min(LIMITS["lines"], count if isinstance(count, int) and count >= 1 else LIMITS["lines"])
    if first > len(lines):
        raise Refused("bad_range", f"that file has {len(lines)} lines")
    chosen = lines[first - 1:first - 1 + many]
    # Scrubbed whole, then clipped: a secret cut at the limit is still recognised and removed.
    numbered = scrub("\n".join(f"{first + i}: {_CONTROL.sub('', line)}" for i, line in enumerate(chosen)))
    clipped = len(numbered) > LIMITS["text_chars"]
    return {"commit": commit, "path": path, "kind": "blob", "start": first, "end": first + len(chosen) - 1,
            "total_lines": len(lines), "text": numbered[:LIMITS["text_chars"]], "clipped": clipped}
