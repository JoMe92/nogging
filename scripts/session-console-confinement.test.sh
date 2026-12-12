#!/usr/bin/env bash
# SPEC-h2xp: inside the Console service a launch uses the host's running tmux or herdr server
# and never starts one, since a server started there would run confined and end with the unit.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python3 - "$root" <<'PY'
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile
from unittest.mock import patch

source = Path(sys.argv[1])
sys.dont_write_bytecode = True
for key in list(os.environ):
    if key.startswith(("NOGG_", "HERDR_")) or key in {"TMUX", "TMUX_TMPDIR", "NOGGING_ROOT"}:
        os.environ.pop(key)
sys.path.insert(0, str(source / "scripts/lib"))
import session_backend_tmux
from session_backend import BackendError, console_service_unit
from session_backend_herdr import HerdrBackend
from session_backend_tmux import TmuxBackend, server_namespace

UNIT = "nogg-console-nogging.service"

# The unit is read from the cgroup path, cgroup v2 and v1 alike; nothing else names it.
v2 = f"0::/user.slice/user-1000.slice/user@1000.service/app.slice/{UNIT}\n"
assert console_service_unit(read=lambda pid: v2) == UNIT
v1 = f"12:pids:/user.slice/user@1000.service/{UNIT}\n1:name=systemd:/user.slice\n"
assert console_service_unit(read=lambda pid: v1) == UNIT
for other in ("0::/user.slice/user@1000.service/app.slice/tmux-spawn-1.scope\n",
              "0::/user.slice/user@1000.service/app.slice/nogg-orchestrator-nogging.service\n",
              "0::/user.slice/user@1000.service/app.slice/nogg-console-.service\n",
              "0::/x/nogg-console-nogging.service.d\n", ""):
    assert console_service_unit(read=lambda pid: other) is None, other
def unreadable(pid):
    raise PermissionError("denied")
assert console_service_unit(read=unreadable) is None
seen = []
console_service_unit(4242, read=lambda pid: seen.append(pid) or "")
assert seen == [4242]

with tempfile.TemporaryDirectory(prefix="nogg.", dir="/tmp") as directory:
    work = Path(directory)

    # --- tmux: a stub server that is either up or down --------------------------------------
    calls_path = work / "calls.jsonl"
    server = work / "server-running"
    stub = work / "tmux"
    stub.write_text("""#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
args = sys.argv[1:]
with open(os.environ['TMUX_STUB_CALLS'], 'a') as stream:
    stream.write(json.dumps(args) + '\\n')
command = args[args.index('-N') + 1:] if '-N' in args else args[args.index('-L') + 2:]
up = Path(os.environ['TMUX_STUB_SERVER']).exists()
if command and command[0] == 'list-sessions':
    if up: print('existing')
    else:
        print('no server running on /tmp/tmux-1000/stub', file=sys.stderr); sys.exit(1)
elif command and command[0] == 'new-session':
    if '-N' in args and not up: sys.exit(1)
""")
    stub.chmod(0o755)
    env = dict(os.environ, TMUX_STUB_CALLS=str(calls_path), TMUX_STUB_SERVER=str(server))
    def run(*argv, check=True, **kwargs):
        return subprocess.run(argv, text=True, capture_output=True, env=env, check=check, **kwargs)
    backend = TmuxBackend({"session_tmux_command": str(stub), "session_tmux_socket": "stub"}, run)
    calls = lambda: [json.loads(line) for line in calls_path.read_text().splitlines()]

    # Outside the unit nothing changes: no probe, the legacy argv.
    assert backend.prepare("sf-host", str(work)) == {"name": "sf-host", "socket": "stub"}
    assert not calls_path.exists()

    in_unit = lambda pid: UNIT if pid == "self" else None
    with patch.object(session_backend_tmux, "_console_unit", side_effect=in_unit):
        # Down: refused at prepare, before the caller writes a record, with what to do.
        try:
            backend.prepare("sf-console", str(work))
        except BackendError as exc:
            message = str(exc)
        else:
            raise AssertionError("the Console started a tmux server")
        assert "tmux server -L stub" in message, message
        assert "no server running" not in message, message
        # Up: allowed, and every command carries -N, so a server that vanishes after
        # prepare is not started again by new-session inside the unit.
        server.touch()
        assert backend.prepare("sf-console", str(work)) == {"name": "sf-console", "socket": "stub"}
        server.unlink()
        try:
            backend.command("new-session", "-d", "-s", "sf-console", "--", "agent")
        except subprocess.CalledProcessError:
            pass
        else:
            raise AssertionError("new-session started a server inside the Console unit")
    assert calls() and all(argv[:3] == ["-L", "stub", "-N"] for argv in calls()), calls()

    # --- the server's namespace as the confined Console sees it -----------------------------
    class PeerSocket:
        def settimeout(self, _): pass
        def connect(self, _): pass
        def getsockopt(self, *_):
            import struct
            return struct.pack("3i", os.getuid(), 4242, os.getgid())
        def close(self): pass
    MANAGER = 77
    mounts = {"self": "mnt:[console]", MANAGER: "mnt:[host]"}
    def classify(units, server_mnt, *, manager=MANAGER, server_pid="pid:[host]"):
        links = lambda pid: ((server_pid if pid == 4242 else "pid:[host]"),
                             server_mnt if pid == 4242 else mounts[pid])
        with patch("session_backend_tmux.socket.socket", return_value=PeerSocket()), \
             patch.object(session_backend_tmux, "_namespace_links", side_effect=links), \
             patch.object(session_backend_tmux, "_user_manager_pid", return_value=manager), \
             patch.object(session_backend_tmux, "_console_unit", side_effect=lambda pid: units.get(pid)):
            return server_namespace({"session_tmux_socket": "stub"}, socket_dir=directory)["class"]
    # From the unit's own mount namespace, the host's server is the one sharing the user
    # manager's mount namespace.
    assert classify({"self": UNIT}, "mnt:[host]") == "host"
    # A server the unit started shares the unit's namespace: confined, it ends with the unit.
    assert classify({"self": UNIT, 4242: UNIT}, "mnt:[console]") == "sandboxed"
    # Outside the unit too, any other mount namespace is a sandbox, not the host.
    assert classify({"self": UNIT}, "mnt:[other]") == "sandboxed"
    # With no user manager to compare with, the server is not proven to be the host's.
    assert classify({"self": UNIT}, "mnt:[host]", manager=None) == "unknown"
    # Another PID namespace from inside the unit stays a sandbox; outside the unit nothing changes.
    assert classify({"self": UNIT}, "mnt:[host]", server_pid="pid:[other]") == "sandboxed"
    assert classify({}, "mnt:[host]") == "sandboxed"
    assert classify({}, "mnt:[console]") == "host"

    # The user manager is the first ancestor outside the Console unit.
    parents = {"self": 30, 30: 20, 20: 10, 10: 1}
    with patch.object(session_backend_tmux, "_parent_pid", side_effect=lambda pid: parents[pid]), \
         patch.object(session_backend_tmux, "_console_unit",
                      side_effect=lambda pid: UNIT if pid in ("self", 30, 20) else None):
        assert session_backend_tmux._user_manager_pid() == 10
    def gone(pid):
        raise FileNotFoundError(pid)
    with patch.object(session_backend_tmux, "_parent_pid", side_effect=gone):
        assert session_backend_tmux._user_manager_pid() is None
    # The real read, of this process's parent.
    assert session_backend_tmux._parent_pid("self") == os.getppid()

    # --- herdr: the dedicated server through its fixture ------------------------------------
    hroot = work / "herdr-repo"
    hstub = hroot / "stub"
    hstub.mkdir(parents=True)
    (hstub / "socket_path").write_text(str(work / "h.sock"))
    executable = hroot / "herdr"
    executable.write_text("#!/bin/sh\nexport HERDR_STUB_DIR=" + shlex.quote(str(hstub)) +
                          "\nexec " + shlex.quote(str(source / "scripts/fixtures/herdr/bin/herdr")) + ' "$@"\n')
    executable.chmod(0o755)
    config = {"session_herdr_command": str(executable), "session_herdr_session": "nogging",
              "session_repository_root": str(hroot), "session_repository_slug": "console-test"}
    herdr = HerdrBackend(config, lambda *args, check=False, **kw:
                         subprocess.run(args, text=True, capture_output=True, **kw))
    stop = [str(executable), "--session", "nogging", "server", "stop"]
    subprocess.run(stop, env=dict(os.environ, HERDR_STUB_DIR=str(hstub)), check=True)
    with patch("session_backend_herdr.console_service_unit", return_value=UNIT):
        # Down: refused, and nothing of the backend's state is created.
        try:
            herdr.prepare("sf-console", str(hroot))
        except BackendError as exc:
            message = str(exc)
        else:
            raise AssertionError("the Console started a herdr server")
        assert "herdr server --session nogging" in message, message
        assert not herdr.state.exists()
        try:
            herdr.start_server()
        except BackendError as exc:
            pass
        else:
            raise AssertionError("herdr server start ran inside the Console unit")
        assert not herdr.state.exists()
    # Started from the host, the same server is the one the Console uses.
    owned = herdr.start_server()
    with patch("session_backend_herdr.console_service_unit", return_value=UNIT):
        assert herdr._ensure_server() == owned
        prepared = herdr.prepare("sf-console", str(hroot))
        assert prepared["socket_path"] == str(work / "h.sock"), prepared
    subprocess.run(stop, env=dict(os.environ, HERDR_STUB_DIR=str(hstub)), check=True)

print("ok - the Console service uses a running tmux or herdr server and never starts one")
PY
