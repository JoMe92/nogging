"""Characterize the distinct plan-commit contracts before sharing patterns."""
import unittest

import console_api_delivery
import console_api_diff
import console_api_evidence
import console_api_health
import console_api_plan
import console_api_ticket_detail
import console_api_tickets
import console_api_work_record
import console_automation
import console_ticket_compare
import console_ticket_evidence
import console_ticket_grants
import console_ticket_review
import planner_integration
import release_scope
import spec_ids


class SpecIdsTest(unittest.TestCase):
    def assert_shape(self, pattern, value, accepted):
        with self.subTest(pattern=pattern.pattern, value=value):
            self.assertEqual(bool(pattern.match(value)), accepted)
            self.assertEqual(bool(pattern.fullmatch(value)), accepted)

    def test_change_names(self):
        for name in ('a', '0', 'a1-2-b', 'archive'):
            self.assert_shape(spec_ids.KEBAB_NAME, name, True)
        for name in ('', '-a', 'a-', 'a--b', 'A', 'a_b', '../a', 'a\n'):
            self.assert_shape(spec_ids.KEBAB_NAME, name, False)

    def test_task_ids(self):
        for task in ('TASK-A-0', 'TASK-AOC-002', 'TASK-9Z-1234'):
            self.assert_shape(spec_ids.TASK_ID, task, True)
        for task in ('TASK--1', 'TASK-a-1', 'TASK-A-', 'TASK-A-B-1',
                     'task-A-1', 'TASK-A-1\n', 'TASK-A-1x'):
            self.assert_shape(spec_ids.TASK_ID, task, False)

    def test_commit_length_boundaries(self):
        cases = (
            (spec_ids.COMMIT_ABBREV, range(7, 65)),
            (spec_ids.COMMIT_RANGE, range(40, 65)),
            (spec_ids.COMMIT_FULL, (40, 64)),
        )
        for pattern, accepted in cases:
            for size in (0, 6, 7, 8, 39, 40, 41, 63, 64, 65):
                self.assert_shape(pattern, 'a' * size, size in accepted)

    def test_commit_alphabet_and_anchors(self):
        valid = '0123456789abcdef' * 4
        for pattern in (spec_ids.COMMIT_ABBREV, spec_ids.COMMIT_RANGE,
                        spec_ids.COMMIT_FULL):
            self.assert_shape(pattern, valid, True)
            for invalid in (valid.upper(), 'g' + valid[1:], valid + '\n',
                            ' ' + valid, valid[:-1] + '/', valid + '^'):
                self.assert_shape(pattern, invalid, False)

    def test_api_id_refusals(self):
        for reader, pattern, invalid in (
            ('health', console_api_health.HEAD, 'a' * 6),
            ('delivery', console_api_delivery.SHA, 'a' * 65),
            ('diff', console_api_diff.COMMIT, 'a' * 41),
            ('plan', console_api_plan.COMMIT, 'a' * 7),
            ('tickets', console_api_tickets.TASK_ID, 'TASK-a-1'),
        ):
            with self.subTest(reader=reader):
                self.assertIsNone(pattern.fullmatch(invalid))

    def test_inline_reader_refusals(self):
        block = console_api_work_record.commits_block([{'sha': 'abcdef'}], {}, str)
        self.assertEqual(block['items'], [])
        review = {'verdict': 'accepted', 'plan_commit': 'f' * 65}
        bead = {'metadata': {'nogg_review': [review]}}
        rounds = console_api_ticket_detail.review_rounds(bead, None)
        self.assertIsNone(rounds[0]['plan_commit'])
        self.assertIsNone(console_api_evidence.criteria_view([], [], 'a' * 39, None))

    def test_ticket_commit_refusals(self):
        for reader, pattern, invalid in (
            ('grant', console_ticket_grants.PLAN_COMMIT, 'a' * 6),
            ('review', console_ticket_review.PLAN_COMMIT, 'a' * 65),
            ('evidence', console_ticket_evidence.REVISION, 'a' * 39),
            ('automation', console_automation.SHA, 'a' * 40 + '\n'),
            ('compare', console_ticket_compare.FULL_COMMIT, 'a' * 41),
        ):
            with self.subTest(reader=reader):
                self.assertIsNone(pattern.fullmatch(invalid))

    def test_plan_commit_readers(self):
        # A policy change must explicitly update the affected reader rows.
        widths = (7, 40, 41, 64)
        readers = (
            ('grant', console_ticket_grants.PLAN_COMMIT, (7, 40, 41, 64)),
            ('review', console_ticket_review.PLAN_COMMIT, (7, 40, 41, 64)),
            ('release', release_scope.SHA, (40, 41, 64)),
            ('automation', console_automation.SHA, (40, 41, 64)),
            ('plan', console_api_plan.COMMIT, (40, 64)),
            ('compare', console_ticket_compare.FULL_COMMIT, (40, 64)),
            ('integration', planner_integration.SHA, (40, 64)),
        )
        for reader, pattern, accepted in readers:
            with self.subTest(reader=reader):
                actual = tuple(n for n in widths if pattern.fullmatch('f' * n))
                self.assertEqual(actual, accepted)


if __name__ == '__main__':
    unittest.main()
