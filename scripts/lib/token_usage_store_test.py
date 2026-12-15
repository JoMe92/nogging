"""Storage contract tests; real embedded Dolt checks run when installed."""
import importlib.machinery
import importlib.util
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import unittest
from unittest import mock

import token_usage_store
from token_usage_store import (LeaseAbsent, LeaseBusy, Store, StoreError, StoreTimeout, StoreUnavailable, fact,
                               latest_revisions)

ROOT = Path(__file__).resolve().parents[2]
loader = importlib.machinery.SourceFileLoader('nogg_storage_test', str(ROOT / 'scripts/nogg'))
spec = importlib.util.spec_from_loader(loader.name, loader)
nogg = importlib.util.module_from_spec(spec)
import sys
sys.modules[loader.name] = nogg
loader.exec_module(nogg)


def event(**changes):
    return dict(source_id='codex:conversation', event_id='response', revision='first',
                source_ordinal=0, input_tokens=12, output_tokens=3, **changes)


class IdentityTests(unittest.TestCase):
    def test_allowlist_and_unknowns(self):
        identity, content, data = fact('usage_events', event())
        self.assertIsNone(data['cache_write_tokens'])
        self.assertEqual(fact('usage_events', dict(reversed(list(event().items()))))[:2], (identity, content))
        for change in ({'transcript': 'private'}, {'path': '/copied'}, {'device_id': 'importer'},
                       {'input_tokens': True}, {'input_tokens': -1}, {'source_ordinal': None},
                       {'raw_usage': {'secret': 1}}):
            with self.assertRaises(StoreError):
                fact('usage_events', event() | change)
        self.assertEqual(fact('usage_events', event() | {'cache_read_tokens': 0})[2]['cache_read_tokens'], 0)


class CurrentRevisionTests(unittest.TestCase):
    def test_latest_revision_matches_view_semantics(self):
        rows = [dict(source_id='s', event_id='e', source_ordinal=0, rev='old'),
                dict(source_id='s', event_id='e', source_ordinal=2, rev='new'),
                dict(source_id='s', event_id='e', source_ordinal=1, rev='mid'),
                dict(source_id='s', event_id='other', source_ordinal=0, rev='only'),
                dict(source_id='t', event_id='e', source_ordinal=5, rev='other-source'),
                dict(source_id='s', event_id='e', source_ordinal=None, rev='null-ordinal'),
                dict(source_id=None, event_id='e', source_ordinal=9, rev='null-key'),
                dict(source_id='u', event_id='tie', source_ordinal=3, rev='tie-a'),
                dict(source_id='u', event_id='tie', source_ordinal=3, rev='tie-b')]
        # NOT EXISTS keeps a row unless a same-key row has a greater ordinal; SQL
        # NULLs never compare, so NULL keys/ordinals are kept and never supersede.
        self.assertEqual([r['rev'] for r in latest_revisions(rows)],
                         ['new', 'only', 'other-source', 'null-ordinal', 'null-key', 'tie-a', 'tie-b'])
        self.assertEqual(latest_revisions([]), [])


class WindowReadTests(unittest.TestCase):
    """TASK-AIR-001: the windowed read's SQL and the batched Dolt result."""

    def test_window_sql_widens_by_two_days_and_keeps_untimed_and_keyless_rows(self):
        import datetime as dt
        utc = dt.timezone.utc
        sql = token_usage_store.window_sql('usage_events', dt.datetime(2026, 10, 5, tzinfo=utc),
                                           dt.datetime(2026, 10, 12, tzinfo=utc))
        hexed = lambda day: "X'%s'" % day.encode().hex()
        self.assertIn(f'source_timestamp >= CONVERT({hexed("2026-10-03")}', sql)
        self.assertIn(f'source_timestamp < CONVERT({hexed("2026-10-14")}', sql)
        self.assertIn('source_timestamp IS NULL', sql)
        self.assertIn('NOT REGEXP', sql)
        self.assertIn('source_id IS NULL OR event_id IS NULL', sql)
        # The whole-history window never overflows a datetime.
        token_usage_store.window_sql('usage_events', dt.datetime.min.replace(tzinfo=utc),
                                     dt.datetime.max.replace(tzinfo=utc))

    def test_query_many_reads_one_document_per_statement(self):
        store = Store(ROOT, nogg.canonical_repository_state)
        with mock.patch.object(store, '_dolt', return_value='{"rows": [{"a":1}]}\n{}\n\n{"rows": [{"b":2}]}\n'):
            self.assertEqual(store.query_many(['a', 'b', 'c']), [[{'a': 1}], [], [{'b': 2}]])
        with mock.patch.object(store, '_dolt', return_value='{}\n'):
            with self.assertRaises(StoreUnavailable):
                store.query_many(['a', 'b'])


class ConsoleUsageTimeoutTests(unittest.TestCase):
    def test_a_timed_out_token_read_degrades_only_the_tokens_section(self):
        import datetime as dt
        import console_api_usage
        rep = nogg.usage_report_module()
        seen = []
        def timed_out(store, timeout=None, span=None):
            seen.append((timeout, span))
            raise StoreTimeout('local Dolt timed out after 6s', 6)
        now = dt.datetime(2026, 12, 15, 10, tzinfo=dt.timezone.utc)
        quota = {'state': 'ok', 'harnesses': []}
        with mock.patch.object(rep, 'load_facts', timed_out), \
                mock.patch.object(console_api_usage, 'quota_section', return_value=quota):
            data = nogg.console_usage_data(lambda: now)
        self.assertEqual(data, {'quota': quota, 'tokens': {'state': 'unavailable', 'error': 'source_error'}})
        # One bounded read, near the 7-day window that holds the day's.
        self.assertEqual(len(seen), 1)
        self.assertLessEqual(seen[0][0], 6.0)
        self.assertEqual(seen[0][1], (dt.datetime(2026, 12, 9, tzinfo=dt.timezone.utc),
                                      dt.datetime(2026, 12, 16, tzinfo=dt.timezone.utc)))


class DoltBoundTests(unittest.TestCase):
    """Timeouts and missing Dolt are distinguished; SQL is never echoed."""

    def run_with(self, error):
        store = Store(Path('/nonexistent'), lambda _: {'state_dir': '/nonexistent'})
        def fake(*args, **kwargs):
            self.seen = kwargs.get('timeout')
            raise error
        original = token_usage_store.subprocess.run
        token_usage_store.subprocess.run = fake
        try:
            store.query('SELECT secret_payload FROM usage_events', timeout=0.5)
        finally:
            token_usage_store.subprocess.run = original

    def test_timeout_and_unavailable_texts(self):
        with self.assertRaises(StoreTimeout) as timed_out:
            self.run_with(subprocess.TimeoutExpired(['dolt'], 0.5))
        self.assertEqual((self.seen, timed_out.exception.seconds), (0.5, 0.5))
        self.assertIn('timed out after 0.5s', str(timed_out.exception))
        self.assertIsInstance(timed_out.exception, StoreUnavailable)   # collectors still retain pending facts
        with self.assertRaises(StoreUnavailable) as missing:
            self.run_with(FileNotFoundError('dolt'))
        self.assertNotIsInstance(missing.exception, StoreTimeout)
        self.assertIn('could not run', str(missing.exception))
        for ctx in (timed_out, missing):
            self.assertNotIn('secret_payload', str(ctx.exception))
        self.assertEqual(Store.TIMEOUT, 120)   # writers keep the generous default bound

    def test_nogg_readers_are_bounded_and_name_the_remedy(self):
        import token_usage_report as rep
        store = Store(Path('/nonexistent'), lambda _: {'state_dir': '/nonexistent'})
        def raising(exc):
            def loader(_store, timeout=None):
                self.bound = timeout
                raise exc
            return loader
        with mock.patch.dict(nogg.CFG, {'token_usage_query_timeout_seconds': 7}):
            with self.assertRaises(RuntimeError) as ctx:
                nogg.load_usage_store(rep, store, 'report', raising(StoreTimeout('local Dolt timed out after 7s', 7)))
        self.assertEqual(self.bound, 7.0)
        self.assertIn('token-usage report: local Dolt query timed out after 7s', str(ctx.exception))
        self.assertIn('raise token_usage_query_timeout_seconds', str(ctx.exception))
        with self.assertRaises(RuntimeError) as ctx:
            nogg.load_usage_store(rep, store, 'status', raising(StoreUnavailable('local Dolt could not run')))
        self.assertIn('token-usage status: local Dolt could not run', str(ctx.exception))
        refusal = StoreError('unsupported usage schema/identity version; owner-controlled migration required')
        with self.assertRaises(StoreError) as ctx:   # other store errors pass through unchanged
            nogg.load_usage_store(rep, store, 'report', raising(refusal))
        self.assertIs(ctx.exception, refusal)
        for bad in (True, 0, -1, 'slow', None):
            with mock.patch.dict(nogg.CFG, {'token_usage_query_timeout_seconds': bad}):
                self.assertEqual(nogg.usage_query_timeout(), 30.0, bad)


class ReadLeaseTests(unittest.TestCase):
    """The lease against the writer lock. These contract checks need no Dolt; the old
    dashboard suite's separate real-Dolt process proof is recorded as a discovery."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='nogg-lease-')
        self.addCleanup(self.temp.cleanup)
        self.state = Path(self.temp.name)
        self.store = Store(self.state, lambda _: {'state_dir': str(self.state)})

    def tree(self):
        return sorted((str(p.relative_to(self.state)), p.stat().st_mode, p.stat().st_mtime_ns)
                      for p in self.state.rglob('*'))

    def test_a_missing_lock_creates_nothing(self):
        with self.assertRaises(LeaseAbsent):
            with self.store.read_lease():
                self.fail('no lease without a lock file')
        self.assertEqual(self.tree(), [])

    def test_a_held_writer_lock_refuses_the_lease(self):
        with self.store.locked():
            with self.assertRaises(LeaseBusy):
                with self.store.read_lease():
                    self.fail('no lease while a writer is inside')

    def test_the_lease_changes_nothing_and_is_released(self):
        with self.store.locked():
            pass
        before = self.tree()
        with self.store.read_lease():
            with self.store.read_lease():      # readers share it
                pass
        self.assertEqual(self.tree(), before)
        with self.store.locked():              # released: an exclusive lock is free again
            pass

    def test_a_writer_waits_for_the_lease(self):
        with self.store.locked():
            pass
        entered = threading.Event()
        def writer():
            with self.store.locked():
                entered.set()
        thread = threading.Thread(target=writer)
        with self.store.read_lease():
            thread.start()
            self.assertFalse(entered.wait(0.2), 'the writer entered during the lease')
        self.assertTrue(entered.wait(10), 'the writer never entered')
        thread.join()

    def test_a_dolt_call_under_the_lease_holds_it_too(self):
        """A stub `dolt` lists its own descriptors: the lease must reach the child, so
        it outlives a reader killed mid-read, and must not reach a later call."""
        with self.store.locked():
            pass
        self.store.database.mkdir(mode=0o700)
        stub = self.state / 'bin'
        stub.mkdir()
        (stub / 'dolt').write_text('#!/bin/sh\nfor f in /proc/$$/fd/*; do readlink "$f"; done\nexit 0\n')
        (stub / 'dolt').chmod(0o755)
        with mock.patch.dict(os.environ, {'PATH': f"{stub}{os.pathsep}{os.environ['PATH']}"}):
            with self.store.read_lease():
                inside = self.store._dolt('sql')
            outside = self.store._dolt('sql')
        self.assertIn('collector.lock', inside)
        self.assertNotIn('collector.lock', outside)

    def test_one_budget_caps_several_calls(self):
        seen = []
        def fake(*args, **kwargs):
            seen.append(kwargs['timeout'])
            return subprocess.CompletedProcess(args, 0, '{}', '')
        left = iter((45.0, 12.5))
        with mock.patch.object(token_usage_store.subprocess, 'run', fake):
            self.store.query('SELECT 1', timeout=lambda: next(left))
            self.store.query('SELECT 1', timeout=lambda: next(left))
        self.assertEqual(seen, [45.0, 12.5])


class CompactionTests(unittest.TestCase):
    """TASK-AIT-001: compaction past token_usage_compact_mb, without Dolt."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='nogg-compact-')
        self.addCleanup(self.temp.cleanup)
        self.state = Path(self.temp.name)
        self.store = Store(self.state, lambda _: {'state_dir': str(self.state)})
        self.store.database.mkdir(parents=True)
        (self.store.database / 'journal').write_bytes(b'x' * 1000)
        self.store.compact_bytes = 500
        self.calls = []

    def gc(self, fail=False):
        def run(*args, **kwargs):
            self.calls.append((args, kwargs.get('timeout')))
            if fail:
                return subprocess.CompletedProcess(args, 1, '', 'boom')
            (self.store.database / 'journal').write_bytes(b'x' * 100)
            return subprocess.CompletedProcess(args, 0, '', '')
        return mock.patch.object(token_usage_store.subprocess, 'run', run)

    def test_threshold_arithmetic_from_the_recorded_size(self):
        due = token_usage_store.compaction_due
        self.assertTrue(due(1000, {}, 500))
        self.assertFalse(due(1000, {'size_after': 500}, 500))
        self.assertTrue(due(1001, {'size_after': 500}, 500))
        self.assertFalse(due(10 ** 12, {}, None))

    def test_growth_past_the_threshold_compacts_and_records_the_size(self):
        with self.gc():
            result = self.store._maybe_compact()
        self.assertEqual((result['state'], result['size_before'], result['size_after']), ('compacted', 1000, 100))
        self.assertEqual(self.calls[0][0][0][:2], ['dolt', 'gc'])
        self.assertEqual(self.store.compaction_state()['size_after'], 100)
        with self.gc():
            self.assertIsNone(self.store._maybe_compact())   # 100 is not 500 above 100

    def test_a_pass_with_too_little_budget_leaves_it_for_later(self):
        import time
        (self.store.root / 'compaction.json').write_text('{"size_after": 0, "seconds": 30}')
        with self.gc(), self.store.bounded(time.monotonic() + 10):
            self.assertEqual(self.store._maybe_compact()['state'], 'deferred')
        self.assertEqual(self.calls, [])
        with self.gc(), self.store.bounded(time.monotonic() + 40):   # covers 30 s: runs, uncapped
            self.assertEqual(self.store._maybe_compact()['state'], 'compacted')
        self.assertEqual(self.calls[0][1], Store.GC_TIMEOUT)

    def test_without_a_record_a_short_pass_assumes_sixty_seconds(self):
        import time
        with self.gc(), self.store.bounded(time.monotonic() + 50):
            self.assertEqual(self.store._maybe_compact()['state'], 'deferred')

    def test_a_failed_compaction_keeps_the_recorded_size_and_reports(self):
        (self.store.root / 'compaction.json').write_text('{"size_after": 200, "seconds": 1}')
        with self.gc(fail=True):
            result = self.store._maybe_compact()
        self.assertEqual(result['state'], 'failed')
        self.assertIn('failed', result['error'])
        self.assertEqual(self.store.compaction_state()['size_after'], 200)

    def test_a_reader_during_a_compaction_is_told_busy(self):
        (self.store.root / 'collector.lock').touch()
        seen = []
        def run(*args, **kwargs):
            try:
                with self.store.read_lease():
                    seen.append('read')
            except LeaseBusy:
                seen.append('busy')
            return subprocess.CompletedProcess(args, 0, '', '')
        (self.store.database / '.dolt').mkdir()
        with mock.patch.object(token_usage_store.subprocess, 'run', run):
            self.store.compact()
        self.assertEqual(seen, ['busy'])


class DrainAuthorityTests(unittest.TestCase):
    """TASK-AIT-001: `collect --drain` is the operator's or the orchestrator's."""

    def run_drain(self, rec):
        import argparse
        args = argparse.Namespace(usage_command='collect', drain=True, json=False, session=None)
        with mock.patch.object(nogg, 'calling_session_record', return_value=rec), \
                mock.patch.object(nogg, 'session_records', return_value=[]), \
                mock.patch.object(nogg, 'collect_store', side_effect=AssertionError('store accessed')) as store:
            try:
                nogg.token_usage_command(args)
            except AssertionError:
                pass
        return store.called

    def test_a_lead_is_refused_before_store_access(self):
        rec = {'name': 'sf-lead-x', 'role': 'lead', 'profile': 'trusted'}
        with self.assertRaisesRegex(RuntimeError, 'operator or the orchestrator'):
            self.run_drain(rec)

    def test_the_operator_and_the_orchestrator_reach_the_store(self):
        self.assertTrue(self.run_drain(None))
        self.assertTrue(self.run_drain({'name': 'nogg-orchestrator-x', 'role': 'orchestrator'}))


@unittest.skipUnless(shutil.which('dolt'), 'embedded Dolt not installed')
class DoltTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='nogg-usage-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.repo = self.root / 'main'
        self.repo.mkdir()
        self.git('init', '-b', 'develop')
        self.git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '--allow-empty', '-m', 'init')
        self.store = Store(self.repo, nogg.canonical_repository_state)
        self.meta = self.store.initialize()

    def git(self, *args):
        subprocess.run(['git', '-C', str(self.repo), *args], check=True, capture_output=True)

    def test_windowed_load_keeps_every_revision_and_matches_the_full_scan(self):
        """TASK-AIR-001: a report over facts loaded for its window equals one over a full scan."""
        import datetime as dt
        import token_usage_report as tr
        from token_usage_report_test import Facts, at, NOW, UTC
        from token_usage_store import FIELDS
        facts = Facts().segment('s1', 'lead-a', start=at(0, day=2), end=at(23, day=11)) \
            .boundary('s1', 0, at(0, day=2)) \
            .usage('s1', 'old', at(9, day=1)).usage('s1', 'week', at(9, day=6), input=300) \
            .usage('s1', 'today', at(9), input=200).usage('s1', 'untimed', None, input=7) \
            .usage('s1', 'late', at(1, day=15))
        # A fact whose first revision lies before the 7-day window and whose latest
        # lies inside it, and one the other way round: both answer as a full scan.
        moved_in = dict(facts.tables['usage_events'][0], event_id='moved-in', revision='v2', source_ordinal=1,
                        source_timestamp=at(10), input_tokens=900)
        moved_out = dict(facts.tables['usage_events'][2], event_id='moved-out')
        facts.tables['usage_events'] += [dict(facts.tables['usage_events'][0], event_id='moved-in'), moved_in,
                                         moved_out, dict(moved_out, revision='v2', source_ordinal=1,
                                                         source_timestamp=at(9, day=1), input_tokens=50)]
        records = [(table, {k: r[k] for k in FIELDS[table]}) for table, rows in facts.tables.items() for r in rows]
        self.store.append(records)

        week = (dt.datetime(2026, 10, 5, tzinfo=UTC), dt.datetime(2026, 10, 12, tzinfo=UTC))
        meta, full = tr.load_facts(self.store)
        _, windowed = tr.load_facts(self.store, span=week)
        ids = sorted(f['event_id'] for f in windowed['usage_events'])
        self.assertEqual(ids, ['moved-in', 'moved-out', 'today', 'untimed', 'week'])
        latest = {f['event_id']: f['input_tokens'] for f in windowed['usage_events']}
        self.assertEqual((latest['moved-in'], latest['moved-out']), (900, 50))
        self.assertEqual(len(full['usage_events']), 7)
        for table in ('session_segments', 'lifecycle_events', 'attribution_events'):
            self.assertEqual(windowed[table], full[table])
        day = (dt.datetime(2026, 10, 11, tzinfo=UTC), week[1])
        for lo, hi in (day, week):
            for group in tr.GROUPS:
                self.assertEqual(tr.report(windowed, meta, lo, hi, group, {}, NOW),
                                 tr.report(full, meta, lo, hi, group, {}, NOW))
        totals = tr.report(windowed, meta, *week, 'bead', {}, NOW)['rows'][0]['tokens']['input_tokens']
        self.assertEqual(totals, 300 + 200 + 900)

    def test_worktrees_revisions_collisions_and_transactions(self):
        linked = self.root / 'linked'
        self.git('worktree', 'add', '-b', 'linked', str(linked))
        other = Store(linked, nogg.canonical_repository_state)
        self.assertEqual(other.database, self.store.database)
        device = self.store.device()
        self.assertEqual(device, other.device())
        self.assertEqual(self.store.append([('usage_events', event())], {'codex:conversation': device}), 2)
        before = self.store._dolt('log', '-n', '1')
        self.assertEqual(other.append([('usage_events', event())]), 0)
        self.assertEqual(before, self.store._dolt('log', '-n', '1'))
        revised = event() | {'revision': 'final', 'source_ordinal': 2, 'input_tokens': 20}
        older = event() | {'revision': 'intermediate', 'source_ordinal': 1, 'input_tokens': 15}
        self.store.append([('usage_events', revised), ('usage_events', older)])
        self.assertEqual(self.store.query('SELECT input_tokens FROM current_usage_events'), [{'input_tokens': 20}])
        for collision in (event() | {'input_tokens': 99}, event() | {'revision': 'different'}):
            with self.assertRaises(StoreError):
                self.store.append([('usage_events', event() | {'event_id': 'new'}), ('usage_events', collision)])
        self.assertEqual(self.store.query('SELECT count(*) AS n FROM usage_events'), [{'n': 3}])
        # Exercise embedded SQL rollback itself, beyond Python preflight.
        with self.assertRaises(StoreError):
            self.store._dolt('sql', sql="SET autocommit=0; START TRANSACTION; INSERT INTO devices VALUES ('rollback', 'test'); INSERT INTO absent_table VALUES (1); COMMIT;")
        self.assertEqual(self.store.query("SELECT * FROM devices WHERE device_id='rollback'"), [])
        self.assertEqual(os.stat(self.store.root).st_mode & 0o777, 0o700)
        self.assertEqual(os.stat(self.store.root / 'device-id').st_mode & 0o777, 0o600)

    def test_an_append_past_the_threshold_compacts_and_keeps_every_fact_and_commit(self):
        self.store.compact_bytes = 1
        self.store.append([('usage_events', event())])
        self.assertEqual(self.store.last_compaction['state'], 'compacted')
        commits = self.store.query('SELECT COUNT(*) AS n FROM dolt_log')
        self.store.append([('usage_events', event() | {'event_id': 'second'})])
        self.assertEqual(self.store.query('SELECT COUNT(*) AS n FROM usage_events'), [{'n': 2}])
        self.assertEqual(self.store.query('SELECT COUNT(*) AS n FROM dolt_log'), [{'n': commits[0]['n'] + 1}])
        result = self.store.compact()
        self.assertEqual(self.store.compaction_state()['size_after'], result['size_after'])
        self.assertEqual(self.store.query('SELECT COUNT(*) AS n FROM usage_events'), [{'n': 2}])

    def test_the_recorded_author_is_the_neutral_usage_address(self):
        authors = self.store.query('SELECT DISTINCT committer, email FROM dolt_log')
        self.assertEqual(authors, [{'committer': 'Nogging Usage', 'email': 'usage@nogging.bot'}])

    def test_crash_replay_and_serialized_collectors(self):
        reached = threading.Event()
        finished = threading.Event()
        def collector():
            reached.set()
            with self.store.locked():
                finished.set()
        with self.store.locked():
            worker = threading.Thread(target=collector)
            worker.start()
            self.assertTrue(reached.wait(2))
            self.assertFalse(finished.wait(0.1))
        worker.join(2)
        self.assertTrue(finished.is_set())
        original = self.store._commit
        def crash(_):
            raise StoreError('simulated crash before history commit')
        self.store._commit = crash
        with self.assertRaises(StoreError):
            self.store.append([('usage_events', event())])
        self.store._commit = original
        self.assertTrue(self.store.query('SELECT * FROM dolt_status'))
        self.assertEqual(self.store.append([('usage_events', event())]), 0)
        self.assertEqual(self.store.query('SELECT * FROM dolt_status'), [])
        for table in ('session_segments', 'lifecycle_events', 'attribution_events'):
            self.store.append([(table, dict(source_id='runtime:session', event_id=table,
                revision='start', source_ordinal=0))])
            self.assertEqual(self.store.query(f'SELECT COUNT(*) AS n FROM current_{table}'), [{'n': 1}])

    def test_current_and_counts_match_views(self):
        revisions = [event() | {'revision': f'r{i}', 'source_ordinal': i, 'output_tokens': 3 + i} for i in (2, 0, 1)]
        revisions.append(event() | {'event_id': 'single'})
        records = [('usage_events', r) for r in revisions]
        for table in ('session_segments', 'lifecycle_events', 'attribution_events'):
            records += [(table, dict(source_id='nogg-session:s', event_id='liveness', revision=f'b{i}',
                                     source_ordinal=i)) for i in range(3)]
            records.append((table, dict(source_id='nogg-session:s', event_id='start', revision='a', source_ordinal=0)))
        self.store.append(records)
        canon = lambda rows: sorted(sorted(r.items()) for r in rows)
        for table in ('session_segments', 'lifecycle_events', 'attribution_events', 'usage_events'):
            view = self.store.query(f'SELECT * FROM current_{table}')
            self.assertEqual(canon(self.store.current(table)), canon(view), table)
            self.assertEqual(len(view), 2)
        self.assertEqual([r['output_tokens'] for r in self.store.current('usage_events') if r['event_id'] == 'response'], [5])
        self.assertEqual(self.store.current_counts(), {t: 2 for t in ('session_segments', 'lifecycle_events',
                                                                       'attribution_events', 'usage_events')})
        with self.assertRaises(StoreError):
            self.store.current('store_meta')

    def test_clone_dedup_distinct_devices_and_schema_refusal(self):
        self.store.append([('usage_events', event())])
        device = self.store.device()
        second = Store(self.repo, lambda _: {'state_dir': str(self.root / 'second/.nogging/state')})
        second.root.mkdir(parents=True)
        remote = self.root / 'remote'
        remote.mkdir()
        self.store._dolt('remote', 'add', 'test', remote.as_uri())
        self.store._dolt('push', 'test', 'main')
        subprocess.run(['dolt', 'clone', remote.as_uri(), str(second.database)], check=True, capture_output=True)
        self.assertEqual(second.initialize(), self.meta)
        second_device = second.device()
        self.assertNotEqual(device, second_device)
        self.assertEqual(second.append([('usage_events', event())]), 0)
        self.store.append([], {'stream': device})
        with self.assertRaises(StoreError):
            self.store.append([], {'stream': second_device})
        second.append([('usage_events', event() | {'event_id': 'independent'})])
        self.assertEqual(second.query('SELECT COUNT(*) AS n FROM current_usage_events'), [{'n': 2}])
        second._dolt('sql', sql='UPDATE store_meta SET schema_version=999;')
        before = second._dolt('diff')
        with self.assertRaises(StoreError):
            second.initialize()
        with self.assertRaises(StoreError):
            second.append([('usage_events', event())])
        self.assertEqual(before, second._dolt('diff'))


if __name__ == '__main__':
    unittest.main()
