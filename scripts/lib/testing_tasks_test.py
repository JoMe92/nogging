"""Unit tests for the tasks.md `Check:` and `Tests:` field checks.

Covers the scenarios of the test-policy requirements "A new task may not demand
the full suite" and "A task names its tests and their size", and of the
adaptive-ceremony requirement "Validation notes code identifiers in task
text". Pure: task blocks and the set of mapped task IDs are passed in.
"""
import unittest

from testing_tasks import (code_identifiers, full_suite_match, task_fields, task_format_findings,
                           tests_field_ok)


def block(check=None, tests="small Scenario \"A\"."):
    parts = ["Do the thing."]
    if tests is not None:
        parts.append(f"Tests: {tests}")
    if check is not None:
        parts.append(f"Check: {check}")
    parts.append("Branch docs/.")
    return " ".join(parts)


def findings(text, mapped=()):
    return task_format_findings([("TASK-X-001", text)], set(mapped), "demo")


class FullSuiteCheck(unittest.TestCase):
    def test_new_task_demanding_the_full_suite_is_refused_and_quoted(self):
        refusals, notes = findings(block("scripts/test"))
        self.assertEqual(len(refusals), 1)
        self.assertIn("TASK-X-001", refusals[0])
        self.assertIn('"scripts/test"', refusals[0])
        self.assertEqual(notes, [])

    def test_every_full_suite_wording_matches(self):
        for check in ("./scripts/test.", "the full suite", "run the whole test suite",
                      "Entire suite green", "`nogg test full`", "scripts/test, then lint"):
            self.assertTrue(full_suite_match(check), check)

    def test_named_suites_and_selectors_pass(self):
        for check in ("scripts/session-dispatch.test.sh", "scripts/test --only a.test.sh",
                      "scripts/test-changed", "scripts/test.sh", "scripts/lib/x_test.py",
                      "nogg test bead", "nogg test changed"):
            self.assertIsNone(full_suite_match(check), check)
        self.assertEqual(findings(block("scripts/session-dispatch.test.sh"))[0], [])

    def test_approved_task_gets_a_note_not_a_refusal(self):
        refusals, notes = findings(block("scripts/test"), mapped={"TASK-X-001"})
        self.assertEqual(refusals, [])
        self.assertEqual(len(notes), 1)
        self.assertIn("TASK-X-001", notes[0])

    def test_only_the_check_field_is_read(self):
        text = block("scripts/session-dispatch.test.sh").replace(
            "Do the thing.", "Do the thing; run the full suite in CI.")
        self.assertEqual(findings(text), ([], []))

    def test_quoted_labels_in_prose_do_not_start_a_field(self):
        text = ("Parse `Check:` and `Tests:` fields. Tests: small Scenario \"A\". "
                "Check: scripts/a.test.sh. Branch docs/.")
        fields = task_fields(text)
        self.assertEqual(fields["check"], "scripts/a.test.sh.")
        self.assertTrue(fields["tests"].startswith("small"))
        self.assertEqual(findings(text), ([], []))

    def test_a_task_without_a_check_field_is_not_refused(self):
        self.assertEqual(findings(block(None))[0], [])


class TestsField(unittest.TestCase):
    def test_a_task_without_the_field_gets_a_note_naming_it(self):
        refusals, notes = findings(block("scripts/a.test.sh", tests=None))
        self.assertEqual(refusals, [])
        self.assertEqual(len(notes), 1)
        self.assertIn("TASK-X-001", notes[0])
        self.assertIn("demo", notes[0])

    def test_a_field_naming_no_size_gets_a_note(self):
        self.assertEqual(len(findings(block(None, tests="the scenarios"))[1]), 1)

    def test_a_documentation_task_gets_no_note(self):
        self.assertEqual(findings(block(None, tests="none (documentation only)."))[1], [])

    def test_none_needs_a_reason(self):
        self.assertFalse(tests_field_ok("none"))
        self.assertTrue(tests_field_ok("None: documentation only"))

    def test_each_size_is_accepted(self):
        for size in ("small", "medium", "large"):
            self.assertTrue(tests_field_ok(f"{size} a scenario"), size)

    def test_one_note_lists_every_task_that_lacks_the_field(self):
        blocks = [("TASK-X-001", block(None, tests=None)), ("TASK-X-002", block(None, tests=None)),
                  ("TASK-X-003", block(None))]
        _, notes = task_format_findings(blocks, set(), "demo")
        self.assertEqual(len(notes), 1)
        self.assertIn("TASK-X-001, TASK-X-002", notes[0])
        self.assertNotIn("TASK-X-003", notes[0])


def task(text):
    return f'{text} Tests: small Scenario "A". Check: scripts/a.test.sh. Branch docs/.'


class CodeIdentifiers(unittest.TestCase):
    """The note is on only when the caller says the mode is not `always-full`."""

    def notes(self, text, code_notes=True):
        refusals, notes = task_format_findings([("TASK-X-001", task(text))], set(), "demo",
                                               code_notes=code_notes)
        self.assertEqual(refusals, [])
        return notes

    def test_a_function_name_is_noted(self):
        notes = self.notes("Make `parse_config()` reject an empty file.")
        self.assertEqual(len(notes), 1)
        self.assertIn("demo", notes[0])
        self.assertIn("TASK-X-001", notes[0])
        self.assertIn("`parse_config()`", notes[0])

    def test_paths_and_commands_are_not_noted(self):
        text = ("Change `scripts/lib/ceremony.py` and `ceremony.py`, run `nogg quick` and "
                "`./scripts/nogg triage \"<description>\" --kind bug`, read `ceremony.mode`.")
        self.assertEqual(code_identifiers(task(text)), [])
        self.assertEqual(self.notes(text), [])

    def test_an_upper_case_constant_is_noted(self):
        self.assertEqual(code_identifiers(task("Raise MAX_RETRIES and `DEFAULT_TTL` to 5.")),
                         ["MAX_RETRIES", "DEFAULT_TTL"])
        self.assertIn("`MAX_RETRIES`", self.notes("Raise MAX_RETRIES to 5.")[0])

    def test_configuration_keys_and_flags_are_not_noted(self):
        text = ("Read `task_sizing.bead_prod_lines` and `ceremony.fast_lane.max_files`; add "
                "`--public-interface`, `--files <n>` and `-q`; label it `ceremony:fast`, mode "
                "`always-full`, state `needs-spec`, tag `[~80 loc: security fix]`.")
        self.assertEqual(code_identifiers(task(text)), [])

    def test_nothing_is_noted_under_always_full(self):
        text = "Make `parse_config()` set MAX_RETRIES through `RetryPolicy`."
        self.assertEqual(self.notes(text, code_notes=False), [])
        self.assertEqual(findings(task(text)), ([], []))

    def test_names_in_backticks_are_noted(self):
        text = "Move `resolve_state` into `SessionStore` and `openDetail`; call `load(path, strict=True)`."
        self.assertEqual(code_identifiers(task(text)),
                         ["resolve_state", "SessionStore", "openDetail", "load(path, strict=True)"])

    def test_a_call_in_plain_prose_is_noted_but_prose_is_not(self):
        self.assertEqual(code_identifiers(task("Have store.locked() guard the write.")),
                         ["store.locked()"])
        text = "The Bead(s) of a change (see the API and CI notes) keep snake case names out."
        self.assertEqual(code_identifiers(task(text)), [])

    def test_the_tests_and_check_fields_are_not_read(self):
        text = ('Reject an empty file. Tests: small `parse_config()` rejects MAX_RETRIES. '
                'Check: scripts/a.test.sh `run_all()`. Branch docs/.')
        self.assertEqual(code_identifiers(text), [])
        self.assertEqual(task_format_findings([("TASK-X-001", text)], set(), "demo",
                                              code_notes=True), ([], []))

    def test_shell_variables_and_paths_around_a_constant_are_not_noted(self):
        text = "Write under $CODEX_HOME/prompts, set `NOGGING_WRITER=planning git commit`, keep docs/READ_ME.md."
        self.assertEqual(code_identifiers(task(text)), [])

    def test_one_note_per_task_names_each_identifier_once(self):
        text = "`parse_config()` then `parse_config()` and `a_b`, `c_d`, `e_f`, `g_h`, `i_j`, `k_l`."
        notes = self.notes(text)
        self.assertEqual(len(notes), 1)
        self.assertEqual(notes[0].count("`parse_config()`"), 1)
        self.assertIn("and 2 more", notes[0])
        self.assertNotIn("`k_l`", notes[0])

    def test_the_note_joins_the_other_task_format_findings(self):
        text = "Make `parse_config()` reject an empty file. Check: scripts/test. Branch docs/."
        refusals, notes = task_format_findings([("TASK-X-001", text)], set(), "demo",
                                               code_notes=True)
        self.assertEqual(len(refusals), 1)
        self.assertEqual(len(notes), 2)


if __name__ == "__main__":
    unittest.main()
