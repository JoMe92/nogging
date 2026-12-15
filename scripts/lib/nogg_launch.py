"""Launcher for scripts/nogg that caches its compiled code object.

Python never caches bytecode for a script run as __main__, and scripts/nogg is
large enough that compiling it dominated every call (a help call included).
This launcher compiles it once per source and interpreter (architecture-improvements-4
Decision 2), keeps the marshalled code under a private user cache directory, and
runs it as __main__ with the same argv and __file__. The entry is not keyed on the
path, so copies of one source share it; a loaded entry is retargeted to the running
path so tracebacks and __file__ name the copy that runs. The modules of the running
copy's scripts/lib load the same way; standard-library modules keep Python's own
handling and nothing is written into the checkout. Any cache problem falls back to
a plain compile. A cache directory not owned by the user, or writable by group or
others, is not used.

The cache is bounded (architecture-improvements-3 Decision 2): at most
CODE_LIMIT compiled, LIB_LIMIT library-module and HELP_LIMIT rendered-help
entries. A hit marks its entry used (its mtime), and a write prunes the least
recently used beyond the bound.
"""
import glob, hashlib, importlib.machinery, importlib.util, io, marshal, os, shutil, stat, sys, tempfile, time, types

HELP_FLAGS = ("-h", "--help")
CODE_LIMIT = 24
HELP_LIMIT = 256
LIB_LIMIT = 512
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


def caching(env=os.environ):
    return not env.get("PYTHONDONTWRITEBYTECODE")


def store(target, data):
    """Atomically write `data` to `target`; a cache write failure is ignored."""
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
    except OSError:
        pass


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
    for _, path in entries[limit:]:
        try:
            os.unlink(path)
        except OSError:
            pass


def keep(target, data, pattern, limit, clock=time.time):
    """Store a fresh entry, mark it used and prune its kind back to the bound."""
    store(target, data)
    touch(target, clock)
    prune(os.path.dirname(target), pattern, limit)


def cache_dir(env=os.environ):
    if env.get(DIR_VARIABLE):
        return env[DIR_VARIABLE]
    base = env.get("XDG_CACHE_HOME") or os.path.join(os.path.expanduser("~"), ".cache")
    return os.path.join(base, "nogging", "bytecode")


def trusted(directory, uid=None):
    """A cache directory is used only when it is a directory the user owns that no group
    or other user can write: XDG_CACHE_HOME can point anywhere."""
    try:
        info = os.stat(directory)
    except OSError:
        return False
    owner = os.geteuid() if uid is None else uid
    return stat.S_ISDIR(info.st_mode) and info.st_uid == owner and not info.st_mode & 0o022


_USABLE = {}


def usable_dir(env=os.environ):
    """The cache directory to read and write, created private on first use, or None:
    caching is off, it cannot be created, or it is not trusted."""
    if not caching(env):
        return None
    directory = cache_dir(env)
    if directory not in _USABLE:
        try:
            os.makedirs(directory, mode=0o700, exist_ok=True)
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
    directory = usable_dir(env)
    tag, digest = code_digest(path, source)
    cached = os.path.join(directory, f"{prefix}-{tag}-{digest}.marshal") if directory else None
    if cached:
        try:
            # Never through a symlink, and only an entry the user owns (defence in depth:
            # only the user can create one in a trusted directory).
            with open(os.open(cached, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)), "rb") as handle:
                if os.fstat(handle.fileno()).st_uid != os.geteuid():
                    raise OSError("foreign cache entry")
                code = marshal.load(handle)
            if isinstance(code, types.CodeType):
                touch(cached)
                return retarget(code, path)
        except (OSError, EOFError, ValueError, TypeError):
            pass
    code = compile(source, path, "exec", dont_inherit=True)
    if cached:
        keep(cached, marshal.dumps(code), pattern, limit)
    return code


def load_code(path, source, env=os.environ):
    return cached_code(path, source, "nogg", CODE_PATTERN, CODE_LIMIT, env)


class LibLoader(importlib.machinery.SourceFileLoader):
    """Loads a scripts/lib module from the launcher's cache; writes no __pycache__."""

    def get_code(self, fullname):
        path = self.get_filename(fullname)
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
    """Serve the running copy's scripts/lib from the cache, ahead of the path finder."""
    if usable_dir(env) is None:
        return None
    finder = LibFinder(os.path.join(os.path.dirname(os.path.abspath(path)), "lib"))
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
    return os.path.join(cache_dir(env), f"nogg-help-{tag}-{key}.txt")


def run_code(code, path, argv):
    module = types.ModuleType("__main__")
    module.__file__ = path
    module.__builtins__ = __builtins__
    sys.modules["__main__"] = module
    sys.argv = argv
    sys.path[0] = os.path.dirname(os.path.abspath(path))
    exec(code, module.__dict__)


def run_help(path, source, argv):
    """Serve a help-only call from the rendered-help cache, filling it on a miss."""
    cached = help_cache_path(path, source, argv[1:])
    try:
        with open(cached, "rb") as handle:
            sys.stdout.buffer.write(handle.read())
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
        keep(cached, output.encode(), HELP_PATTERN, HELP_LIMIT)
    return status


def main(argv):
    path = argv[1]
    with open(path, "rb") as handle:
        source = handle.read()
    if help_only(argv[2:]) and usable_dir():
        sys.exit(run_help(path, source, argv[1:]))
    install_finder(path)
    skip_absent_catalogs()
    run_code(load_code(path, source), path, argv[1:])


if __name__ == "__main__":
    main(sys.argv)
