"""A live old control socket loses browser sessions when cleanup removes its secret."""
import json
import io
import socket
import tempfile
import threading
import unittest
from pathlib import Path

import dashboard_retired as retired


class FakeHost:
    def has_systemctl(self):
        return False

    def systemctl(self, *_args):
        raise AssertionError("no old unit is installed")


class RetiredServerTests(unittest.TestCase):
    def test_running_server_refuses_sessions_after_secret_is_deleted(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            paths = retired.Paths(root / "state", root / "units", "repo")
            paths.state.mkdir()
            paths.state.chmod(0o700)
            paths.unit_dir.mkdir()
            paths.secret.write_text("old browser secret")
            listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            listener.bind(str(paths.control))
            listener.listen()

            def serve_three_requests():
                for _ in range(3):
                    connection, _ = listener.accept()
                    with connection:
                        request = connection.makefile("rb").readline()
                        operation = json.loads(request).get("op") if request else None
                        if operation == "status":
                            response = {"ok": True}
                        elif operation == "session":
                            response = {"ok": paths.secret.exists()}
                        else:
                            continue
                        connection.sendall(json.dumps(response).encode() + b"\n")

            server = threading.Thread(target=serve_three_requests)
            server.start()
            self.assertTrue(retired.server_answers(paths.control))
            self.assertTrue(retired.disable(paths, FakeHost(), {"session": None}, out=io.StringIO()))
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
                client.connect(str(paths.control))
                client.sendall(b'{"op":"session"}\n')
                self.assertEqual(json.loads(client.makefile("rb").readline()), {"ok": False})
            server.join(timeout=3)
            listener.close()
            self.assertFalse(server.is_alive())
            self.assertFalse(paths.secret.exists())


if __name__ == "__main__":
    unittest.main()
