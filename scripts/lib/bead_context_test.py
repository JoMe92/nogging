"""Unit tests for the task brief of `nogg bead context` (TASK-AWC-001).

Small and pure: a fixture Bead record and a temporary change folder; the changed
plan is shown in a temporary Git repository. Covers the scenarios of the
agent-work-context requirements on the brief, its sources and its visible gaps.
"""
import unittest

import bead_context as bc

TASKS = """## 1. Demo

- [ ] TASK-DEM-001 [standard] [~100 loc] The demo prints a page count.
  Per design Decisions 2 and 3 and the `demo` requirement on the page count.
  Code under scripts/lib/ and scripts/demo.test.sh; docs in docs/demo.md.
  Tests: small: "The count is printed", "An empty book counts zero".
  Check: new scripts/demo.test.sh. Branch feat/demo-count.

- [ ] TASK-DEM-002 [standard] [~50 loc] A second task.
  Check: scripts/other.test.sh. Branch feat/demo-other.
"""
DESIGN = """## Context

Some context.

## Goals / Non-Goals

**Goals:**

- Count pages.

**Non-Goals:**

- Counting words.
- Printing the book.

## Decisions

### Decision 1: Offline

Every suite is offline.

### Decision 2: The count

The count is the number of pages.

### Decision 3: The empty book

An empty book counts zero.

## Open Questions

None.
"""
SPEC = """## ADDED Requirements

### Requirement: The page count is printed

The demo SHALL print the page count.

#### Scenario: The count is printed

- **WHEN** the demo runs
- **THEN** it prints the count

### Requirement: Nothing else is printed

The demo SHALL print nothing else.

#### Scenario: Only the count

- **WHEN** the demo runs
- **THEN** it prints one line
"""
AGENTS = """# Agent instructions

## Hard rules

1. Execution agents must not edit `openspec/`. Planning does.
2. Work only on a claimed Bead.

## Other

3. Not a hard rule.
"""
RULE = """---
paths:
  - "scripts/**/*.test.sh"
---

# Tests
"""
EVERYWHERE = "# Applies to every file\n"
CREATED = "2026-01-02T00:00:00Z"


class ParserTest(unittest.TestCase):
    def test_cited_decisions(self):
        self.assertEqual(bc.cited_decisions("Per design Decision 2 and the requirements."), [(None, 2)])
        self.assertEqual(bc.cited_decisions("Per design Decisions 3 and 4."), [(None, 3), (None, 4)])
        self.assertEqual(bc.cited_decisions("Decisions 13 to 15"), [(None, 13), (None, 14), (None, 15)])
        self.assertEqual(bc.cited_decisions("(`pi-harness-parity` Decision 13) and Decision 1"),
                         [("pi-harness-parity", 13), (None, 1)])

    def test_paths_globs_and_branches(self):
        block = "Per x. New `.pi/extensions/a.ts` and scripts/lib/; docs/a.md, CHANGELOG.md. Branch feat/x-y."
        self.assertEqual(bc.named_paths(block), [".pi/extensions/a.ts", "scripts/lib/", "docs/a.md", "CHANGELOG.md"])
        self.assertEqual(bc.task_branch(["  Check: x. Branch feat/x-y."]), "feat/x-y")
        for glob, path, hit in (("scripts/**/*.test.sh", "scripts/a.test.sh", True),
                                ("scripts/**/*.test.sh", "scripts/lib/a.test.sh", True),
                                ("scripts/**/*.test.sh", "scripts/a.sh", False),
                                ("openspec/**", "openspec/changes/x/tasks.md", True),
                                ("console/test/**", "console/src/a.js", False),
                                ("docs/*.{md,txt}", "docs/a.txt", True),
                                ("./docs/[ab].md", "docs/b.md", True)):
            self.assertEqual(bc.glob_match(glob, path), hit, (glob, path))
        self.assertEqual(bc.rule_globs('---\npaths: ["a/**", \'b/*\']\n---\n'), ["a/**", "b/*"])

    def test_a_tick_is_not_a_plan_change(self):
        tick = ("--- a/openspec/changes/demo/tasks.md\n+++ b/openspec/changes/demo/tasks.md\n"
                "@@ -3 +3 @@\n-- [ ] TASK-DEM-001 x\n+- [x] TASK-DEM-001 x\n")
        self.assertTrue(bc.tick_only(tick))
        self.assertFalse(bc.tick_only(tick.replace("+- [x] TASK-DEM-001 x", "+- [x] TASK-DEM-001 y")))
        self.assertFalse(bc.tick_only(tick.replace("tasks.md", "design.md")))


class FixtureParserTest(unittest.TestCase):
    def test_the_task_block_runs_to_the_next_task(self):
        start, block = bc.task_block(TASKS, "TASK-DEM-001")
        self.assertEqual((start, len(block)), (3, 5))
        self.assertTrue(block[-1].startswith("  Check: new scripts/demo.test.sh."))
        self.assertIsNone(bc.task_block(TASKS, "TASK-DEM-404"))
        self.assertEqual(bc.task_branch(block), "feat/demo-count")

    def test_decisions_requirements_and_non_goals(self):
        found = bc.decisions(DESIGN)
        self.assertEqual(sorted(found), [1, 2, 3])
        self.assertEqual(found[2][:2], ("The count", 22))
        self.assertEqual(found[3][2], ["### Decision 3: The empty book", "", "An empty book counts zero."])
        self.assertEqual([(name, start, scenarios) for name, start, _body, scenarios in bc.requirements(SPEC)],
                         [("The page count is printed", 3, ["The count is printed"]),
                          ("Nothing else is printed", 12, ["Only the count"])])
        self.assertEqual(bc.non_goals(DESIGN), (13, ["- Counting words.", "- Printing the book."]))

    def test_hard_rules_and_their_first_sentence(self):
        self.assertEqual(bc.hard_rules(AGENTS), [(1, "Execution agents must not edit `openspec/`.", 5),
                                                (2, "Work only on a claimed Bead.", 6)])

    def test_notes_give_progress_hand_off_and_discoveries(self):
        notes = {"notes": "progress: one\nDiscovery (blocking): a\nprogress: two; next: three\n"
                          "handoff: to codex\nnext step: four\n\nlater line"}
        self.assertEqual(bc.newest_progress(notes), "two; next: three")
        self.assertEqual(bc.newest_handoff(notes), ["handoff: to codex", "next step: four"])
        self.assertEqual(bc.next_from(["handoff: to codex", "next step: four"]), "four")
        self.assertEqual(bc.discovery_lines(notes), ["Discovery (blocking): a"])
        self.assertIsNone(bc.newest_handoff({"notes": "progress: x"}))


if __name__ == "__main__":
    unittest.main(verbosity=2)
