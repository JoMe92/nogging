"""One explanation for a write that met a read-only file system, shared by `scripts/nogg`'s
main and the commit checks the launcher runs without it (architecture-improvements-8
Decision 2), so both print the same message. Standard library only."""
import errno, shlex


def read_only_message(path):
    """One explanation for a write that met a read-only file system: the path, the
    sandbox, and the next step. An `openspec/` path points to a discovery note."""
    path = str(path)
    quoted = shlex.quote(path)
    if "/openspec/" in path or path.endswith("/openspec") or path.startswith("openspec/"):
        return (f"cannot write {quoted}: the file system is read-only here, and openspec/ opens only in a "
                "planning session. Record the need as a discovery note on your Bead "
                "(`bd update <id> --add-label discovery --append-notes \"<prose>\"`) instead.")
    return (f"cannot write {quoted}: the file system is read-only here, so this path lies outside the "
            "session's writable roots (its sandbox). Next step: ask the operator to run the command "
            "or to grant the path, or signal blocked naming it: "
            f"`./scripts/nogg session signal blocked \"read-only file system: {quoted}\"`.")


def read_only_error(exc):
    """A RuntimeError carrying `read_only_message` for an EROFS OSError, else None."""
    if isinstance(exc, OSError) and exc.errno == errno.EROFS:
        return RuntimeError(read_only_message(exc.filename or exc.filename2 or "(unknown path)"))
    return None
