"""The Console's reader (architecture-improvements-12 Decision 1).

One process, started by the Console through the launcher
(`python3 -I -B scripts/lib/nogg_launch.py --reader <scripts/nogg>`), that compiles
scripts/nogg from source once and keeps only the code object: it never runs the module
body itself. Each request is one bounded JSON line on standard input
(`{"id", "argv", "deadline_ms", "max_bytes"}`); for each it forks a child in its own
process group that runs the code as `__main__` with the request's argument list, so
configuration, records, process ancestry and environment are read fresh, exactly as in
a separate process. Each answer is a framed record on standard output: one JSON header
line `{"id", "status", "error", "length"}` followed by `length` output bytes.

Trust: the channel is the reader's standard input and output, which only the Console
holds (no socket, file or port). Only the `api` read verbs in READ_VERBS are served
(`caller` and `watch` never); anything else is refused without a fork. The compiled code
lives only in memory: nothing is read from or written to a cache or a `__pycache__`. A
restricted or sandboxed environment does not start a reader at all.

Library code (architecture-improvements-14 Decision 2): the non-test modules of the script's
`lib` directory are compiled once at start, in memory only, and before each fork every one is
checked by its identity; a changed one is compiled again, one that fails to compile is left to
the child, which compiles it from source as before. The child takes the inherited code object
through the launcher's finder and scripts/nogg's own loader. A failed pipe or fork refuses only
that read. A read's process group is ended while the exited child is still unreaped, so its
process ID cannot have been reused by then.
"""
import json, os, select, signal, sys, time, traceback

# The `api` verbs the Console reads, without `caller` (it looks at the standard input and
# terminal) and `watch` (long lived). console/server/nogg-client.js holds the same list.
READ_VERBS = frozenset(["version", "sessions", "session", "output", "routing", "capabilities",
                        "tickets", "ticket", "roadmap", "evidence", "attention", "delivery",
                        "discoveries", "usage", "insights", "work-record", "intervention", "loops",
                        "release", "graph", "health", "question", "chat", "chat-unread", "plan", "diff",
                        "orchestrator-model"])
MAX_CHILDREN = 4
MAX_LINE = 64 * 1024
MAX_ARGS = 64
MAX_OUTPUT = 8 * 1024 * 1024
MAX_DEADLINE_MS = 300_000
DRAIN_SECONDS = 0.5


def identity(path):
    info = os.stat(path)
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def check(request):
    """The request's (id, argv, deadline seconds, cap), or raise ValueError: refused."""
    if not isinstance(request, dict):
        raise ValueError("not an object")
    ident, argv = request.get("id"), request.get("argv")
    if not isinstance(ident, int) or isinstance(ident, bool):
        raise ValueError("bad id")
    if (not isinstance(argv, list) or not 2 <= len(argv) <= MAX_ARGS
            or not all(isinstance(arg, str) and "\0" not in arg for arg in argv)):
        raise ValueError("bad argument list")
    if argv[0] != "api" or argv[1] not in READ_VERBS:
        raise ValueError("not a read the reader serves")
    deadline, cap = request.get("deadline_ms"), request.get("max_bytes")
    if (not isinstance(deadline, int) or isinstance(deadline, bool) or not 0 < deadline <= MAX_DEADLINE_MS
            or not isinstance(cap, int) or isinstance(cap, bool) or not 0 < cap <= MAX_OUTPUT):
        raise ValueError("bad bounds")
    return ident, argv, deadline / 1000, cap


class Reader:
    def __init__(self, launcher, path, out=1, clock=time.monotonic, fork=os.fork):
        self.launcher, self.path, self.out, self.clock, self.forker = launcher, path, out, clock, fork
        self.code, self.ident = None, None
        self.queue, self.children = [], {}
        self.compiles = 0
        self.modules = {}  # library path -> (identity, code object)

    def library(self):
        """The library modules' code by path (its own and its resolved form), each compiled
        again when its identity changed; one that cannot be read or compiled is left out."""
        lib = os.path.join(os.path.dirname(self.path), "lib")
        try:
            names = sorted(n for n in os.listdir(lib) if n.endswith(".py") and not n.endswith("_test.py"))
            real = os.path.realpath(lib)
        except OSError:
            names, real = [], lib
        modules, codes = {}, {}
        for name in names:
            path = os.path.join(lib, name)
            try:
                now = identity(path)
                known = self.modules.get(path)
                if known is None or known[0] != now:
                    with open(path, "rb") as handle:
                        source = handle.read()
                    if identity(path) != now:
                        continue  # changed while read: the child compiles it
                    known = (now, compile(source, path, "exec", dont_inherit=True))
            except Exception:  # unreadable or uncompilable, MemoryError and RecursionError too
                continue
            modules[path] = known
            codes[path] = codes[os.path.join(real, name)] = known[1]
        self.modules = modules
        return codes

    def compiled(self):
        """The code object, compiled again from source when the script's identity changed."""
        now = identity(self.path)
        if self.code is None or now != self.ident:
            with open(self.path, "rb") as handle:
                source = handle.read()
            self.code = compile(source, self.path, "exec", dont_inherit=True)
            self.ident = now
            self.compiles += 1
        return self.code

    def answer(self, ident, status=None, error=None, output=b""):
        header = json.dumps({"id": ident, "status": status, "error": error, "length": len(output)}).encode() + b"\n"
        data = header + output
        while data:
            data = data[os.write(self.out, data):]

    def request(self, line):
        try:
            ident, argv, deadline, cap = check(json.loads(line))
        except (ValueError, UnicodeDecodeError) as exc:
            ident = None
            try:
                ident = json.loads(line).get("id")
            except (ValueError, AttributeError, UnicodeDecodeError):
                pass
            self.answer(ident if isinstance(ident, int) else None, error="refused", output=str(exc).encode())
            return
        self.queue.append((ident, argv, self.clock() + deadline, cap))  # the deadline runs from receipt

    def fork(self, ident, argv, deadline, cap):
        if self.clock() >= deadline:  # it waited in the queue past its deadline
            self.answer(ident, error="timeout")
            return
        try:
            code = self.compiled()
        except Exception as exc:  # any compile failure refuses this read only
            self.answer(ident, error="refused", output=f"cannot compile: {exc}".encode())
            return
        self.launcher.INHERITED = self.library()
        try:
            read, write = os.pipe()
        except OSError as exc:
            self.answer(ident, error="refused", output=f"cannot start the read: {exc}".encode())
            return
        try:
            pid = self.forker()
        except OSError as exc:
            os.close(read)
            os.close(write)
            self.answer(ident, error="refused", output=f"cannot start the read: {exc}".encode())
            return
        if pid == 0:  # the child: never returns
            try:
                os.close(read)
                os.setpgid(0, 0)
                child(self.launcher, code, self.path, argv, write)
            finally:
                os._exit(70)
        try:
            os.setpgid(pid, pid)  # also here, so a kill never races the child's own call
        except OSError:
            pass
        os.close(write)
        os.set_blocking(read, False)
        self.children[read] = {"id": ident, "pid": pid, "chunks": [], "size": 0, "cap": cap,
                               "deadline": deadline, "error": None,
                               "drain": None, "ended": False}

    def end_group(self, entry):
        try:
            os.killpg(entry["pid"], signal.SIGKILL)
        except OSError:
            pass

    def finish(self, fd):
        entry = self.children.pop(fd)
        os.close(fd)
        exited(entry["pid"], block=True)  # not reaped: its process ID stays reserved
        self.end_group(entry)  # whatever it started goes with it
        status = reap(entry["pid"], block=True)
        output = b"" if entry["error"] else b"".join(entry["chunks"])
        self.answer(entry["id"], status=status, error=entry["error"], output=output)

    def fail(self, fd, error):
        entry = self.children[fd]
        entry["error"] = error
        entry["chunks"] = []
        self.end_group(entry)
        self.finish(fd)

    def pump(self, fd):
        entry = self.children[fd]
        try:
            data = os.read(fd, 65536)
        except BlockingIOError:
            return
        if not data:
            if exited(entry["pid"]):
                self.finish(fd)
            else:  # output closed, child still runs: tick waits for its exit or deadline
                entry["ended"] = True
            return
        entry["size"] += len(data)
        if entry["size"] > entry["cap"]:
            self.fail(fd, "output_too_large")
        else:
            entry["chunks"].append(data)

    def tick(self):
        """Reap ended children, end those past their deadline, finish drained ones."""
        now = self.clock()
        for fd, entry in list(self.children.items()):
            if entry["drain"] is None and exited(entry["pid"]):
                entry["drain"] = now + DRAIN_SECONDS
            if entry["ended"] and entry["drain"] is not None:
                self.finish(fd)
            elif entry["drain"] is not None and now >= entry["drain"]:
                self.finish(fd)  # something the child started still holds the pipe
            elif now >= entry["deadline"]:
                self.fail(fd, "timeout")

    def serve(self, stdin=0):
        buffered, skipping, open_input = b"", False, True
        while open_input or self.queue or self.children:
            while self.queue and len(self.children) < MAX_CHILDREN:
                self.fork(*self.queue.pop(0))
            fds = [fd for fd, entry in self.children.items() if not entry["ended"]] + ([stdin] if open_input and len(self.queue) < MAX_CHILDREN * 4 else [])
            if fds:
                ready, _, _ = select.select(fds, [], [], 0.05)
            else:
                ready = []
                if self.children:
                    time.sleep(0.05)  # only ended outputs left: wait for exits or deadlines
            for fd in ready:
                if fd == stdin:
                    data = os.read(stdin, 65536)
                    if not data:
                        open_input = False
                        self.queue.clear()
                        for entry in self.children.values():
                            self.end_group(entry)
                        continue
                    buffered += data
                    while b"\n" in buffered:
                        line, buffered = buffered.split(b"\n", 1)
                        if skipping:
                            skipping = False
                        elif len(line) > MAX_LINE:
                            self.answer(None, error="refused", output=b"request line too long")
                        else:
                            self.request(line)
                    if len(buffered) > MAX_LINE:
                        if not skipping:
                            self.answer(None, error="refused", output=b"request line too long")
                        buffered, skipping = b"", True
                elif fd in self.children:
                    self.pump(fd)
            self.tick()
        return 0


def exited(pid, block=False):
    """Whether the child has ended, without reaping it."""
    try:
        return os.waitid(os.P_PID, pid, os.WEXITED | os.WNOWAIT | (0 if block else os.WNOHANG)) is not None
    except ChildProcessError:
        return True


def reap(pid, block=True):
    """The child's exit status as a direct call reports it, or None while it runs."""
    try:
        done, status = os.waitpid(pid, 0 if block else os.WNOHANG)
    except ChildProcessError:
        return -1
    if done == 0:
        return None
    return os.waitstatus_to_exitcode(status)


def child(launcher, code, path, argv, write):
    """Run the compiled scripts/nogg as `__main__` in a fresh forked child, with
    standard output on the answer pipe and no access to the reader's channel."""
    devnull = os.open(os.devnull, os.O_RDWR)
    os.dup2(devnull, 0)
    os.dup2(write, 1)
    os.dup2(devnull, 2)
    os.close(write)
    os.close(devnull)
    signal.signal(signal.SIGTERM, signal.SIG_DFL)
    status = 0
    sys.modules.setdefault("nogg_launch", launcher)  # scripts/nogg's loader finds the inherited code
    try:
        launcher.install_finder(path)
        launcher.skip_absent_catalogs()
        launcher.run_code(code, path, [path, *argv])
    except SystemExit as exc:
        if exc.code is None:
            status = 0
        elif isinstance(exc.code, int):
            status = exc.code
        else:
            print(exc.code, file=sys.stderr)
            status = 1
    except BaseException:
        traceback.print_exc()
        status = 1
    try:
        sys.stdout.flush()
    except Exception:
        status = status or 120
    os._exit(status & 0xFF)


def main(launcher, path, env=os.environ):
    """Start the reader for `path`; a restricted or sandboxed environment refuses."""
    if launcher.trust_level(env) is not None:
        print("nogg reader: not started in a restricted or sandboxed environment", file=sys.stderr)
        return 2
    launcher.boundary()  # nothing read from or written to the compiled-code cache
    sys.dont_write_bytecode = True
    reader = Reader(launcher, os.path.abspath(path))

    def stop(signum, frame):  # the Console ends a reader it gave up on: its children go too
        for entry in reader.children.values():
            reader.end_group(entry)
        os._exit(0)
    signal.signal(signal.SIGTERM, stop)
    try:
        reader.compiled()
        reader.library()
    except Exception as exc:
        print(f"nogg reader: cannot compile {path}: {exc}", file=sys.stderr)
        return 1
    return reader.serve()
