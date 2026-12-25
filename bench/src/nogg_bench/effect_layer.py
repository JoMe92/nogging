"""The instruction layer of one arm of an effect run (change-effect-measurement, design Decision 3).

For each task and arm the runner builds, on the host and before any run:

1. a scratch copy of the task repository at ``base_commit`` (:func:`workspace.prepare_repo`);
2. the *tooling* ref's Nogging installed into it with that ref's own installer, from a
   ``git archive`` (``node bin/cli.js init --no-beads --no-hooks --no-systemd``); the tooling ref is
   the record's ``before`` commit for both arms, so scripts and configuration are identical;
3. the arm's instruction files: the installed files that come from watched paths are replaced by
   those the arm's own ref's installer writes into a second scratch copy;
4. the arm's variations: ``without_skills`` deletes the named skills from every skill root,
   ``patch`` applies a patch from the record directory;
5. one commit, "instruction layer", on top of ``base_commit``; the agent's diff is taken from it.
   Its subject is exactly ``instruction layer`` and its only parent is ``base_commit``: the suite's
   hidden checks find the layer by those two facts, so neither may change. Its author and committer
   are fixed and its date is the base commit's committer date plus one second, so the same files
   give the same commit and the history never runs backwards in time.

Which installed files *come from watched paths* is decided by content, so bench needs no copy of
the installer's manifest: a file the install added or changed is an instruction file when its bytes
equal a file under a watched source path of that ref, or when its text contains the whole text of
one (a block merged into ``AGENTS.md``, say). Every file a ``patch`` touches is one too.

The layer's digest is sha256 over the sorted paths and content hashes of its instruction files.

The installed manifest follows the arm (Decision 3; Decision 18, item 5). The tooling install writes
``.nogging/installed-manifest.json`` with the digests of what the ``before`` ref installed. In each
layer its entries for instruction files (an instruction file of the tooling install, of the arm's
own install or of the layer) describe the layer's files: the arm's own file, the patched content,
an entry the arm's installer lists for a file the tooling ref does not have, and no entry for a
file the layer does not have (a skill ``without_skills`` removed). Every other entry, and every
other key, stays as the tooling install wrote it, so ``nogg doctor`` in either arm reports no
locally modified installed file. The manifest is never an instruction file and so never in the
digest: an a-a record still has two equal digests, and two equal manifests.

Each install runs with a fresh scratch ``HOME`` and only ``PATH`` and the locale of the host's
environment, so no credential variable reaches it and it does not find the host's agent login
files under ``HOME``. It still runs as the host user with that user's file system access (the
real installer also runs ``scripts/nogg doctor``, which looks at the host's tmux), so it can
read what any process of that user can, the parent's environment in ``/proc/<pid>/environ``
included, and a credential variable set in the shell that started the run with it. That is why
only Nogging's own installer runs here: the commits of this repository that a committed record
names, trusted as such, never a task's code. Git, for the layer commit,
gets a scratch ``HOME`` too, so a task repository cannot hand it a configuration.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import tarfile
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Iterable, Mapping

from nogg_bench import workspace

WATCHED_FILE = "effect/watched-paths.txt"
INSTALL_ARGS = ("init", "--no-beads", "--no-hooks", "--no-systemd")
INSTALL_TIMEOUT = 900
LAYER_MESSAGE = "instruction layer"
MANIFEST = ".nogging/installed-manifest.json"  # written by the tooling ref's installer
MIN_MERGED_TEXT = 40  # a watched file shorter than this is matched by equal bytes only
# Fixed identity, so the layer commit of the same files is the same commit every time; the date is
# the base commit's committer date plus one second (:func:`layer_commit_env`).
_COMMIT_IDENTITY = {
    "GIT_AUTHOR_NAME": "bench", "GIT_AUTHOR_EMAIL": "bench@example.invalid",
    "GIT_COMMITTER_NAME": "bench", "GIT_COMMITTER_EMAIL": "bench@example.invalid",
}


class LayerError(Exception):
    """A layer cannot be built; the message names the ref, the task or the file."""


@dataclass(frozen=True)
class Layer:
    task: str
    arm: str
    repo: Path  # the task repository with the layer committed on top of base_commit
    commit: str  # the layer commit
    digest: str
    files: dict[str, str]  # instruction file -> sha256 of its content

    def skills(self) -> dict[str, dict[str, str]]:
        """Skill name -> {instruction file -> content hash} for the files under a skill root."""
        out: dict[str, dict[str, str]] = {}
        for path, sha in self.files.items():
            name = skill_of(path)
            if name:
                out.setdefault(name, {})[path] = sha
        return out


@dataclass
class _Installed:
    tree: Path
    instruction: set[str] = field(default_factory=set)
    listed: set[str] = field(default_factory=set)  # the paths its installed manifest lists


# ----------------------------------------------------------------- small helpers


def read_watched(bench: Path) -> list[str]:
    """The watched source paths, one per line; a trailing ``/`` marks a directory."""
    path = bench / WATCHED_FILE
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError as exc:
        raise LayerError(f"cannot read {path}: {exc.strerror}") from exc
    return [line.strip() for line in lines if line.strip() and not line.lstrip().startswith("#")]


def skill_of(path: str) -> str | None:
    """The skill a path belongs to: ``<...>/skills/<name>/...`` gives ``name``."""
    parts = PurePosixPath(path).parts
    for i in range(len(parts) - 2):
        if parts[i] == "skills":
            return parts[i + 1]
    return None


def digest(files: Mapping[str, str]) -> str:
    h = hashlib.sha256()
    for path in sorted(files):
        h.update(f"{path}\0{files[path]}\n".encode("utf-8"))
    return h.hexdigest()


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _snapshot(tree: Path) -> dict[str, str]:
    """Every regular file under ``tree`` outside ``.git``: relative path -> content hash."""
    out: dict[str, str] = {}
    for top, dirs, files in os.walk(tree):
        dirs[:] = sorted(d for d in dirs if not (Path(top) == tree and d == ".git"))
        for name in files:
            path = Path(top) / name
            if path.is_file() and not path.is_symlink():
                out[path.relative_to(tree).as_posix()] = _sha(path)
    return out


def _run(argv: list[str], *, cwd: Path, env: Mapping[str, str] | None = None, timeout: float = 600,
         what: str) -> subprocess.CompletedProcess:
    try:
        done = subprocess.run(argv, cwd=cwd, env=env, capture_output=True, text=True, timeout=timeout, check=False)
    except FileNotFoundError as exc:
        raise LayerError(f"{what}: {argv[0]} is not on PATH") from exc
    except subprocess.TimeoutExpired as exc:
        raise LayerError(f"{what}: timed out after {timeout:.0f}s") from exc
    if done.returncode != 0:
        last = (done.stderr.strip() or done.stdout.strip()).splitlines()[-1:] or [f"exit {done.returncode}"]
        raise LayerError(f"{what} failed: {last[0][:300]}")
    return done


def installer_env(home: Path, environ: Mapping[str, str] | None = None) -> dict[str, str]:
    """The installer's whole environment: the host's PATH and locale, a scratch HOME, nothing else."""
    environ = os.environ if environ is None else environ
    env = {"PATH": environ.get("PATH", "/usr/bin:/bin"), "HOME": str(home)}
    for key in ("LANG", "LC_ALL"):
        if key in environ:
            env[key] = environ[key]
    return env


# ---------------------------------------------------------------------- sources


def export_ref(root: Path, commit: str, dest: Path) -> Path:
    """``git archive`` of ``commit`` without ``bench/``, unpacked at ``dest``; returns ``dest``."""
    archive = dest.with_suffix(".tar")
    archive.parent.mkdir(parents=True, exist_ok=True)
    _run(["git", "-C", str(root), "archive", "--format=tar", "-o", str(archive), commit, "--", ".", ":(exclude)bench"],
         cwd=root, what=f"exporting Nogging {commit}")
    dest.mkdir(parents=True)
    with tarfile.open(archive) as tar:
        tar.extractall(dest, filter="data")
    archive.unlink()
    if not (dest / "bin" / "cli.js").is_file():
        raise LayerError(f"Nogging {commit} has no bin/cli.js: it cannot be installed")
    return dest


def watched_sources(package: Path, watched: Iterable[str]) -> dict[str, bytes]:
    """The files under the watched source paths of an exported ref: relative path -> bytes."""
    out: dict[str, bytes] = {}
    for entry in watched:
        base = package / entry.rstrip("/")
        if base.is_file():
            out[entry.rstrip("/")] = base.read_bytes()
        elif base.is_dir():
            for path in sorted(base.rglob("*")):
                if path.is_file() and not path.is_symlink():
                    out[path.relative_to(package).as_posix()] = path.read_bytes()
    return out


def instruction_files(tree: Path, changed: Iterable[str], sources: Mapping[str, bytes]) -> set[str]:
    """The changed files of an installed tree that come from a watched source (by content)."""
    exact = {hashlib.sha256(data).hexdigest() for data in sources.values()}
    merged = []
    for data in sources.values():
        try:
            text = data.decode("utf-8").strip()
        except UnicodeDecodeError:
            continue
        if len(text) >= MIN_MERGED_TEXT:
            merged.append(text.replace("\r\n", "\n"))
    out: set[str] = set()
    for rel in changed:
        data = (tree / rel).read_bytes()
        if hashlib.sha256(data).hexdigest() in exact:
            out.add(rel)
            continue
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            continue
        text = text.replace("\r\n", "\n")  # the installer joins a merged block with the file's line endings
        if any(block in text for block in merged):
            out.add(rel)
    return out


# ------------------------------------------------------------------------ build


class Builder:
    """Builds the layers of one record in a scratch directory the caller owns and removes."""

    def __init__(self, root: Path, bench: Path, scratch: Path, *, environ: Mapping[str, str] | None = None,
                 node: str = "node") -> None:
        self.root = root  # the Nogging repository whose commits the record names
        self.bench = bench
        self.scratch = scratch
        self.environ = environ
        self.node = node
        self.watched = read_watched(bench)
        self._packages: dict[str, Path] = {}
        self._sources: dict[str, dict[str, bytes]] = {}
        self._homes = 0

    def home(self) -> Path:
        """A fresh, private scratch HOME: nothing one install leaves there reaches the next."""
        self._homes += 1
        home = self.scratch / "homes" / str(self._homes)
        home.mkdir(parents=True)
        os.chmod(home, 0o700)
        return home

    def package(self, commit: str) -> Path:
        if commit not in self._packages:
            self._packages[commit] = export_ref(self.root, commit, self.scratch / "nogging" / commit)
            self._sources[commit] = watched_sources(self._packages[commit], self.watched)
        return self._packages[commit]

    def install(self, task: dict, commit: str, dest: Path) -> _Installed:
        """The task repository at its base with ``commit``'s Nogging installed, and which of the
        installed files are that ref's instruction files."""
        package = self.package(commit)
        workspace.prepare_repo(task, self.bench, dest)
        before = _snapshot(dest)
        _run([self.node, str(package / "bin" / "cli.js"), *INSTALL_ARGS], cwd=dest,
             env=installer_env(self.home(), self.environ), timeout=INSTALL_TIMEOUT,
             what=f"installing Nogging {commit} into task {task['id']}")
        after = _snapshot(dest)
        changed = sorted(rel for rel, sha in after.items() if before.get(rel) != sha and rel != MANIFEST)
        manifest = read_manifest(dest, f"Nogging {commit}")
        return _Installed(dest, instruction_files(dest, changed, self._sources[commit]),
                          set(manifest["files"]) if manifest else set())

    def build(self, task: dict, record: dict, record_dir: Path) -> dict[str, Layer]:
        """Both arms' layers for one task: ``{"before": Layer, "after": Layer}``."""
        task_id = task["id"]
        base = self.scratch / "layers" / task_id
        tooling_commit = record["before"]["commit"]
        tooling = self.install(task, tooling_commit, base / "tooling")
        layers: dict[str, Layer] = {}
        for arm in ("before", "after"):
            side = record[arm]
            # Each arm's own install, even of the same commit: an installer that is not
            # deterministic then shows as two digests in an a-a record.
            source = self.install(task, side["commit"], base / f"install-{arm}")
            repo = base / arm
            shutil.copytree(tooling.tree, repo, symlinks=True)
            instruction = self._swap(repo, tooling, source)
            instruction = self._vary(repo, instruction, side, record_dir, task_id, arm)
            follow_manifest(repo, instruction, tooling.instruction | source.instruction, source.listed,
                            f"Nogging {tooling_commit}")
            layers[arm] = self._commit(task, arm, repo, instruction, self.home())
        return layers

    @staticmethod
    def _swap(repo: Path, tooling: _Installed, source: _Installed) -> set[str]:
        """Replace the tooling install's instruction files with ``source``'s."""
        for rel in tooling.instruction:
            (repo / rel).unlink(missing_ok=True)
        for rel in source.instruction:
            target = repo / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source.tree / rel, target)
        _prune_empty(repo, tooling.instruction - source.instruction)
        return set(source.instruction)

    def _vary(self, repo: Path, instruction: set[str], side: dict, record_dir: Path, task_id: str,
              arm: str) -> set[str]:
        out = set(instruction)
        for skill in side.get("without_skills") or []:
            removed = [rel for rel in out if skill_of(rel) == skill]
            if not removed:
                raise LayerError(f"{arm}.without_skills names {skill}, which the {arm} layer of task {task_id} "
                                 "does not install under any skill root")
            for rel in removed:
                (repo / rel).unlink(missing_ok=True)
                out.discard(rel)
            _prune_empty(repo, removed)
        if side.get("patch"):
            patch = (record_dir / side["patch"]).resolve()
            # git's own reading of the patch, with or without ``diff --git`` headers.
            listed = _run(["git", "-C", str(repo), "apply", "--numstat", "-z", str(patch)], cwd=repo,
                          what=f"reading {arm}.patch {side['patch']}").stdout
            touched = [entry.split("\t", 2)[2] for entry in listed.split("\0") if entry.count("\t") >= 2]
            if "" in touched:  # -z gives a rename's two paths as entries of their own
                raise LayerError(f"{arm}.patch {side['patch']} renames a file; a patch may only edit instruction files")
            if not touched:
                raise LayerError(f"{arm}.patch {side['patch']} changes no file")
            # The arms differ only in the instruction set: a patch touches nothing else.
            outside = sorted(rel for rel in touched if rel not in out)
            if outside:
                raise LayerError(f"{arm}.patch {side['patch']} touches {', '.join(outside)}, which the {arm} layer "
                                 f"of task {task_id} does not install as an instruction file")
            _run(["git", "-C", str(repo), "apply", "--whitespace=nowarn", str(patch)], cwd=repo,
                 what=f"applying {arm}.patch {side['patch']} to task {task_id}")
            out |= {rel for rel in touched if (repo / rel).is_file()}
            out = {rel for rel in out if (repo / rel).is_file()}
        return out

    @staticmethod
    def _commit(task: dict, arm: str, repo: Path, instruction: set[str], home: Path) -> Layer:
        env = {**installer_env(home), **layer_commit_env(repo, task["base_commit"])}
        _run(["git", "-C", str(repo), "add", "--all", "."], cwd=repo, env=env, what="staging the instruction layer")
        _run(["git", "-C", str(repo), "-c", "commit.gpgsign=false", "commit", "--quiet", "--allow-empty",
              "--no-verify", "-m", LAYER_MESSAGE], cwd=repo, env=env, what="committing the instruction layer")
        commit = _run(["git", "-C", str(repo), "rev-parse", "HEAD"], cwd=repo, what="reading the layer commit").stdout.strip()
        files = {rel: _sha(repo / rel) for rel in sorted(instruction)}
        return Layer(task["id"], arm, repo, commit, digest(files), files)


def read_manifest(tree: Path, who: str) -> dict | None:
    """The installed manifest under ``tree``; None when the install wrote none (an older ref)."""
    path = tree / MANIFEST
    if path.is_symlink() or not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, ValueError) as exc:
        raise LayerError(f"{who} wrote a {MANIFEST} that cannot be read: {exc}") from exc
    files = data.get("files") if isinstance(data, dict) else None
    if not isinstance(files, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in files.items()):
        raise LayerError(f"{who} wrote a {MANIFEST} without a files mapping of path to digest")
    return data


def follow_manifest(repo: Path, instruction: set[str], installed: set[str], listed: set[str], who: str) -> None:
    """Rewrite the instruction-file entries of the layer's manifest so they describe the layer.

    ``instruction`` is the layer's instruction set, ``installed`` every file an install of either
    ref took as an instruction file, ``listed`` what the arm's own install listed in its manifest.
    An instruction file keeps or gains an entry with its own digest when either manifest lists it;
    an entry for an instruction file the layer does not have is dropped; no other entry changes.
    The file is written again only when an entry changed, in the installer's format.
    """
    data = read_manifest(repo, who)
    if data is None:
        return
    files: dict[str, str] = data["files"]
    candidates = installed | instruction
    wanted = dict(files)
    for rel in sorted((set(files) | listed) & candidates):
        if rel in instruction and (repo / rel).is_file():
            wanted[rel] = _sha(repo / rel)
        else:
            wanted.pop(rel, None)
    if wanted == files:
        return
    data["files"] = {rel: wanted[rel] for rel in sorted(wanted)}
    try:
        text = json.dumps(data, indent=2, ensure_ascii=False) + "\n"  # serializeManifest's format
        (repo / MANIFEST).write_bytes(text.encode("utf-8"))
    except UnicodeEncodeError as exc:  # a lone surrogate escape in the file the installer wrote
        raise LayerError(f"{who} wrote a {MANIFEST} that cannot be written back: {exc}") from exc


def layer_commit_env(repo: Path, base: str) -> dict[str, str]:
    """Identity and dates of the layer commit: one second after the base commit's committer date."""
    seconds = _run(["git", "-C", str(repo), "log", "-1", "--format=%ct", base], cwd=repo,
                   what="reading the base commit's date").stdout.strip()
    when = f"@{int(seconds) + 1} +0000"
    return {**_COMMIT_IDENTITY, "GIT_AUTHOR_DATE": when, "GIT_COMMITTER_DATE": when}


def _prune_empty(tree: Path, deleted: Iterable[str]) -> None:
    """Remove the directories that deleting ``deleted`` left empty, and no other."""
    for rel in sorted(deleted, key=lambda r: -len(PurePosixPath(r).parts)):
        parent = (tree / rel).parent
        while parent != tree and parent.is_dir() and not any(parent.iterdir()):
            parent.rmdir()
            parent = parent.parent


def changed_skills(before: Layer, after: Layer) -> list[str]:
    """The skills whose instruction files differ between the two layers (Decision 3)."""
    a, b = before.skills(), after.skills()
    return sorted(name for name in set(a) | set(b) if _relative_skill(a.get(name)) != _relative_skill(b.get(name)))


def _relative_skill(files: Mapping[str, str] | None) -> set[tuple[str, str]] | None:
    """A skill's files relative to their skill root, so the same skill under two roots compares once."""
    if files is None:
        return None
    out = set()
    for path, sha in files.items():
        parts = PurePosixPath(path).parts
        i = parts.index("skills")
        out.add(("/".join(parts[i + 2:]), sha))
    return out


def layer_problems(kind: str, layers: Mapping[str, Mapping[str, Layer]]) -> list[str]:
    """Decision 3 and 11: an ``effect`` (or ``sensitivity``) record needs different layers, an
    ``a-a`` record equal ones, for every task."""
    out: list[str] = []
    for task_id, pair in layers.items():
        before, after = pair["before"].digest, pair["after"].digest
        if kind == "a-a" and before != after:
            out.append(f"task {task_id}: an a-a record needs equal instruction layers, but before is {before} "
                       f"and after is {after}")
        elif kind != "a-a" and before == after:
            out.append(f"task {task_id}: both arms install the same instruction set (digest {before}); "
                       "an effect record compares two different ones")
    return out
