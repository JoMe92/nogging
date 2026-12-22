"""Launcher for scripts/nogg that caches its compiled code object.

Python never caches bytecode for a script run as __main__, and scripts/nogg is
large enough that compiling it dominated every call (a help call included).
This launcher compiles it once per source and interpreter (architecture-improvements-4
Decision 2), keeps the marshalled code in a private directory inside the Git common
directory of the repository that holds the running copy (architecture-improvements-6
Decision 1: `<git-common-dir>/nogging/bytecode`), used only by a caller at the lowest
trust level (PR #841's rule, kept by the PR #853 security review), and
runs it as __main__ with the same argv and __file__. The entry is not keyed on the
path, so copies of one source share it; a loaded entry is retargeted to the running
path so tracebacks and __file__ name the copy that runs. The modules of the running
copy's scripts/lib load the same way; standard-library modules keep Python's own
handling and nothing is read from or written into the checkout. Every entry is
authenticated with an HMAC under a per-user key kept outside the Git directory
(`key_path`); a missing or unsafe key turns the cache off, and an entry whose HMAC
does not match is never used. Any cache problem falls
back to a plain compile. Entry points that decide a boundary (the sandbox broker,
the three commit checks, the session launcher, the Antigravity guard) compile from source and
read or write no entry at all (Decision 2): `boundary()` / `load_module(cached=False)`. The
commit checks `writer-check`, `task-tick-check` and `fast-lane-check` run from their own
small module without compiling scripts/nogg at all (architecture-improvements-8 Decision 2):
`commit_check()`. A cache directory not owned by the user, or writable by group or
others, is not used.

The cache is bounded (architecture-improvements-3 Decision 2): at most
CODE_LIMIT compiled, LIB_LIMIT library-module and HELP_LIMIT rendered-help
entries. A hit marks its entry used (its mtime), and a write prunes the least
recently used beyond the bound.
"""
import glob, hashlib, hmac, importlib, importlib.machinery, importlib.util, io, marshal, os, shutil, stat, sys, tempfile, time, types

HELP_FLAGS = ("-h", "--help")
CODE_LIMIT = 24
HELP_LIMIT = 256
LIB_LIMIT = 512
STALE_SECONDS = 3600
# In a user namespace, a directory owned by an unmapped user such as the host's root
# shows as the overflow uid; it counts as root for the parent-directory check.
OVERFLOW_UID = 65534
CODE_PATTERN = "nogg-*.marshal"
LIB_PATTERN = "lib-*.marshal"
# scripts/test points every test of one run at one shared bytecode directory.
DIR_VARIABLE = "NOGGING_BYTECODE_DIR"
HELP_PATTERN = "nogg-help-*.txt"


def help_only(argv):
    """Same rule as scripts/nogg help_only_argv: `[group ...] -h|--help`, nothing else."""
    if "--" in argv or not any(arg in HELP_FLAGS for arg in argv):
        return False
    return all(arg in HELP_FLAGS or not arg.startswith("-") for arg in argv)


# Commands that decide a boundary compile from source (architecture-improvements-6 Decision 2).
BOUNDARY_COMMANDS = ("task-tick-check", "writer-check", "fast-lane-check")
# The commit checks run from their own small module, compiled from source, without compiling
# scripts/nogg (architecture-improvements-8 Decision 2): command -> (module, function, argv shape).
COMMIT_CHECKS = {
    "writer-check": ("writer_check", "writer_check", lambda rest: len(rest) == 1 and rest[0] in ("planning", "sync", "install")),
    "task-tick-check": ("task_tick", "task_tick_check", lambda rest: not rest),
    "fast-lane-check": ("fast_lane", "fast_lane_check", lambda rest: len(rest) == 1 and not rest[0].startswith("-")),
}
_STATE = {"boundary": False}
# Directories a write failed in: not retried for the rest of the process.
_FAILED = set()


def boundary():
    """From now on this process reads and writes no cache entry."""
    _STATE["boundary"] = True


def trust_level(env=os.environ):
    """"restricted" when the call positively runs at the lowest trust level, else None.

    Fail-closed (PR #841 and PR #853 security reviews): a restricted Codex session can
    write the Git common directory and read every file, the HMAC key included, so it
    could forge an entry. Only a caller already at the lowest trust level loads a
    cross-process entry; the operator, the orchestrator, the Console service and a
    trusted session compile from source. A caller cannot raise another's trust by
    setting a variable: the environment reaches only its own children."""
    if env.get("NOGG_SESSION_AUTHORITY") == "restricted" or env.get("CODEX_SANDBOX"):
        return "restricted"
    return None


def caching(env=os.environ):
    return (not env.get("PYTHONDONTWRITEBYTECODE") and not _STATE["boundary"]
            and trust_level(env) is not None)


def git_common_dir(path):
    """The Git common directory of the repository holding `path`, found by reading
    `.git`, its `gitdir:` line and `commondir` upward from the resolved path, never
    from GIT_DIR, GIT_COMMON_DIR or the working directory, and without a process.
    None when there is none or it cannot be read."""
    current = os.path.dirname(os.path.realpath(path))
    while True:
        dotgit = os.path.join(current, ".git")
        try:
            if os.path.isdir(dotgit):
                gitdir = dotgit
            elif os.path.isfile(dotgit):
                with open(dotgit, encoding="utf-8") as handle:
                    line = handle.readline().strip()
                if not line.startswith("gitdir:"):
                    return None
                gitdir = os.path.join(current, line[len("gitdir:"):].strip())
            else:
                parent = os.path.dirname(current)
                if parent == current:
                    return None
                current = parent
                continue
            common = os.path.join(gitdir, "commondir")
            if os.path.isfile(common):
                with open(common, encoding="utf-8") as handle:
                    gitdir = os.path.join(gitdir, handle.readline().strip())
            gitdir = os.path.realpath(gitdir)
            return gitdir if os.path.isdir(gitdir) else None
        except (OSError, UnicodeDecodeError):
            return None


def store(target, data):
    """Atomically write `data` to `target`; a failure is ignored and remembered, so
    the same directory is not tried again in this process."""
    if os.path.dirname(target) in _FAILED:
        return False
    try:
        os.makedirs(os.path.dirname(target), mode=0o700, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(target), prefix=".nogg-")
        try:
            with os.fdopen(fd, "wb") as handle:
                handle.write(data)
            os.replace(tmp, target)
        except BaseException:
            os.unlink(tmp)
            raise
        return True
    except OSError:
        _FAILED.add(os.path.dirname(target))
        return False


def touch(target, clock=time.time):
    """Mark a cache entry as used; an entry another call removed meanwhile is ignored."""
    try:
        moment = clock()
        os.utime(target, (moment, moment))
    except OSError:
        pass


def prune(directory, pattern, limit):
    """Keep the `limit` most recently used entries matching `pattern`; remove the rest.
    An entry another call removed or is reading meanwhile is harmless and ignored."""
    entries = []
    for path in glob.glob(os.path.join(glob.escape(directory), pattern)):
        try:
            entries.append((os.stat(path).st_mtime, path))
        except OSError:
            continue
    entries.sort(reverse=True)
    # Temporary files a crashed write left behind, older than an hour.
    for path in glob.glob(os.path.join(glob.escape(directory), ".nogg-*")):
        try:
            if os.stat(path).st_mtime < time.time() - STALE_SECONDS:
                os.unlink(path)
        except OSError:
            pass
    for _, path in entries[limit:]:
        try:
            os.unlink(path)
        except OSError:
            pass


def keep(target, data, pattern, limit, clock=time.time):
    """Store a fresh entry, mark it used and prune its kind back to the bound."""
    if not store(target, data):
        return
    touch(target, clock)
    prune(os.path.dirname(target), pattern, limit)


def run_dir(env=os.environ):
    """The test run's directory (scripts/test), only when it exists, the user owns it
    and nobody else can read or write it."""
    directory = env.get(DIR_VARIABLE)
    if not directory:
        return None
    try:
        info = os.stat(directory)
    except OSError:
        return None
    if not stat.S_ISDIR(info.st_mode) or info.st_mode & 0o077 or not trusted(directory):
        return None
    return directory


def cache_dir(env=os.environ, path=None):
    """The run's directory, else `nogging/bytecode` in the Git common directory of the
    repository holding `path` (default: this launcher), else None."""
    directory = run_dir(env)
    if directory:
        return directory
    common = git_common_dir(path or __file__)
    return os.path.join(common, "nogging", "bytecode") if common else None


def private_group(gid):
    """A user-private group (the user's primary group with no other member): its
    group-write bit, set under umask 002, lets no one else write."""
    try:
        import grp
        group = grp.getgrgid(gid)
    except (ImportError, KeyError):
        return False
    return gid == os.getegid() and not [m for m in group.gr_mem if m != getattr(group, "gr_name", "")]


def others_write(info):
    """Whether anyone besides the owner can write a file or directory with this stat."""
    return bool(info.st_mode & 0o002 or (info.st_mode & 0o020 and not private_group(info.st_gid)))


def trusted(directory, uid=None):
    """A cache directory is used only when it is a directory the user owns that no group
    or other user can write: XDG_CACHE_HOME can point anywhere."""
    owner = os.geteuid() if uid is None else uid
    try:
        info = os.stat(directory)
    except OSError:
        return False
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != owner or others_write(info):
        return False
    # Every parent too: owned by the user or root and writable by no one else, or
    # sticky, so nobody can swap the checked directory for their own.
    current = os.path.realpath(directory)
    while True:
        parent = os.path.dirname(current)
        if parent == current:
            return True
        try:
            info = os.stat(parent)
        except OSError:
            return False
        sticky = info.st_mode & stat.S_ISVTX
        # A sticky directory (/tmp; in a user namespace its root shows as `nobody`)
        # lets no one else rename the user's own directory inside it.
        if not sticky and (info.st_uid not in (owner, 0, OVERFLOW_UID) or others_write(info)):
            return False
        current = parent


def open_entry(cached):
    """Open a cache entry for reading only when it is safe: never through a symlink,
    never blocking on a FIFO, only a regular file with one link that the user owns and
    no group or other user can write. Raises OSError otherwise."""
    fd = os.open(cached, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
    try:
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
                or info.st_uid != os.geteuid() or others_write(info)):
            raise OSError("unsafe cache entry")
        return open(fd, "rb")
    except BaseException:
        os.close(fd)
        raise


_USABLE = {}


def make_private(directory):
    """Create `directory` and any missing parent with mode 0700, whatever the umask."""
    if os.path.isdir(directory):
        return
    make_private(os.path.dirname(directory))
    try:
        os.mkdir(directory, 0o700)
        os.chmod(directory, 0o700)
    except FileExistsError:
        pass


KEY_BYTES = 32
SEAL = b"NOGGSEAL1"


def key_path(env=os.environ):
    """The cache key: a 0600 file in the user's state directory, outside every Git
    directory and every Codex writable root (security-model "Where compiled code lives")."""
    base = env.get("XDG_STATE_HOME") or os.path.join(os.path.expanduser("~"), ".local", "state")
    return os.path.join(base, "nogging", "bytecode.key")


def read_key(target):
    """The key in `target`, or None unless it is a regular, singly linked, user-owned
    file that nobody else can read or write, of the right length, in a trusted directory."""
    try:
        if not trusted(os.path.dirname(target)):
            return None
        fd = os.open(target, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
        try:
            info = os.fstat(fd)
            if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_uid != os.geteuid()
                    or info.st_mode & 0o077):
                return None
            data = os.read(fd, KEY_BYTES + 1)
        finally:
            os.close(fd)
    except OSError:
        return None
    return data if len(data) == KEY_BYTES else None


def cache_key(env=os.environ):
    """The cache key, made once (0600, exclusive create) when it is missing and its
    directory can be written. Any problem: None, and the cache is off (fail closed)."""
    target = key_path(env)
    if target not in _KEYS:
        key = read_key(target)
        if key is None and not os.path.lexists(target):
            try:
                make_private(os.path.dirname(target))
                fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)
                with os.fdopen(fd, "wb") as handle:
                    handle.write(os.urandom(KEY_BYTES))
            except OSError:
                pass
            key = read_key(target)
        _KEYS[target] = key
    return _KEYS[target]


_KEYS = {}


def seal(target, data, env=os.environ):
    """`data` prefixed with an HMAC over the entry's name (kind, interpreter tag and
    source digest) and the data, under the cache key."""
    key = cache_key(env)
    mac = hmac.new(key, os.path.basename(target).encode() + b"\0" + data, hashlib.sha256).digest()
    return SEAL + mac + data


def unseal(target, blob, env=os.environ):
    """The data of a sealed entry, or None when the key is missing or the HMAC does not
    match: an unauthenticated or forged entry is never used."""
    key = cache_key(env)
    if key is None or not blob.startswith(SEAL) or len(blob) < len(SEAL) + 32:
        return None
    mac, data = blob[len(SEAL):len(SEAL) + 32], blob[len(SEAL) + 32:]
    want = hmac.new(key, os.path.basename(target).encode() + b"\0" + data, hashlib.sha256).digest()
    return data if hmac.compare_digest(mac, want) else None


def usable_dir(env=os.environ, path=None):
    """The cache directory to read and write, created private on first use, or None:
    caching is off, there is no Git directory, it cannot be created, or it is not trusted."""
    if not caching(env) or cache_key(env) is None:
        return None
    directory = cache_dir(env, path)
    if directory is None:
        return None
    if directory not in _USABLE:
        try:
            make_private(directory)
            _USABLE[directory] = trusted(directory)
        except OSError:
            _USABLE[directory] = False
    return directory if _USABLE[directory] else None


def interpreter_key():
    """What makes compiled code reusable: the bytecode magic number, cache tag and optimisation level."""
    tag = getattr(sys.implementation, "cache_tag", None) or "python"
    return tag, importlib.util.MAGIC_NUMBER + f"\0{tag}\0{sys.flags.optimize}\0".encode()


def code_digest(path, source):
    """Keyed on the source and the interpreter only, never on the path."""
    tag, interpreter = interpreter_key()
    return tag, hashlib.sha256(interpreter + source).hexdigest()


def retarget(code, path):
    """The code object with every nested code object's file name set to `path`."""
    if code.co_filename == path:
        return code
    consts = tuple(retarget(const, path) if isinstance(const, types.CodeType) else const
                   for const in code.co_consts)
    return code.replace(co_filename=path, co_consts=consts)


def cached_code(path, source, prefix, pattern, limit, env=os.environ):
    """Load the compiled `source` for `path` from the cache, or compile and store it."""
    directory = usable_dir(env, path)
    tag, digest = code_digest(path, source)
    cached = os.path.join(directory, f"{prefix}-{tag}-{digest}.marshal") if directory else None
    if cached:
        try:
            with open_entry(cached) as handle:
                data = unseal(cached, handle.read(), env)
            code = marshal.loads(data) if data is not None else None
            if isinstance(code, types.CodeType):
                touch(cached)
                return retarget(code, path)
        except (OSError, EOFError, ValueError, TypeError):
            pass
    code = compile(source, path, "exec", dont_inherit=True)
    if cached:
        keep(cached, seal(cached, marshal.dumps(code), env), pattern, limit)
    return code


def load_code(path, source, env=os.environ):
    return cached_code(path, source, "nogg", CODE_PATTERN, CODE_LIMIT, env)


# Library code the Console's reader compiled before forking this read, by path
# (architecture-improvements-14 Decision 2); empty outside a reader's child.
INHERITED = {}


def inherited_code(path):
    """The reader's code object for the library module at `path`, or None."""
    return INHERITED.get(path)


class LibLoader(importlib.machinery.SourceFileLoader):
    """Loads a scripts/lib module from the reader's inherited code or the launcher's cache;
    writes no __pycache__."""

    def get_code(self, fullname):
        path = self.get_filename(fullname)
        code = inherited_code(path)
        if code is not None:
            return code
        return cached_code(path, self.get_data(path), "lib", LIB_PATTERN, LIB_LIMIT)


class LibFinder:
    """A meta-path finder for the modules of the running copy's `lib` directory only.
    Scoped by the path string (fixtures symlink lib) and by its resolved form, which
    scripts/nogg puts on sys.path; the path finder decides which file an import means."""

    def __init__(self, lib):
        self.roots = {os.path.join(os.path.abspath(lib), ""), os.path.join(os.path.realpath(lib), "")}

    def find_spec(self, name, path=None, target=None):
        spec = importlib.machinery.PathFinder.find_spec(name, path, target)
        origin = getattr(spec, "origin", None)
        if (spec is None or not isinstance(spec.loader, importlib.machinery.SourceFileLoader)
                or not origin or not any(origin.startswith(root) for root in self.roots)):
            return spec
        loader = LibLoader(spec.name, origin)
        return importlib.util.spec_from_file_location(
            spec.name, origin, loader=loader,
            submodule_search_locations=spec.submodule_search_locations)


def install_finder(path, env=os.environ):
    """Serve the running copy's scripts/lib through the launcher, ahead of the path finder,
    for every caller: from the cache when there is one, else compiled from source, and
    never from or into a __pycache__ in the working tree."""
    finder = LibFinder(os.path.join(os.path.dirname(os.path.abspath(path)), "lib"))
    for entry in sys.meta_path:
        if isinstance(entry, LibFinder) and entry.roots == finder.roots:
            return entry
    index = next((i for i, entry in enumerate(sys.meta_path)
                  if entry is importlib.machinery.PathFinder), len(sys.meta_path))
    sys.meta_path.insert(index, finder)
    return finder


def _identity(message):
    return message


def _plural(singular, plural, count):
    return singular if count == 1 else plural


def skip_absent_catalogs(module=None, find=None):
    """argparse looks up a translation catalog for each of its messages. When no
    catalog exists for the active language settings, every lookup returns the
    message unchanged, so the parser is given the identity instead. Returns
    whether it was. Decided once at start: scripts/nogg never changes the text
    domain or the language settings."""
    import gettext
    domain = gettext.textdomain()
    if (find or gettext.find)(domain, gettext.bindtextdomain(domain)) is not None:
        return False
    if module is None:
        import argparse as module
    module._ = _identity
    module.ngettext = _plural
    return True


def help_modules(path):
    """Every module besides `path` that defines help text: by convention the
    `lib/*_cli.py` command-family modules beside scripts/nogg (e.g. ceremony_cli)."""
    return sorted(glob.glob(os.path.join(os.path.dirname(os.path.abspath(path)), "lib", "*_cli.py")))


def help_digest(path, source):
    """The digest of scripts/nogg's source and of every help-defining module's source."""
    tag, digest = code_digest(path, source)
    parts = [digest]
    for module in help_modules(path):
        try:
            with open(module, "rb") as handle:
                parts.append(hashlib.sha256(handle.read()).hexdigest())
        except OSError:
            parts.append("missing")
        parts.append(os.path.basename(module))
    return tag, hashlib.sha256("\0".join(parts).encode()).hexdigest()


def help_cache_path(path, source, argv, env=os.environ):
    """Help output depends on the sources of every help-defining module, the argv and the wrap width only."""
    tag, digest = help_digest(path, source)
    columns = shutil.get_terminal_size().columns
    key = hashlib.sha256("\0".join([digest, str(columns), env.get("NOGGING_ROOT", ""), *argv]).encode()).hexdigest()
    directory = usable_dir(env, path)
    return os.path.join(directory, f"nogg-help-{tag}-{key}.txt") if directory else None


def run_code(code, path, argv):
    module = types.ModuleType("__main__")
    module.__file__ = path
    module.__builtins__ = __builtins__
    sys.modules["__main__"] = module
    sys.argv = argv
    if sys.flags.safe_path:  # -I: nothing was prepended, so keep every entry
        sys.path.insert(0, os.path.dirname(os.path.abspath(path)))
    else:
        sys.path[0] = os.path.dirname(os.path.abspath(path))
    exec(code, module.__dict__)


def run_help(path, source, argv):
    """Serve a help-only call from the rendered-help cache, filling it on a miss."""
    cached = help_cache_path(path, source, argv[1:])
    if cached is None:
        run_code(load_code(path, source), path, argv)
        return 0
    try:
        with open_entry(cached) as handle:
            text = unseal(cached, handle.read())
        if text is not None:
            sys.stdout.buffer.write(text)
            sys.stdout.flush()
            touch(cached)
            return 0
    except OSError:
        pass
    install_finder(path)
    skip_absent_catalogs()
    captured, real = io.StringIO(), sys.stdout
    sys.stdout = captured
    status = 0
    try:
        run_code(load_code(path, source), path, argv)
    except SystemExit as exc:
        status = exc.code
    finally:
        sys.stdout = real
    output = captured.getvalue()
    real.write(output)
    real.flush()
    if status in (0, None) and output:
        keep(cached, seal(cached, output.encode()), HELP_PATTERN, HELP_LIMIT)
    return status


def load_module(name, path, cached=False):
    """Load `path` (scripts/nogg) as module `name`, as SourceFileLoader would, but
    without reading or writing a __pycache__ file: from the cache when `cached`,
    else compiled from source with the cache turned off for this process (an entry
    point that decides a boundary)."""
    if not cached:
        boundary()
    with open(path, "rb") as handle:
        source = handle.read()
    install_finder(path)
    module = types.ModuleType(name)
    module.__file__ = path
    sys.modules[name] = module
    exec(load_code(path, source), module.__dict__)
    return module


def commit_check(path, args, env=os.environ):
    """Run a commit check from its module, or return False for the full CLI to run it.

    Only a call of the command's plain form is served here; help, a usage error, a copy
    without the module or a configuration that cannot be read goes to scripts/nogg, which
    prints what it always printed. The root and the configuration are read as scripts/nogg
    reads them, and an error is reported as its main reports one."""
    spec = COMMIT_CHECKS.get(args[0]) if args else None
    if spec is None or not spec[2](args[1:]):
        return False
    lib = os.path.join(os.path.dirname(os.path.abspath(path)), "lib")
    if not os.path.isfile(os.path.join(lib, f"{spec[0]}.py")):
        return False
    import json, pathlib
    root = pathlib.Path(env.get("NOGGING_ROOT") or pathlib.Path(path).resolve().parents[1]).resolve()
    try:
        cfg = json.loads((root / ".nogging/config.json").read_text())
    except (OSError, ValueError, UnicodeDecodeError):
        return False
    if not isinstance(cfg, dict):
        return False
    boundary()
    sys.dont_write_bytecode = True
    install_finder(path)
    for directory in (lib, os.path.realpath(lib)):
        if directory not in sys.path:
            sys.path.insert(0, directory)
    try:
        module = importlib.import_module(spec[0])
    except ImportError:
        return False  # a partial copy: nothing has run yet, the full CLI reports it
    try:
        getattr(module, spec[1])(root, cfg, *args[1:])
    except SystemExit:
        raise
    except Exception as exc:
        import read_only  # scripts/nogg's own translation of a read-only file system
        print(f"nogg: {read_only.read_only_error(exc) or exc}", file=sys.stderr)
        sys.exit(1)
    return True


def session_hook(path, args, env=os.environ):
    """Serve a plain `session emit <event> [--runtime R]` lifecycle hook from
    scripts/lib/session_emit.py without compiling scripts/nogg (architecture-improvements-15
    Decision 1), or return False for the full CLI. Help, `--guard`, any other argument, a
    copy without the module, a configuration that cannot be read and every case the module
    leaves go to scripts/nogg before anything is written. Library modules load under the
    caller's trust level, as for every other call."""
    if args[:1] != ["session"] or len(args) not in (3, 5) or help_only(args):
        return False
    lib = os.path.join(os.path.dirname(os.path.abspath(path)), "lib")
    if not all(os.path.isfile(os.path.join(lib, f"{name}.py")) for name in (
            "session_emit", "session_signals", "pull_request", "session_redaction", "session_pause", "read_only")):
        return False
    import json, pathlib
    root = pathlib.Path(env.get("NOGGING_ROOT") or pathlib.Path(path).resolve().parents[1]).resolve()
    try:
        cfg = json.loads((root / ".nogging/config.json").read_text())
    except (OSError, ValueError, UnicodeDecodeError):
        return False
    if not isinstance(cfg, dict):
        return False
    sys.dont_write_bytecode = True
    install_finder(path)
    for directory in (lib, os.path.realpath(lib)):
        if directory not in sys.path:
            sys.path.insert(0, directory)
    try:
        module = importlib.import_module("session_emit")
    except ImportError:
        return False
    try:
        return module.hook(root, cfg, args[1:], env)
    except SystemExit:
        raise
    except Exception as exc:
        import read_only
        message = read_only.read_only_error(exc) or exc
        print(f"nogg: {message}", file=sys.stderr)
        sys.exit(1)


def keep_unbuffered(env=os.environ):
    """`python3 -I` ignores PYTHON* variables; PYTHONUNBUFFERED still asks for output as written
    (the orchestrator supervisor's log lines), so honour it here."""
    if env.get("PYTHONUNBUFFERED"):
        for stream in (sys.stdout, sys.stderr):
            try:
                stream.reconfigure(line_buffering=True, write_through=True)
            except (AttributeError, ValueError):
                pass


def reader(path, env=os.environ):
    """The Console's reader (architecture-improvements-12 Decision 1): scripts/lib/nogg_reader.py,
    compiled from source beside this launcher, serving `path` until its standard input closes."""
    module_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "nogg_reader.py")
    with open(module_path, "rb") as handle:
        source = handle.read()
    module = types.ModuleType("nogg_reader")
    module.__file__ = module_path
    exec(compile(source, module_path, "exec", dont_inherit=True), module.__dict__)
    return module.main(sys.modules[__name__], path, env)


def main(argv):
    if len(argv) == 3 and argv[1] == "--reader":
        sys.exit(reader(argv[2]))
    path = argv[1]
    keep_unbuffered()
    if any(arg in BOUNDARY_COMMANDS for arg in argv[2:3]) or argv[2:4] == ["t3", "setup"]:
        boundary()
        if commit_check(path, argv[2:]):
            sys.exit(0)
    if argv[2:4] == ["session", "emit"] and session_hook(path, argv[2:]):
        sys.exit(0)
    with open(path, "rb") as handle:
        source = handle.read()
    if help_only(argv[2:]) and usable_dir(path=path):
        sys.exit(run_help(path, source, argv[1:]))
    install_finder(path)
    skip_absent_catalogs()
    run_code(load_code(path, source), path, argv[1:])


if __name__ == "__main__":
    main(sys.argv)
