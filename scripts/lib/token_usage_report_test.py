"""Report tests over synthetic current facts: windows, attribution, runtime splitting and clipping.

Cut to the keep list by test-slimming TASK-TSL-008.
"""
import datetime as dt
import shutil
import unittest

import token_usage_report as tr
from token_usage_report import ReportError
from token_usage_store import FIELDS, fact

UTC = dt.timezone.utc
NOW = dt.datetime(2026, 10, 11, 12, 0, tzinfo=UTC)
META = {'project_id': '11111111-1111-4111-8111-111111111111', 'schema_version': 1}


def at(hour, minute=0, day=11):
    return dt.datetime(2026, 10, day, hour, minute, tzinfo=UTC).isoformat().replace('+00:00', 'Z')


def row(table, **values):
    data = {k: values.get(k) for k in FIELDS[table]}
    data.setdefault('revision', 'v1')
    data['revision'] = data['revision'] or 'v1'
    data['source_ordinal'] = data['source_ordinal'] or 0
    identity, content, data = fact(table, data)
    return dict(data, fact_id=identity, content_hash=content)


class Facts:
    def __init__(self):
        self.tables = {t: [] for t in FIELDS}

    def segment(self, seg, name, runtime='claude', start=at(0), end=None, kind='exit', beat=None, device='dev-1'):
        src = f'nogg-session:{seg}'
        self.tables['session_segments'].append(row('session_segments', source_id=src, event_id='segment',
            source_timestamp=start, runtime=runtime, supervised_id=name, device_id=device))
        self.tables['lifecycle_events'].append(row('lifecycle_events', source_id=src, event_id='start',
            source_timestamp=start, segment_id=seg, kind='start'))
        if end:
            self.tables['lifecycle_events'].append(row('lifecycle_events', source_id=src, event_id='exit',
                source_timestamp=end, segment_id=seg, kind=kind))
        if beat:
            self.tables['lifecycle_events'].append(row('lifecycle_events', source_id=src, event_id='liveness',
                revision=beat, source_ordinal=1, source_timestamp=beat, segment_id=seg, kind='heartbeat'))
        return self

    def boundary(self, seg, index, when, task='TASK-1', complexity='standard', effort=None, bead='SPEC-1'):
        self.tables['attribution_events'].append(row('attribution_events', source_id=f'nogg-session:{seg}',
            event_id=f'boundary:{index}', source_timestamp=when, segment_id=seg, task_id=task, bead_id=bead,
            change_id='change', role='lead', complexity=complexity, complexity_source='launch',
            vocabulary_version='1', requested_model='requested-model', configured_effort=effort))
        return self

    def usage(self, seg, event, when, model='luna', input=100, output=10, cache_write=5, semantics=None,
              runtime='claude', duration=1000, cache_read=0, completeness='complete'):
        self.tables['usage_events'].append(row('usage_events', source_id=f'{runtime}:conv-{seg}', event_id=event,
            source_timestamp=when, segment_id=seg, runtime=runtime, provider='p', model=model,
            input_tokens=input, output_tokens=output, cache_read_tokens=cache_read, cache_write_tokens=cache_write,
            thinking_tokens=0, inference_duration_ms=duration, completeness=completeness,
            semantics=semantics or [], raw_usage={} if input is None else {'input_tokens': input}))
        return self


def report(facts, start, end, group_by='day', **filters):
    lo, hi = tr.window(start, end, NOW)
    return tr.report(facts.tables, META, lo, hi, group_by, filters, NOW)


class WindowTests(unittest.TestCase):
    def test_adjacent_windows_are_half_open(self):
        f = Facts().segment('s', 'sess').boundary('s', 0, at(0)).usage('s', 'e1', at(1))
        first = report(f, at(0), at(1), 'hour')
        second = report(f, at(1), at(2), 'hour')
        self.assertEqual((first['rows'], second['rows'][0]['events']), ([], 1))
        self.assertEqual(second['rows'][0]['bucket'], '2026-10-11T01:00:00Z')

    def test_default_window_and_refusals(self):
        self.assertEqual(tr.window(None, None, NOW),
                         (dt.datetime(2026, 10, 11, tzinfo=UTC), dt.datetime(2026, 10, 12, tzinfo=UTC)))
        self.assertEqual(tr.window('2026-10-10', '2026-10-11', NOW)[0], dt.datetime(2026, 10, 10, tzinfo=UTC))
        for args, text in ((('2026-10-11T00:00:00', '2026-10-12T00:00:00Z'), 'no UTC offset'),
                           ((at(2), at(1)), 'earlier than --to'), ((at(1), None), 'both --from and --to'),
                           (('yesterday', at(1)), 'not ISO-8601')):
            with self.assertRaises(ReportError) as ctx:
                tr.window(*args, NOW)
            self.assertIn(text, str(ctx.exception))
        for filters, text in (({'complexity': 'hard'}, '--complexity must be'), ({'runtime': 'gpt'}, '--runtime'),
                              ({'model': ' '}, 'non-empty')):
            with self.assertRaises(ReportError) as ctx:
                tr.validate_filters(filters)
            self.assertIn(text, str(ctx.exception))

    def test_hour_and_day_buckets_use_completion_time(self):
        f = Facts().segment('s', 'sess').boundary('s', 0, at(0))
        f.usage('s', 'a', at(1, 59)).usage('s', 'b', at(2, 0)).usage('s', 'c', at(3, 0, day=12))
        hours = report(f, '2026-10-11', '2026-10-13', 'hour')
        self.assertEqual([(r['bucket'], r['events']) for r in hours['rows'] if r['events']],
                         [('2026-10-11T01:00:00Z', 1), ('2026-10-11T02:00:00Z', 1), ('2026-10-12T03:00:00Z', 1)])
        days = report(f, '2026-10-11', '2026-10-13')
        self.assertEqual([(r['bucket'], r['events']) for r in days['rows'] if r['events']],
                         [('2026-10-11T00:00:00Z', 2), ('2026-10-12T00:00:00Z', 1)])


class AttributionTests(unittest.TestCase):


    def test_coarse_interval_is_not_split(self):
        f = Facts().segment('s', 'sess').boundary('s', 0, at(0))
        f.usage('s', 'wide', at(3), semantics=[f'coarse_from:{at(1)}'], input=900)
        f.usage('s', 'narrow', at(3, 30), semantics=[f'coarse_from:{at(3, 10)}'], input=10)
        doc = report(f, at(0), at(6), 'hour')
        self.assertEqual([(r['bucket'], r['tokens']['input_tokens']) for r in doc['rows'] if r['events']],
                         [('2026-10-11T03:00:00Z', 10)])
        self.assertEqual([(c['interval_from'], c['interval_to'], c['quality'], c['tokens']['input_tokens'])
                          for c in doc['coarse']], [('2026-10-11T01:00:00Z', '2026-10-11T03:00:00Z', 'coarse', 900)])


class RuntimeTests(unittest.TestCase):
    def test_restart_gap_and_model_split_do_not_multiply_runtime(self):
        f = Facts()
        f.segment('a', 'first', start=at(1, 0), end=at(1, 10)).boundary('a', 0, at(1, 0))
        f.segment('b', 'resume', start=at(1, 30), end=at(1, 35)).boundary('b', 0, at(1, 30))
        f.usage('a', 'm1', at(1, 5), model='opus').usage('b', 'm2', at(1, 32), model='luna')
        day = report(f, '2026-10-11', '2026-10-12')
        self.assertEqual((day['rows'][0]['wall_runtime_ms'], day['rows'][0]['runtime_quality']), (15 * 60000, ['complete']))
        sessions = report(f, '2026-10-11', '2026-10-12', 'session')
        self.assertEqual(sorted(r['wall_runtime_ms'] for r in sessions['rows']), [5 * 60000, 10 * 60000])
        filtered = report(f, '2026-10-11', '2026-10-12', model='opus')
        self.assertIsNone(filtered['rows'][0]['wall_runtime_ms'])
        self.assertTrue(any('not per model' in n for n in filtered['notes']))

    def test_clipping_partial_and_provisional_runtime(self):
        f = Facts()
        f.segment('crash', 'crash', start=at(0, 30), end=at(2, 15), kind='exit_unobserved').boundary('crash', 0, at(0, 30))
        f.segment('live', 'live', start=at(1, 50), beat=at(2, 20)).boundary('live', 0, at(1, 50))
        doc = report(f, at(1), at(3), 'hour')
        self.assertEqual([(r['bucket'], r['wall_runtime_ms'], r['runtime_quality']) for r in doc['rows']],
                         [('2026-10-11T01:00:00Z', 70 * 60000, ['partial', 'provisional']),
                          ('2026-10-11T02:00:00Z', 35 * 60000, ['partial', 'provisional'])])

    def test_task_transition_splits_runtime(self):
        f = Facts().segment('s', 'sess', start=at(1), end=at(3))
        f.boundary('s', 0, at(1), task='TASK-1').boundary('s', 1, at(2), task='TASK-2')
        first = report(f, at(0), at(6), task='TASK-1')
        self.assertEqual(first['rows'][0]['wall_runtime_ms'], 60 * 60000)
        session = tr.session(f.tables, META, 'sess', NOW)
        self.assertEqual((session['wall_runtime_ms'], [b['task_id'] for b in session['attribution']]),
                         (120 * 60000, ['TASK-1', 'TASK-2']))
        with self.assertRaises(ReportError):
            tr.session(f.tables, META, 'missing', NOW)


class ReviewFixTests(unittest.TestCase):
    def test_restarted_session_aggregates_all_segments(self):
        f = Facts()
        f.segment('run1', 'orchestrator', start=at(1), end=at(2)).boundary('run1', 0, at(1))
        f.segment('run2', 'orchestrator', start=at(4), end=at(4, 30)).boundary('run2', 0, at(4))
        f.usage('run1', 'a', at(1, 30)).usage('run2', 'b', at(4, 10), model='opus')
        doc = tr.session(f.tables, META, 'orchestrator', NOW)
        self.assertEqual((doc['wall_runtime_ms'], [p['segment_id'] for p in doc['segments']], doc['totals']['events']),
                         (90 * 60000, ['run1', 'run2'], 2))   # 60 + 30 minutes, downtime excluded
        rows = report(f, at(0), at(12), 'session')['rows']
        self.assertEqual([(r['session'], r['segments'], r['events'], r['wall_runtime_ms']) for r in rows],
                         [('orchestrator', ['run1', 'run2'], 2, 90 * 60000)])


def bead_facts():
    f = Facts()
    f.segment('lead', 'lead-sess', start=at(1), end=at(3))
    f.boundary('lead', 0, at(1), bead='SPEC-a').boundary('lead', 1, at(2), bead='SPEC-b')
    f.usage('lead', 'a1', at(1, 30), input=1000, cache_read=900, cache_write=60, output=40,
            semantics=['cache_summed_input'])
    f.usage('lead', 'b1', at(2, 30), input=500, cache_write=0, output=20, semantics=['cache_summed_input'])
    f.segment('cx', 'codex-sess', runtime='codex', start=at(1), end=at(2)).boundary('cx', 0, at(1), bead='SPEC-a')
    f.usage('cx', 'c1', at(1, 10), runtime='codex', input=2000, cache_read=1500, cache_write=None, output=100,
            semantics=['cache_inclusive_input'])
    f.segment('free', 'loose', start=at(4), end=at(5)).usage('free', 'u1', at(4, 30), input=10, output=1)
    return f




@unittest.skipUnless(shutil.which('git'), 'git not installed')
class UsageViewTests(unittest.TestCase):
    """The additive day and model view reconciled with report() over one set of facts."""

    def views(self, facts):
        return tr.usage_views(facts.tables, *tr.WHOLE_HISTORY)


    def test_consumption_across_a_day_stays_out_of_the_days(self):
        facts = Facts().segment('a', 'agy-sess', runtime='antigravity')
        facts.usage('a', 'run', at(1, day=11), runtime='antigravity', input=30, cache_read=0, cache_write=0, output=3,
                    semantics=['coarse_from:' + at(23, day=10)])
        views = self.views(facts)
        self.assertEqual(views['by_day'], {})
        self.assertEqual(views['partial'], ['antigravity'])
        self.assertEqual(views['by_model']['luna']['tokens']['output_tokens'], 3)


    def test_a_window_narrows_the_work_but_not_the_floor(self):
        facts = bead_facts()
        views = tr.usage_views(facts.tables, *tr.window(at(2), at(3), NOW))
        self.assertEqual(sum(work['tokens']['output_tokens'] for work in views['by_model'].values()), 20)
        self.assertEqual(views['floors']['claude'], at(1, 30))


if __name__ == '__main__':
    unittest.main()


@unittest.skipUnless(shutil.which('dolt') and shutil.which('git'), 'embedded Dolt or git not installed')
class WindowedLoadTests(unittest.TestCase):
    """TASK-AIR-001: a report over facts loaded for its window equals one over a full scan."""

    def setUp(self):
        import subprocess
        import tempfile
        from pathlib import Path
        from token_usage_store import Store
        temp = tempfile.TemporaryDirectory(prefix='nogg-usage-window-')
        self.addCleanup(temp.cleanup)
        repo = Path(temp.name)
        subprocess.run(['git', 'init', '-q', str(repo)], check=True)
        state = repo / 'state'
        self.store = Store(repo, lambda _: {'state_dir': str(state)})
        self.store.initialize()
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

    def test_window_keeps_every_revision_and_matches_the_full_scan(self):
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
