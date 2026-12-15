"""Small tests: the commit-check modules and scripts/nogg's use of them (TASK-AIE-002).

`writer-check`, `task-tick-check` and `fast-lane-check` decide in small modules under
scripts/lib; scripts/nogg imports their names back, so each name has one definition, and
each module imports only the standard library and its named siblings.
"""
import ast
import importlib.machinery
import os
import sys
import unittest
from pathlib import Path

LIB = Path(__file__).resolve().parent
NOGG = LIB.parent / "nogg"
SIBLINGS = {"openspec_guard", "plan_records", "task_tick", "writer_check", "fast_lane", "ceremony",
            "writer_authority", "testing_diff"}
MOVED = {
    "plan_records": ("TASK_RE", "changes", "task_map", "tick_task_bytes", "MappingDiagnostic", "BeadMapping",
                     "issue_id", "classify_mapping", "mapping"),
    "task_tick": ("TaskTickRefusal", "_git_out", "_task_tick_state_dir", "_task_file_facts", "_closed_bead",
                  "_bead_mapping_for_tick", "_assigned_bead_refusal", "_write_task_tick_proof",
                  "_tick_and_stage", "task_tick_check"),
    "writer_check": ("_sync_commit_proof_path", "_record_sync_commit", "process_cmdline", "_process_ancestors",
                     "_is_sync_command", "_lock_age", "_planning_writer_refusal", "_sync_writer_refusal",
                     "writer_check"),
    "fast_lane": ("ceremony_mode", "fast_lane_bead", "bead_record", "fast_lane_merge_point",
                  "fast_lane_finding", "fast_lane_check"),
}


def load_nogg():
    os.environ.pop("NOGGING_ROOT", None)
    return importlib.machinery.SourceFileLoader("nogg_commit_checks", str(NOGG)).load_module()


class OneDefinition(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.nogg = load_nogg()

    def test_nogg_names_are_the_module_objects(self):
        for module, names in MOVED.items():
            for name in names:
                with self.subTest(name=name):
                    self.assertIs(getattr(self.nogg, name), getattr(sys.modules[module], name))
                    self.assertEqual(sys.modules[module].__file__, str(LIB / f"{module}.py"))

    def test_nogg_source_defines_none_of_them(self):
        tree = ast.parse(NOGG.read_text())
        defined = {node.name for node in tree.body
                   if isinstance(node, (ast.FunctionDef, ast.ClassDef))}
        assigned = {target.id for node in tree.body if isinstance(node, ast.Assign)
                    for target in node.targets if isinstance(target, ast.Name)}
        for names in MOVED.values():
            for name in names:
                with self.subTest(name=name):
                    self.assertNotIn(name, defined)
                    self.assertNotIn(name, assigned)

    def test_the_tick_record_writer_and_check_share_one_state_directory(self):
        self.assertIs(self.nogg._TASK_TICK_HOOK_INDEX, sys.modules["task_tick"]._TASK_TICK_HOOK_INDEX)
        self.assertIs(sys.modules["writer_check"]._task_tick_state_dir, self.nogg._task_tick_state_dir)


class Imports(unittest.TestCase):
    def test_each_module_imports_only_the_standard_library_and_named_siblings(self):
        for module in MOVED:
            tree = ast.parse((LIB / f"{module}.py").read_text())
            for node in ast.walk(tree):
                names = ([alias.name for alias in node.names] if isinstance(node, ast.Import)
                         else [node.module] if isinstance(node, ast.ImportFrom) else [])
                for name in names:
                    top = name.split(".")[0]
                    with self.subTest(module=module, name=name):
                        self.assertTrue(top in SIBLINGS or top in sys.stdlib_module_names or top == "__future__",
                                        f"{module} imports {name}")
                        self.assertNotIn(top, ("marshal", "nogg_launch", "importlib"))

    def test_no_module_reads_a_path_at_import_time(self):
        allowed = {"compile", "dataclass"}  # re.compile and the dataclass decorator only
        for module in MOVED:
            tree = ast.parse((LIB / f"{module}.py").read_text())
            for node in tree.body:
                if isinstance(node, (ast.Import, ast.ImportFrom)):
                    continue
                scope = node.decorator_list if isinstance(node, (ast.FunctionDef, ast.ClassDef)) else [node]
                for call in (c for part in scope for c in ast.walk(part) if isinstance(c, ast.Call)):
                    name = getattr(call.func, "attr", None) or getattr(call.func, "id", None)
                    with self.subTest(module=module, line=call.lineno):
                        self.assertIn(name, allowed, f"{module} calls {name} at import time")

if __name__ == "__main__":
    unittest.main()
