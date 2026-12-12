"""Startup progress for the slow human checks (`recover`, `doctor`, `worktree implement`).

Decision 3 of repair-operator-workflows: a human who runs one of these commands should see
that it started and which long phase it is in *before* that phase blocks, on stderr, in a few
lines. Machine output (stdout), exit status and the read-only character of the commands do not
change, and a healthy fast run stays quiet.

What it prints (stderr only, one fixed label per phase, never an argument, a path, a secret or
raw tracker output):

- one status line at once, before the first potentially slow call;
- a phase that outlasts `delay` seconds is named once, then re-announced with its elapsed time
  every `interval` seconds, so the output is a handful of lines, not a line per record;
- a phase with known timeout evidence says so ("times out after 30s"); a write is never
  given a timeout here, and this module imposes none.

It is off unless stderr is a terminal. `NOGG_PROGRESS=1` forces it on (a test, or a log a human
reads), `NOGG_PROGRESS=0` and `NOGG_QUIET=1` force it off. Timing knobs, for tests only:
`NOGG_PROGRESS_DELAY` and `NOGG_PROGRESS_INTERVAL` (seconds).
"""
import contextlib
import os
import sys
import threading
import time

DEFAULT_DELAY = 1.0
DEFAULT_INTERVAL = 10.0


def seconds(value, default):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    return number if number >= 0 else default


def wanted(environ, stream):
    """Whether progress is shown: a human at a terminal, unless quiet is asked for."""
    if environ.get("NOGG_QUIET") == "1" or environ.get("NOGG_PROGRESS") == "0":
        return False
    if environ.get("NOGG_PROGRESS") == "1":
        return True
    try:
        return bool(stream.isatty())
    except (AttributeError, ValueError, OSError):
        return False


class StartupProgress:
    def __init__(self, command, stream=None, environ=None, clock=time.monotonic):
        environ = os.environ if environ is None else environ
        self.command = command
        self.stream = sys.stderr if stream is None else stream
        self.clock = clock
        self.delay = seconds(environ.get("NOGG_PROGRESS_DELAY"), DEFAULT_DELAY)
        self.interval = max(seconds(environ.get("NOGG_PROGRESS_INTERVAL"), DEFAULT_INTERVAL), 0.01)
        self.lock = threading.RLock()
        self.current = None          # (token, label, timeout, started) of the active phase
        self.token = 0
        self.timer = None
        self.first = True

    def say(self, text):
        with self.lock:
            try:
                self.stream.write(f"{self.command}: {text}\n")
                self.stream.flush()
            except (OSError, ValueError):
                pass     # a closed stderr never changes a command's result

    @staticmethod
    def describe(label, timeout):
        return f"{label} (times out after {timeout:g}s)" if timeout else label

    def schedule(self, token, wait, announced):
        timer = threading.Timer(wait, self.fire, (token, announced))
        timer.daemon = True
        with self.lock:
            if self.timer is not None:
                self.timer.cancel()
            self.timer = timer
        timer.start()

    def fire(self, token, announced):
        with self.lock:
            if self.current is None or self.current[0] != token:
                return
            _, label, timeout, started, observe = self.current
            elapsed = int(self.clock() - started)
            state = observe() if observe else None
            suffix = f"; {state}" if state else ""
            if announced:
                self.say(f"still {self.describe(label, timeout)}, {elapsed}s so far{suffix}")
            else:
                self.say(f"{self.describe(label, timeout)}{suffix}")
        self.schedule(token, self.interval, True)

    @contextlib.contextmanager
    def phase(self, label, timeout=None, observe=None):
        with self.lock:
            self.token += 1
            token = self.token
            outer = self.current
            self.current = (token, label, timeout, self.clock(), observe)
            immediate = self.first
            self.first = False
            if immediate:
                state = observe() if observe else None
                suffix = f"; {state}" if state else ""
                self.say(f"starting: {self.describe(label, timeout)}{suffix}")
        # The first phase is announced before it can block; later ones only when they take a while.
        self.schedule(token, self.interval if immediate else self.delay, immediate)
        try:
            yield
        finally:
            with self.lock:
                if self.current is not None and self.current[0] == token:
                    self.current = outer
                if self.timer is not None:
                    self.timer.cancel()
                    self.timer = None

    def close(self):
        with self.lock:
            self.current = None
            if self.timer is not None:
                self.timer.cancel()
                self.timer = None
