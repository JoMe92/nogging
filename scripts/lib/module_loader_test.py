"""Only a missing command module justifies a reinstall message."""
import importlib.machinery
import importlib.util
import sys
import unittest
from pathlib import Path
from unittest import mock


def load_nogg():
    path = Path(__file__).resolve().parents[1] / "nogg"
    loader = importlib.machinery.SourceFileLoader("module_loader_nogg", str(path))
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
    sys.modules[loader.name] = module
    loader.exec_module(module)
    return module


NOGG = load_nogg()
# The last column records whether the original refusal shows the import failure.
LOADERS = (
    (NOGG.console_sources_module, "console_sources_cli", True),
    (NOGG.evidence_roadmap_module, "evidence_roadmap_cli", True),
    (NOGG.console_send_module_cli, "console_send_cli", False),
    (NOGG.ticket_module_cli, "ticket_cli", False),
    (NOGG.api_module_cli, "api_cli", False),
    (NOGG.recover_module_cli, "recover_cli", True),
    (NOGG.doctor_module_cli, "doctor_cli", True),
)


class ModuleLoaderTest(unittest.TestCase):
    def test_missing_command_names_file_and_preserves_chaining(self):
        for load, name, chained in LOADERS:
            error = ModuleNotFoundError(name=name)
            with self.subTest(module=name), mock.patch.object(NOGG, "_lib_import", side_effect=error) as call:
                with self.assertRaises(RuntimeError) as caught:
                    load()
                call.assert_called_once_with(name)
                self.assertIn(f"scripts/lib/{name}.py is not installed", str(caught.exception))
                self.assertIs(caught.exception.__cause__, error if chained else None)
                self.assertTrue(caught.exception.__suppress_context__)

    def test_message_alone_does_not_identify_a_missing_command(self):
        for load, name, _ in LOADERS:
            error = ModuleNotFoundError(name)
            with self.subTest(module=name), mock.patch.object(NOGG, "_lib_import", side_effect=error):
                with self.assertRaises(ModuleNotFoundError) as caught:
                    load()
                self.assertIs(caught.exception, error)

    def test_missing_dependency_propagates_unchanged(self):
        for load, name, _ in LOADERS:
            error = ModuleNotFoundError(name="dependency")
            with self.subTest(module=name), mock.patch.object(NOGG, "_lib_import", side_effect=error):
                with self.assertRaises(ModuleNotFoundError) as caught:
                    load()
                self.assertIs(caught.exception, error)

    def test_plain_import_error_propagates_even_with_command_name(self):
        for load, name, _ in LOADERS:
            error = ImportError("cannot import symbol", name=name)
            with self.subTest(module=name), mock.patch.object(NOGG, "_lib_import", side_effect=error):
                with self.assertRaises(ImportError) as caught:
                    load()
                self.assertIs(caught.exception, error)


if __name__ == "__main__":
    unittest.main()
