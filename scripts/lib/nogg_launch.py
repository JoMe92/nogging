"""Launcher for scripts/nogg that caches its compiled code object.

Python never caches bytecode for a script run as __main__, and scripts/nogg is
large enough that compiling it dominated every call (a help call included).
This launcher compiles it once per source digest and interpreter, keeps the
marshalled code under the user cache directory, and runs it as __main__ with
the same argv and __file__. Any cache problem falls back to a plain compile.

The cache is bounded (architecture-improvements-3 Decision 2): at most
CODE_LIMIT compiled and HELP_LIMIT rendered-help entries. A hit marks its entry
used (its mtime), and a write prunes the least recently used beyond the bound.
"""
import glob, hashlib, io, marshal, os, shutil, sys, tempfile, time, types

HELP_FLAGS = ("-h", "--help")
CODE_LIMIT = 24
HELP_LIMIT = 256
CODE_PATTERN = "nogg-*.marshal"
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
    base = env.get("XDG_CACHE_HOME") or os.path.join(os.path.expanduser("~"), ".cache")
    return os.path.join(base, "nogging", "bytecode")


def code_digest(path, source):
    tag = getattr(sys.implementation, "cache_tag", None) or "python"
    return tag, hashlib.sha256(source + tag.encode() + os.path.realpath(path).encode()).hexdigest()


def load_code(path, source, env=os.environ):
    tag, digest = code_digest(path, source)
    cached = os.path.join(cache_dir(env), f"nogg-{tag}-{digest}.marshal")
    if caching(env):
        try:
            with open(cached, "rb") as handle:
                code = marshal.load(handle)
            touch(cached)
            return code
        except (OSError, EOFError, ValueError, TypeError):
            pass
    code = compile(source, path, "exec", dont_inherit=True)
    if caching(env):
        keep(cached, marshal.dumps(code), CODE_PATTERN, CODE_LIMIT)
    return code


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
    if help_only(argv[2:]) and caching():
        sys.exit(run_help(path, source, argv[1:]))
    run_code(load_code(path, source), path, argv[1:])


if __name__ == "__main__":
    main(sys.argv)
