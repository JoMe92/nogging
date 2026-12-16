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

import hidden_chars

LIMITS = {"entries": 300, "search_dirs": 30, "search_files": 100, "search_bytes": 1024 * 1024, "search_file_bytes": 128 * 1024,
          "search_results": 20, "lines": 400, "read_bytes": 1024 * 1024, "text_chars": 48 * 1024, "path_chars": 300}
# The same private paths planner_pi_readers.ts never reads.
DENIED = [re.compile(p, re.I if i in (0, 1, 2, 6, 7, 8, 9, 10) else 0) for i, p in enumerate((
    r"(^|/)\.env(\.|$)", r"\.(pem|key|p12|pfx|keystore)$", r"(^|/)id_(rsa|dsa|ecdsa|ed25519)",
    r"(^|/)\.git(/|$)", r"(^|/)\.nogging/state(/|$)", r"(^|/)\.beads(/|$)", r"(^|/)(credentials|secrets?)(\.|/|$)",
    r"(^|/)\.(netrc|npmrc|pgpass|git-credentials|envrc|pypirc|htpasswd)$", r"(^|/)\.(ssh|aws|gnupg)(/|$)", r"(^|/)\.kube/config$",
    r"(^|/)\.docker/config\.json$"))]
COMMIT = re.compile(r"^[0-9a-f]{40}([0-9a-f]{24})?$")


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
    if (len(path) > LIMITS["path_chars"] or "\\" in path or hidden_chars.has_hidden(path) or path.startswith("/")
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
            if mode in (b"120000", b"160000") or hidden_chars.has_hidden(name, keep_newline=True, keep_tab=True):
                continue
            try:
                check_path(full, False)
            except Refused:
                continue
            object_id = meta.split(b" ")[-1].decode("ascii", "replace")
            entries.append({"name": name, "path": full, "tree": otype == b"tree", "blob": object_id if otype == b"blob" else None})
        shown = entries[:LIMITS["entries"]]
        return {"commit": commit, "path": path, "kind": "tree", "entries": shown, "more": len(entries) - len(shown)}
    if kind != "blob" or not path:
        raise Refused("not_found", "no such file at this commit")
    parent, _, name = path.rpartition("/")
    status, entry = git(["ls-tree", "-z", f"{commit}:{parent}" if parent else commit, "--", name])
    if status != 0 or not entry:
        raise Refused("not_text", "that entry is a link or a submodule, not a file")
    meta = entry.split(b"\0", 1)[0].partition(b"\t")[0].split()
    if len(meta) < 3 or meta[0] in (b"120000", b"160000"):
        raise Refused("not_text", "that entry is a link or a submodule, not a file")
    blob = meta[2].decode("ascii", "replace")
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
    numbered = scrub("\n".join(f"{first + i}: {hidden_chars.clean(line, keep_newline=True, keep_tab=True, separator=' ')}" for i, line in enumerate(chosen)))
    clipped = len(numbered) > LIMITS["text_chars"]
    return {"commit": commit, "blob": blob, "path": path, "kind": "blob", "start": first, "end": first + len(chosen) - 1,
            "total_lines": len(lines), "text": numbered[:LIMITS["text_chars"]], "clipped": clipped}


SEARCHABLE = (".md", ".markdown", ".txt", ".rst", ".py", ".js", ".mjs", ".cjs", ".ts", ".json", ".yaml", ".yml", ".toml", ".sh", ".html", ".css")
_CHANGE_DOC = re.compile(r"^openspec/changes/[a-z0-9][a-z0-9-]{0,80}/(?:proposal|tasks|design|implementation)\.md$")
_CHANGE_SPEC = re.compile(r"^openspec/changes/[a-z0-9][a-z0-9-]{0,80}/specs/(?:[a-z0-9][a-z0-9-]{0,80}/)+spec\.md$")
_BASE_SPEC = re.compile(r"^openspec/specs/(?:[a-z0-9][a-z0-9-]{0,80}/)+spec\.md$")


def _searchable_path(path: str) -> bool:
    """Keep OpenSpec search to approved planning fields; execution and acceptance history is
    never swept into a project search. Beads' private store is denied by check_path()."""
    if path == "openspec" or path.startswith("openspec/"):
        return bool(_CHANGE_DOC.fullmatch(path) or _CHANGE_SPEC.fullmatch(path) or _BASE_SPEC.fullmatch(path))
    return path.lower().endswith(SEARCHABLE)


def search_source(git: Callable[[list[str]], tuple[int, bytes]], commit: str, raw_path: Any, raw_query: Any,
                  scrub: Callable[[str], str] = lambda s: s) -> dict[str, Any]:
    """Search one selected directory snapshot. Each read, file and result count is bounded; only
    committed UTF-8 text files in the selected tree are considered. No network or Bead history is
    consulted. A result is an exact numbered excerpt bound to both its commit and blob object."""
    if not COMMIT.fullmatch(commit or ""):
        raise Refused("unavailable", "the project has no commit to search")
    path = check_path(raw_path, True)
    query = raw_query.strip() if isinstance(raw_query, str) else ""
    if len(query) < 2 or len(query) > 120 or hidden_chars.has_hidden(query, keep_newline=True, keep_tab=True):
        raise Refused("bad_query", "search needs 2 to 120 plain characters")
    tree = f"{commit}:{path}" if path else f"{commit}^{{tree}}"
    status, kind = git(["cat-file", "-t", tree])
    if status != 0 or kind.strip() != b"tree":
        raise Refused("not_found", "no such directory at this commit")
    candidates = []
    pending = [(path, tree, 0)]
    visited = 0
    while pending and visited < LIMITS["search_dirs"] and len(candidates) < LIMITS["search_files"]:
        dir_path, dir_tree, depth = pending.pop(0)
        status, listing = git(["ls-tree", "-z", dir_tree])
        if status != 0:
            continue
        visited += 1
        for row in listing.split(b"\0")[:LIMITS["entries"]]:
            if not row:
                continue
            meta, _, raw_name = row.partition(b"\t")
            fields = meta.split(b" ")
            if len(fields) < 3:
                continue
            mode, otype, object_id = fields[0], fields[1], fields[2].decode("ascii", "replace")
            name = raw_name.decode("utf-8", "replace")
            full = f"{dir_path}/{name}" if dir_path else name
            if mode in (b"120000", b"160000"):
                continue
            try:
                check_path(full, False)
            except Refused:
                continue
            if otype == b"tree":
                if depth < 8:
                    pending.append((full, f"{commit}:{full}", depth + 1))
            elif mode in (b"100644", b"100755") and _searchable_path(full):
                candidates.append((full, object_id))
                if len(candidates) >= LIMITS["search_files"]:
                    break
    hits = []
    used = 0
    needle = query.casefold()
    for full, object_id in candidates:
        status, size = git(["cat-file", "-s", object_id])
        if status != 0:
            continue
        try:
            byte_count = int(size.strip())
        except ValueError:
            continue
        if byte_count <= 0 or byte_count > LIMITS["search_file_bytes"] or used + byte_count > LIMITS["search_bytes"]:
            continue
        status, body = git(["cat-file", "blob", object_id])
        if status != 0 or len(body) != byte_count or b"\0" in body:
            continue
        used += byte_count
        try:
            lines = body.decode("utf-8").splitlines()
        except UnicodeDecodeError:
            continue
        # Match against scrubbed text: a secret's prefix never finds the line that held it.
        lines = scrub("\n".join(lines)).split("\n")
        for index, line in enumerate(lines):
            if needle not in line.casefold():
                continue
            first = max(0, index - 1)
            last = min(len(lines), index + 2)
            excerpt = scrub("\n".join(f"{n + 1}: {hidden_chars.clean(lines[n], keep_newline=True, keep_tab=True, separator=' ')}" for n in range(first, last)))
            hits.append({"path": full, "start": first + 1, "end": last, "text": excerpt,
                         "commit": commit, "blob": object_id})
            break
        if len(hits) >= LIMITS["search_results"]:
            break
    return {"kind": "search", "path": path, "query": query, "commit": commit,
            "searched_files": len(candidates), "results": hits,
            "truncated": len(candidates) >= LIMITS["search_files"] or bool(pending) or visited >= LIMITS["search_dirs"] or used >= LIMITS["search_bytes"]}
