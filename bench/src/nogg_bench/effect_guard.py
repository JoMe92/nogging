"""The guard against tasks written from the instructions (design Decision 15, guard 1).

A task whose issue text or hidden checks share a run of eight or more consecutive words with a
watched instruction file would reward an agent for repeating the skill, so ``validate`` refuses it.
Words are compared lower-case with punctuation, markup and line breaks ignored.

The watched files are listed once in ``bench/effect/watched-paths.txt`` (source paths in the
Nogging repository, a trailing ``/`` for a directory). Nothing here imports Nogging: it reads those
files as plain text.
"""

from __future__ import annotations

import os
import re
from pathlib import Path

OVERLAP_WORDS = 8
WATCHED_PATHS_FILE = "effect/watched-paths.txt"

_WORD = re.compile(r"[^\W_]+")
_INDEX_CACHE: dict[tuple, dict[tuple[str, ...], str]] = {}


def words(text: str) -> list[str]:
    return _WORD.findall(text.lower())


def read_watched_paths(bench: Path) -> list[str]:
    """The paths listed in ``bench/effect/watched-paths.txt``, or none when the file is absent."""
    try:
        text = (bench / WATCHED_PATHS_FILE).read_text(encoding="utf-8")
    except OSError:
        return []
    return [line.strip() for line in text.splitlines() if line.strip() and not line.lstrip().startswith("#")]


def watched_files(root: Path, watched: list[str]) -> list[Path]:
    """Every file under the watched paths of the repository ``root``, in a stable order."""
    found: list[Path] = []
    for entry in watched:
        target = root / entry
        if target.is_file():
            found.append(target)
        elif target.is_dir():
            for folder, dirs, names in os.walk(target):
                dirs.sort()
                found.extend(Path(folder, name) for name in sorted(names))
    return found


def overlap_index(root: Path, watched: list[str]) -> dict[tuple[str, ...], str]:
    """Map every run of :data:`OVERLAP_WORDS` words of a watched file to the file (relative to ``root``)."""
    files = watched_files(root, watched)
    signature = (str(root), tuple((str(f), f.stat().st_mtime_ns, f.stat().st_size) for f in files))
    if signature in _INDEX_CACHE:
        return _INDEX_CACHE[signature]
    index: dict[tuple[str, ...], str] = {}
    for path in files:
        try:
            tokens = words(path.read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError):
            continue
        name = path.relative_to(root).as_posix()
        for i in range(len(tokens) - OVERLAP_WORDS + 1):
            index.setdefault(tuple(tokens[i:i + OVERLAP_WORDS]), name)
    if len(_INDEX_CACHE) > 8:
        _INDEX_CACHE.clear()
    _INDEX_CACHE[signature] = index
    return index


def find_overlap(text: str, index: dict[tuple[str, ...], str]) -> tuple[str, str] | None:
    """The first ``(file, sequence)`` where ``text`` repeats eight consecutive words of a watched file."""
    tokens = words(text)
    for i in range(len(tokens) - OVERLAP_WORDS + 1):
        gram = tuple(tokens[i:i + OVERLAP_WORDS])
        if gram in index:
            return index[gram], " ".join(gram)
    return None
